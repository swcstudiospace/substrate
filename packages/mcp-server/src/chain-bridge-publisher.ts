/**
 * Raw-socket JetStream publisher for the chain bridge.
 *
 * Pattern copied from the ultrathink repo's `src/wiki/events.ts`
 * (the estate's proven raw-socket publisher): CONNECT with the shared
 * token, one PUB per connection, and the JetStream PUBACK is required —
 * a publish is only counted when the broker's ack names the stream and
 * a sequence. The one addition the bridge needs over the wiki pattern
 * is headers: publishes go out as HPUB with a `Nats-Msg-Id` header
 * carrying the dedupe key, which is what makes journal/RPC re-emission
 * after a restart safe.
 *
 * Credential discipline: the endpoint comes from
 * `CHAIN_BRIDGE_NATS_URL`, else `SUBSTRATE_NATS_URL` in the process
 * environment, else `SUBSTRATE_NATS_URL` read in-process from
 * /etc/substrate/substrate.env via `sudo -n cat`. The value is never
 * printed, logged, or returned to callers.
 */
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

export interface NatsEndpoint {
	host: string;
	port: number;
	token?: string;
	user?: string;
	password?: string;
	secure: boolean;
}

const CONNECT_TIMEOUT_MS = 3_000;
const ACK_TIMEOUT_MS = 5_000;
const MAX_BUFFER_BYTES = 1024 * 1024;

function validPort(raw: string | undefined): number | null {
	if (raw === undefined) return 4222;
	if (!/^\d+$/.test(raw)) return null;
	const port = Number(raw);
	return port >= 1 && port <= 65535 ? port : null;
}

export function endpointFromUrl(raw: string): NatsEndpoint | null {
	try {
		const url = new URL(raw);
		if (url.protocol !== "nats:" && url.protocol !== "nats+tls:") return null;
		const port = validPort(url.port || undefined);
		if (port === null || !url.hostname) return null;
		const endpoint: NatsEndpoint = { host: url.hostname, port, secure: url.protocol === "nats+tls:" };
		if (url.password) {
			endpoint.user = decodeURIComponent(url.username);
			endpoint.password = decodeURIComponent(url.password);
		} else if (url.username) {
			endpoint.token = decodeURIComponent(url.username);
		}
		return endpoint;
	} catch {
		return null;
	}
}

/** The HPUB header block for one dedupe key. Exported for tests. */
export function buildHeaderBlock(dedupeKey: string): string {
	return `NATS/1.0\r\nNats-Msg-Id: ${dedupeKey}\r\n\r\n`;
}

/** Extracts SUBSTRATE_NATS_URL from substrate.env text without ever logging the value. */
export function substrateNatsUrlFromEnvText(text: string): string | null {
	for (const rawLine of text.split("\n")) {
		const line = rawLine.trim().replace(/^export\s+/, "");
		const match = /^SUBSTRATE_NATS_URL=(.+)$/.exec(line);
		const value = match?.[1];
		if (value) {
			const trimmed = value.trim();
			const quote = trimmed[0];
			if (quote && (quote === '"' || quote === "'")) {
				const end = trimmed.indexOf(quote, 1);
				return end > 0 ? trimmed.slice(1, end) : trimmed;
			}
			return trimmed.split(/\s+#/)[0] ?? trimmed;
		}
	}
	return null;
}

let cachedEndpoint: NatsEndpoint | null | undefined;

/** Test seam: forget the cached endpoint so a test can resolve afresh. */
export function resetCachedEndpoint(): void {
	cachedEndpoint = undefined;
}

/**
 * Resolves the plane endpoint once per process. The env file is read
 * in-process via `sudo -n cat` (the file is root-owned 0600); its
 * contents are parsed in memory and never written anywhere. Only a
 * successful resolution is cached: a failed read or parse returns
 * null without caching, so the next publish retries resolution
 * instead of serving a permanently disabled publisher.
 */
export async function resolveEndpoint(env: Record<string, string | undefined> = process.env): Promise<NatsEndpoint | null> {
	if (cachedEndpoint !== undefined) return cachedEndpoint;
	const direct = env.CHAIN_BRIDGE_NATS_URL ?? env.SUBSTRATE_NATS_URL;
	if (direct) {
		const endpoint = endpointFromUrl(direct);
		if (endpoint !== null) cachedEndpoint = endpoint;
		return endpoint;
	}
	const text = await new Promise<string | null>((resolve) => {
		execFile("sudo", ["-n", "cat", "/etc/substrate/substrate.env"], { timeout: 5_000, maxBuffer: MAX_BUFFER_BYTES }, (error, stdout) => {
			resolve(error ? null : stdout);
		});
	});
	if (text === null) return null;
	const url = substrateNatsUrlFromEnvText(text);
	const endpoint = url ? endpointFromUrl(url) : null;
	if (endpoint !== null) cachedEndpoint = endpoint;
	return endpoint;
}

export interface PubAck {
	stream: string;
	seq: number;
	duplicate?: boolean;
}

/**
 * Publishes one message with a `Nats-Msg-Id` dedupe header and resolves
 * to the JetStream PUBACK, or null on any failure (connect, auth,
 * timeout, broker error). Never throws and never logs the endpoint.
 */
export function publishJetStream(subject: string, payload: string, dedupeKey: string, endpoint: NatsEndpoint): Promise<PubAck | null> {
	return new Promise((resolve) => {
		let settled = false;
		let ackTimer: ReturnType<typeof setTimeout> | undefined;
		const handshakeTimer = setTimeout(() => done(null), CONNECT_TIMEOUT_MS + ACK_TIMEOUT_MS);
		const done = (value: PubAck | null) => {
			if (settled) return;
			settled = true;
			clearTimeout(handshakeTimer);
			if (ackTimer) clearTimeout(ackTimer);
			try {
				socket.destroy();
			} catch {
				// Already gone.
			}
			resolve(value);
		};
		const socket: Socket = endpoint.secure
			? tlsConnect({ host: endpoint.host, port: endpoint.port, servername: endpoint.host })
			: connect({ host: endpoint.host, port: endpoint.port });
		socket.setTimeout(CONNECT_TIMEOUT_MS + ACK_TIMEOUT_MS, () => done(null));
		let buffer: Buffer = Buffer.alloc(0);
		let phase: "info" | "pong" | "ack" = "info";
		const inbox = `_INBOX.chainbridge.${randomUUID()}`;
		socket.on("error", () => done(null));
		socket.on("close", () => done(null));
		socket.on("data", (chunk: Buffer) => {
			if (buffer.length + chunk.length > MAX_BUFFER_BYTES) {
				done(null);
				return;
			}
			buffer = Buffer.concat([buffer, chunk]);
			for (;;) {
				const end = buffer.indexOf("\r\n");
				if (end < 0) return;
				const line = buffer.subarray(0, end).toString("utf8");
				if (line.startsWith("MSG ") || line.startsWith("HMSG ")) {
					const parts = line.split(" ");
					const size = Number(parts[parts.length - 1]);
					// MSG: subject sid [reply-to] bytes. HMSG adds a header
					// byte count before the total; the size is last either way.
					const framingOk = line.startsWith("HMSG") ? parts.length === 5 || parts.length === 6 : parts.length === 4 || parts.length === 5;
					if (!framingOk || !Number.isInteger(size) || size < 0) {
						done(null);
						return;
					}
					const payloadStart = end + 2;
					const after = payloadStart + size;
					if (buffer.length < after + 2) return;
					const body = buffer.subarray(payloadStart, payloadStart + size).toString("utf8");
					buffer = buffer.subarray(after + 2);
					if (parts[1] !== inbox) continue;
					// With headers enabled a JetStream ack may arrive framed
					// as a header block; strip it before parsing the JSON.
					const jsonText = body.startsWith("NATS/1.0") ? (body.split("\r\n\r\n")[1] ?? "") : body;
					try {
						const parsed: unknown = JSON.parse(jsonText);
						const ack: Record<string, unknown> =
							typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
						if (ack.error !== undefined) {
							done(null);
							return;
						}
						done(
							typeof ack.stream === "string" && typeof ack.seq === "number"
								? { stream: ack.stream, seq: ack.seq, ...(ack.duplicate === true ? { duplicate: true } : {}) }
								: null,
						);
					} catch {
						done(null);
					}
					return;
				}
				buffer = buffer.subarray(end + 2);
				if (line.startsWith("INFO")) {
					if (phase !== "info") continue;
					phase = "pong";
					const authParts: string[] = [];
					if (endpoint.token) authParts.push(`"auth_token": ${JSON.stringify(endpoint.token)}`);
					if (endpoint.user) authParts.push(`"user": ${JSON.stringify(endpoint.user)}`);
					if (endpoint.password) authParts.push(`"pass": ${JSON.stringify(endpoint.password)}`);
					const auth = authParts.length > 0 ? `, ${authParts.join(", ")}` : "";
					socket.write(`CONNECT {"verbose": false, "pedantic": false, "headers": true, "no_responders": true, "name": "chain-bridge"${auth}}\r\nPING\r\n`);
				} else if (line === "PONG") {
					if (phase !== "pong") continue;
					clearTimeout(handshakeTimer);
					phase = "ack";
					const headerBlock = buildHeaderBlock(dedupeKey);
					const total = Buffer.byteLength(headerBlock) + Buffer.byteLength(payload);
					socket.write(`SUB ${inbox} 1\r\n`);
					socket.write(`HPUB ${subject} ${inbox} ${Buffer.byteLength(headerBlock)} ${total}\r\n${headerBlock}${payload}\r\n`);
					ackTimer = setTimeout(() => done(null), ACK_TIMEOUT_MS);
				} else if (line === "PING") {
					socket.write("PONG\r\n");
				} else if (line.startsWith("-ERR")) {
					done(null);
					return;
				}
			}
		});
	});
}
