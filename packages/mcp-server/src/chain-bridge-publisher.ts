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
 * Credential discipline: the endpoint comes from the process
 * environment only — `CHAIN_BRIDGE_NATS_URL`, else
 * `SUBSTRATE_NATS_URL` (the unit delivers it via EnvironmentFile).
 * The publisher never reads files and never shells out: an earlier
 * revision fell back to `sudo -n cat /etc/substrate/substrate.env`,
 * which the unit's NoNewPrivileges blocks anyway and which would
 * have parsed the whole estate env file inside the bridge process
 * (F-6). The value is never printed, logged, or returned to callers.
 */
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
		if (url.protocol !== "nats:" && url.protocol !== "nats+tls:" && url.protocol !== "tls:") return null;
		const port = validPort(url.port || undefined);
		if (port === null || !url.hostname) return null;
		// WHATWG URL keeps the brackets on an IPv6 hostname; the
		// socket layer wants the bare address (F-25).
		const host = url.hostname.startsWith("[") && url.hostname.endsWith("]") ? url.hostname.slice(1, -1) : url.hostname;
		const endpoint: NatsEndpoint = { host, port, secure: url.protocol !== "nats:" };
		if (url.password) {
			// An empty username with a password (`nats://:pass@host`)
			// must not mint a CONNECT with "user": "" — brokers may
			// reject it; the password alone is the credential (F-46).
			if (url.username) endpoint.user = decodeURIComponent(url.username);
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

/**
 * A subject or dedupe key is interpolated into the HPUB command line
 * and the `Nats-Msg-Id` header verbatim, so anything outside printable
 * non-space ASCII (CR/LF above all) would inject headers or split the
 * frame and desync the broker. Keys and subjects are minted inside
 * the bridge (signatures, `soon:slot:N`, `chain-health:…`,
 * `chain-bridge:heartbeat:N`); anything else is refused (F-8).
 */
export function isWireSafe(value: string): boolean {
	return /^[\x21-\x7e]+$/.test(value);
}

let cachedEndpoint: NatsEndpoint | null | undefined;

/** Test seam: forget the cached endpoint so a test can resolve afresh. */
export function resetCachedEndpoint(): void {
	cachedEndpoint = undefined;
}

/**
 * Resolves the plane endpoint once per process, from the process
 * environment only: `CHAIN_BRIDGE_NATS_URL`, else
 * `SUBSTRATE_NATS_URL` (the unit delivers it via EnvironmentFile).
 * A configured value that does not parse falls through to the next
 * source instead of permanently disabling the publisher (F-7); only
 * a successful resolution is cached, so a failed resolution retries
 * on the next publish. Userinfo shape decides the credential form,
 * per the NATS URL convention: a bare username is the auth token,
 * username:password is user/pass.
 */
export async function resolveEndpoint(env: Record<string, string | undefined> = process.env): Promise<NatsEndpoint | null> {
	if (cachedEndpoint !== undefined) return cachedEndpoint;
	for (const candidate of [env.CHAIN_BRIDGE_NATS_URL, env.SUBSTRATE_NATS_URL]) {
		if (!candidate) continue;
		const endpoint = endpointFromUrl(candidate);
		if (endpoint !== null) {
			cachedEndpoint = endpoint;
			return endpoint;
		}
	}
	return null;
}

/**
 * Whether an INFO line entitles this publisher to send its credential
 * in CONNECT (F-63): the NATS handshake sends the credential as soon
 * as INFO arrives, before the server authenticates itself, so a fake
 * or MITM broker could harvest the shared plane token. TLS
 * authenticates the server in the handshake, so any well-formed INFO
 * passes; a plaintext endpoint carrying a credential requires the
 * server to declare `auth_required: true` and identify itself
 * (`server_id` + `server_name`, as nats-server sends). A mimic that
 * declares both remains a protocol-level residual — the full fix is
 * TLS, and the estate endpoint is plaintext loopback by design; the
 * residual is recorded in the W3 record. Same gate as the presence
 * publisher (F-10).
 */
export function infoEntitlesCredential(infoLine: string, endpoint: NatsEndpoint): boolean {
	if (endpoint.secure) return true;
	const hasCredential = Boolean(endpoint.token || endpoint.password || endpoint.user);
	if (!hasCredential) return true;
	try {
		const parsed: unknown = JSON.parse(infoLine.slice("INFO".length).trim());
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
		const info = parsed as Record<string, unknown>;
		const id = info.server_id ?? info.id;
		const name = info.server_name ?? info.name;
		return info.auth_required === true && typeof id === "string" && id.length > 0 && typeof name === "string" && name.length > 0;
	} catch {
		return false;
	}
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
	// Refuse wire-unsafe framing before any socket exists (F-8).
	if (!isWireSafe(subject) || !isWireSafe(dedupeKey)) return Promise.resolve(null);
	return new Promise((resolve) => {
		let settled = false;
		let ackTimer: ReturnType<typeof setTimeout> | undefined;
		// The socket exists before any timer or closure can reference
		// it: an earlier layout created the handshake timer (and the
		// `done` closure over `socket`) before the socket declaration
		// it captures (F-11).
		const socket: Socket = endpoint.secure
			? tlsConnect({ host: endpoint.host, port: endpoint.port, servername: endpoint.host, rejectUnauthorized: true })
			: connect({ host: endpoint.host, port: endpoint.port });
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
		const handshakeTimer = setTimeout(() => done(null), CONNECT_TIMEOUT_MS + ACK_TIMEOUT_MS);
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
					const bodyBytes = buffer.subarray(payloadStart, payloadStart + size);
					buffer = buffer.subarray(after + 2);
					if (parts[1] !== inbox) continue;
					// With headers enabled a JetStream ack may arrive framed
					// as a header block. Slice it off by the HMSG header
					// byte count (exact even if a header value or the JSON
					// contained the delimiter); fall back to the first
					// delimiter split when no count was framed (F-10).
					const headerBytes = line.startsWith("HMSG") ? Number(parts[parts.length - 2]) : Number.NaN;
					const body = bodyBytes.toString("utf8");
					const jsonText =
						Number.isInteger(headerBytes) && headerBytes > 0 && headerBytes <= size
							? bodyBytes.subarray(headerBytes).toString("utf8")
							: body.startsWith("NATS/1.0")
								? (body.split("\r\n\r\n")[1] ?? "")
								: body;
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
					// Never send the credential to a server that has not
					// entitled itself to it (F-63): fail the publish.
					if (!infoEntitlesCredential(line, endpoint)) {
						done(null);
						return;
					}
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
