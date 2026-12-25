// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * JetStream publisher for the SpacetimeDB presence mirror
 * (`spacetime-presence-run.ts`). Raw-socket publisher copied in shape from
 * the ultrathink repo's `src/wiki/events.ts`: CONNECT with the estate
 * token, SUB a private inbox, PUB the payload, and require the JetStream
 * PUBACK — a publish the broker did not ack is reported as failed, never
 * assumed delivered.
 *
 * Dedupe: the estate plane server (`omega-plane-nats`, 127.0.0.1:4422)
 * does not answer HPUB — a header-carrying publish with a
 * `Nats-Msg-Id` header timed out with no ack during the W3 probe
 * (2026-12-25), while a plain PUB to the same subject was acked by
 * stream CONTINUUM_MACHINES (seq 73682). The dedupe key is therefore
 * carried in the payload as `dedupe_key` (session_id + transition, built
 * by the caller) so consumers can dedupe on it; when the plane learns
 * HPUB this module is the one place that changes.
 *
 * Credential discipline: the NATS URL comes from `PRESENCE_NATS_URL` or
 * from `SUBSTRATE_NATS_URL` in /etc/substrate/substrate.env, read via
 * `sudo -n cat` and parsed in-process only. The value is never printed,
 * logged, or written anywhere.
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

export interface NatsEndpoint {
	host: string;
	port: number;
	token?: string;
	user?: string;
	password?: string;
	/** True for tls:// / nats+tls:// endpoints: wrap the socket in TLS. */
	tls?: boolean;
}

const CONNECT_TIMEOUT_MS = 3_000;
const ACK_TIMEOUT_MS = 3_000;
/** Hard cap on buffered inbound bytes / advertised MSG payload (PUBACKs are tiny). */
export const MAX_INBOUND_BYTES = 1024 * 1024;

/** Hosts a plaintext endpoint may target: the credential is sent in CONNECT on INFO, before any server authentication. */
function isLoopbackHost(host: string): boolean {
	return host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
}

export function endpointFromUrl(raw: string): NatsEndpoint | null {
	try {
		const url = new URL(raw);
		const isTls = url.protocol === "tls:" || url.protocol === "nats+tls:";
		if (url.protocol !== "nats:" && !isTls) return null;
		if (!url.hostname) return null;
		// The NATS handshake sends the credential in CONNECT as soon as
		// INFO arrives, with no server authentication first; over TLS
		// the server is authenticated by the handshake, but a plaintext
		// endpoint must stay on this host, where the estate broker
		// listens — credentials never cross a network in plaintext.
		if (!isTls && !isLoopbackHost(url.hostname)) return null;
		const port = url.port ? Number(url.port) : 4222;
		if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
		const endpoint: NatsEndpoint = { host: url.hostname, port, ...(isTls ? { tls: true } : {}) };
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

/** Read SUBSTRATE_NATS_URL from the estate env file; null when unreadable. Never logs the value. */
export function substrateNatsUrl(): string | null {
	let text: string;
	try {
		text = execFileSync("sudo", ["-n", "cat", "/etc/substrate/substrate.env"], { encoding: "utf8", timeout: 5_000 });
	} catch {
		return null;
	}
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

export function resolveEndpoint(env: Record<string, string | undefined>): NatsEndpoint | null {
	if (env.PRESENCE_NATS_URL !== undefined) return endpointFromUrl(env.PRESENCE_NATS_URL);
	const substrate = substrateNatsUrl();
	return substrate ? endpointFromUrl(substrate) : null;
}

export interface PublishAck {
	stream: string;
	seq: number;
}

/**
 * Publish one JSON payload and resolve to the JetStream PUBACK, or null
 * on any failure (unreachable, refused, timeout). Never throws.
 */
export function publishJetStream(
	endpoint: NatsEndpoint,
	subject: string,
	payload: string,
): Promise<PublishAck | null> {
	return new Promise((resolve) => {
		let settled = false;
		let ackTimer: ReturnType<typeof setTimeout> | undefined;
		let overallTimer: ReturnType<typeof setTimeout> | undefined;
		const done = (value: PublishAck | null) => {
			if (settled) return;
			settled = true;
			if (ackTimer) clearTimeout(ackTimer);
			if (overallTimer) clearTimeout(overallTimer);
			try {
				socket.destroy();
			} catch {
				// Already gone.
			}
			resolve(value);
		};
		overallTimer = setTimeout(() => done(null), CONNECT_TIMEOUT_MS + ACK_TIMEOUT_MS);
		const socket: Socket = endpoint.tls
			? tlsConnect({ host: endpoint.host, port: endpoint.port, servername: endpoint.host })
			: connect({ host: endpoint.host, port: endpoint.port });
		socket.on("error", () => done(null));
		socket.on("close", () => done(null));
		const inbox = `_INBOX.presence.${randomUUID()}`;
		let buffer = Buffer.alloc(0);
		let phase: "info" | "pong" | "ack" = "info";
		socket.on("data", (chunk: Buffer) => {
			buffer = Buffer.concat([buffer, chunk]);
			if (buffer.length > MAX_INBOUND_BYTES) {
				done(null);
				return;
			}
			for (;;) {
				const end = buffer.indexOf("\r\n");
				if (end < 0) return;
				const line = buffer.subarray(0, end).toString("utf8");
				if (line.startsWith("MSG ")) {
					const parts = line.split(" ");
					const size = Number(parts[parts.length - 1]);
					if ((parts.length !== 4 && parts.length !== 5) || !Number.isInteger(size) || size < 0 || size > MAX_INBOUND_BYTES) {
						done(null);
						return;
					}
					const payloadStart = end + 2;
					if (buffer.length < payloadStart + size + 2) return;
					const body = buffer.subarray(payloadStart, payloadStart + size).toString("utf8");
					const sid = parts[1];
					buffer = buffer.subarray(payloadStart + size + 2);
					if (sid !== inbox) continue;
					clearTimeout(overallTimer);
					try {
						const parsed: unknown = JSON.parse(body);
						const ack: Record<string, unknown> =
							typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
						done(typeof ack.stream === "string" && typeof ack.seq === "number" ? { stream: ack.stream, seq: ack.seq } : null);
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
					socket.write(`CONNECT {"verbose": false, "pedantic": false, "name": "substrate-presence"${auth}}\r\nPING\r\n`);
				} else if (line === "PONG") {
					if (phase !== "pong") continue;
					phase = "ack";
					socket.write(`SUB ${inbox} 1\r\n`);
					socket.write(`PUB ${subject} ${inbox} ${Buffer.byteLength(payload)}\r\n${payload}\r\n`);
					ackTimer = setTimeout(() => done(null), ACK_TIMEOUT_MS);
				} else if (line === "PING") {
					socket.write("PONG\r\n");
				} else if (line.startsWith("-ERR")) {
					clearTimeout(overallTimer);
					done(null);
					return;
				}
			}
		});
	});
}
