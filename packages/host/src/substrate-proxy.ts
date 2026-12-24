// Host-side substrate MCP proxy (phase 32). The VM's substrate MCP entry points at this loopback
// listener; it forwards each request to the host's substrate-mcp and adds the host's job bearer.
// The VM never holds the bearer: whatever Authorization header the VM sends is dropped.
// The bearer is resolved on the host (SubstrateClient: SUBSTRATE_TOKEN_SUBSTRATE, then
// SUBSTRATE_TOKEN, SUBSTRATE_TOKEN_FILE, SUBSTRATE_TOKENS_DIR) and is never logged.
// Callers present a key in the path, `/mcp/<key>`, that only the VM is seeded with; the key is kept
// in a root-only file so a session restored after a host restart still reaches the proxy.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { closeSync, fchmodSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { type IncomingMessage, type Server, type ServerResponse, createServer, request as httpRequest } from "node:http";
import { isListenerHost } from "./loopback.ts";

export const SUBSTRATE_PROXY_PORT = 7413;
export const SUBSTRATE_PROXY_URL = `http://127.0.0.1:${SUBSTRATE_PROXY_PORT}/mcp`;
export const SUBSTRATE_PROXY_PATH = "/mcp";
const PROXY_KEY_RE = /^[A-Za-z0-9_-]{43}$/;

/** The URL seeded into the VM. */
export function substrateProxyUrl(key: string): string {
	return `${SUBSTRATE_PROXY_URL}/${key}`;
}

function fsyncDir(dir: string): void {
	try { const fd = openSync(dir, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } } catch { /* best-effort */ }
}

function readValidProxyKey(path: string): string | undefined {
	try {
		const info = lstatSync(path);
		if (info.isFile() && !info.isSymbolicLink() && (info.mode & 0o077) === 0) {
			const stored = readFileSync(path, "utf8").trim();
			if (PROXY_KEY_RE.test(stored)) return stored;
		}
	} catch { /* absent or unreadable */ }
	return undefined;
}

/** The proxy key in `path`, created (32 random bytes, mode 0600) when absent, symlinked, wrong-mode, or unusable. */
export function loadProxyKey(path: string): string {
	// Serialize regeneration across host processes with a mkdir lock (atomic), so two
	// processes cannot each rename a different key and leave the other serving a
	// superseded one; the re-read after acquiring the lock (and again after rename)
	// adopts the winning key. A lock older than 30 s is stale (its holder died).
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	const lockPath = `${path}.lock`;
	let acquired = false;
	const deadline = Date.now() + 10_000;
	while (!acquired) {
		try {
			mkdirSync(lockPath, { mode: 0o700 });
			acquired = true;
		} catch (cause) {
			if ((cause as { code?: unknown }).code !== "EEXIST") throw cause;
			try {
				if (Date.now() - statSync(lockPath).mtimeMs > 30_000) rmSync(lockPath, { recursive: true, force: true });
			} catch { /* lock vanished: retry */ }
			if (Date.now() > deadline) break;
			try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } catch { /* spin */ }
		}
	}
	try {
		const existing = readValidProxyKey(path);
		if (existing !== undefined) return existing;
		const key = randomBytes(32).toString("base64url");
		for (let attempt = 0; attempt < 5; attempt++) {
			const temporary = join(dirname(path), `.${path.split("/").at(-1)}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`);
			let fd: number;
			try {
				fd = openSync(temporary, "wx", 0o600);
			} catch (cause) {
				if ((cause as { code?: unknown }).code === "EEXIST") continue;
				throw cause;
			}
			try {
				fchmodSync(fd, 0o600);
				writeSync(fd, key);
				fsyncSync(fd);
			} finally { closeSync(fd); }
			try {
				renameSync(temporary, path);
			} catch (cause) { rmSync(temporary, { force: true }); throw cause; }
			fsyncDir(dirname(path));
			// Adopt the winning key if another writer replaced ours in the meantime.
			return readValidProxyKey(path) ?? key;
		}
		throw new Error("could not create a unique proxy key temp file");
	} finally {
		if (acquired) rmSync(lockPath, { recursive: true, force: true });
	}
}

/** Same bound as mcp-proxy.ts: one MCP message is never near it. */
export const MAX_BODY_BYTES = 1_000_000;

/** Headers never forwarded in either direction; the proxy sets content-length and authorization itself. */
const HOP_BY_HOP = new Set([
	"authorization",
	"connection",
	"content-length",
	"cookie",
	"host",
	"keep-alive",
	"proxy-authorization",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
]);

export type SubstrateProxyOptions = {
	/** Full URL of the host's substrate MCP endpoint, e.g. http://127.0.0.1:7410/mcp. */
	upstream: string;
	/** The host's job bearer; attached to every forwarded request. */
	bearer: string;
	/** The path key a caller must present (loadProxyKey). */
	key: string;
	log: (line: string) => void;
};

class BodyTooLargeError extends Error {
	constructor() {
		super("request body too large");
	}
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
	res.writeHead(status, { "content-type": "application/json" });
	res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
	const { promise, resolve, reject } = Promise.withResolvers<Buffer>();
	const chunks: Buffer[] = [];
	let size = 0;
	req.on("data", (chunk: Buffer) => {
		size += chunk.byteLength;
		if (size > MAX_BODY_BYTES) {
			reject(new BodyTooLargeError());
			req.resume();
			return;
		}
		chunks.push(chunk);
	});
	req.on("end", () => resolve(Buffer.concat(chunks)));
	req.on("error", reject);
	return promise;
}

/** The node:http server; the caller binds it (startSubstrateProxy binds 127.0.0.1 only). */
export function createSubstrateProxy(options: SubstrateProxyOptions): Server {
	const upstream = new URL(options.upstream);
	const expectedPath = createHash("sha256").update(`${SUBSTRATE_PROXY_PATH}/${options.key}`).digest();

	function forward(req: IncomingMessage, res: ServerResponse, body: Buffer): void {
		const headers: Record<string, string> = {};
		for (const [name, value] of Object.entries(req.headers)) {
			if (value === undefined || HOP_BY_HOP.has(name)) continue;
			headers[name] = Array.isArray(value) ? value.join(", ") : value;
		}
		headers.authorization = `Bearer ${options.bearer}`;
		headers["content-length"] = String(body.byteLength);

		const up = httpRequest(upstream, { method: req.method, headers }, (upRes) => {
			const out: Record<string, string | string[]> = {};
			for (const [name, value] of Object.entries(upRes.headers)) {
				if (value !== undefined && !HOP_BY_HOP.has(name)) out[name] = value;
			}
			res.writeHead(upRes.statusCode ?? 502, out);
			upRes.pipe(res);
		});
		up.on("error", (cause) => {
			options.log(`[substrate-host] substrate proxy upstream failed: ${cause.message}`);
			if (res.headersSent) res.destroy();
			else sendJson(res, 502, { error: "substrate upstream unreachable" });
		});
		up.end(body);
	}

	return createServer((req, res) => {
		if (!isListenerHost(req.headers.host, req.socket.localPort)) {
			sendJson(res, 421, { error: "Host must be 127.0.0.1, localhost, or [::1] on this listener's port" });
			return;
		}
		// The path is never echoed: it carries the key.
		const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
		if (!timingSafeEqual(createHash("sha256").update(path).digest(), expectedPath)) {
			sendJson(res, 404, { error: "no route" });
			return;
		}
		readBody(req).then(
			(body) => forward(req, res, body),
			(cause: unknown) => {
				if (cause instanceof BodyTooLargeError) sendJson(res, 413, { error: cause.message });
				else sendJson(res, 400, { error: cause instanceof Error ? cause.message : String(cause) });
			},
		);
	});
}

/** Binds 127.0.0.1:7413 only. Any local process can connect, so the Host and path key checks apply to all. */
export function startSubstrateProxy(options: SubstrateProxyOptions): Server {
	const server = createSubstrateProxy(options);
	server.listen(SUBSTRATE_PROXY_PORT, "127.0.0.1", () => {
		options.log(`[substrate-host] substrate mcp proxy 127.0.0.1:${SUBSTRATE_PROXY_PORT}`);
	});
	return server;
}
