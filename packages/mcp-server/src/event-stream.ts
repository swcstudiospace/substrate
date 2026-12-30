/**
 * The event stream hot tier (Substrate "Guaranteeing the telling" G8): a capped Dragonfly Stream of stored-event identities in ingest order.
 *
 * Pub/sub hints (`event-bus.ts`) wake a reader but are lost if it was not connected; the dataplane outbox (G1) and NATS JetStream carry announcements durably to subscribers of that plane. This tier
 * is the middle: a ring the last `SUBSTRATE_EVENT_STREAM_MAXLEN` stored events pass through, in the order the substrate stored them, that a consumer reads by position (`events_stream_read`).
 * That gives it what the ledger's `ts`-ordered cursor (G9) cannot: a position in ingest order, and a cheap tail that does not scan the ledger.
 *
 * An entry is an id, a kind and a time: never a summary or payload. The ledger stays authoritative; a read resolves each id through the ledger under the caller's repository scope, so the ring
 * grants no visibility the ledger does not. A consumer whose position has fallen off the ring is told (`gap`) and resyncs from the ledger (`consumer_onboard`, `events_query`).
 *
 * The Dragonfly client is Bun's `RedisClient` driven through `send` with a closed command set (XADD, XRANGE), beside the presence client and not in `cache.ts`, so the cache's command lock is untouched.
 * Appends are fire-and-forget and bounded by a reply deadline; a failed append is counted and never thrown into an emit.
 */
import { RedisClient } from "bun";
import { COMMAND_TIMEOUT_MS } from "./cache.ts";
import { sharedDeadline } from "./deadline.ts";
import { envFlag } from "./env-flag.ts";
import { REDACTED, redact } from "./redact.ts";

export const EVENT_STREAM_KEY = "substrate:v1:stream:events";
export const STREAM_COMMANDS = ["XADD", "XRANGE"] as const;
export type StreamCommand = (typeof STREAM_COMMANDS)[number];
export const STREAM_MAXLEN_DEFAULT = 10_000;
export const STREAM_MAXLEN_MIN = 100;
export const STREAM_MAXLEN_MAX = 1_000_000;
export const STREAM_READ_DEFAULT = 50;
export const STREAM_READ_MAX = 100;

export interface EventStreamSettings {
	enabled: boolean;
	maxLen: number;
}

/** `SUBSTRATE_EVENT_STREAM=on` enables the tier; `SUBSTRATE_EVENT_STREAM_MAXLEN` is the ring's approximate length, 100..1,000,000, default 10,000. */
export function eventStreamFromEnv(env: Record<string, string | undefined> = process.env): EventStreamSettings {
	const raw = Number(env.SUBSTRATE_EVENT_STREAM_MAXLEN?.trim());
	const maxLen = Number.isFinite(raw) && raw > 0 ? Math.min(STREAM_MAXLEN_MAX, Math.max(STREAM_MAXLEN_MIN, Math.floor(raw))) : STREAM_MAXLEN_DEFAULT;
	return { enabled: envFlag(env.SUBSTRATE_EVENT_STREAM), maxLen };
}

/** One ring entry. `position` is the stream's own id (`<ms>-<seq>`), strictly increasing in ingest order. */
export interface StreamEntry {
	position: string;
	id: string;
	kind: string;
	ts: string;
}

export interface StreamBackend {
	/** Appends one entry, trimming the ring to about `maxLen`. Rejects on failure; callers count it. */
	append(entry: { id: string; kind: string; ts: string }, maxLen: number): Promise<void>;
	/** Entries strictly after `after` (null reads from the oldest), at most `count`, oldest first. */
	read(after: string | null, count: number): Promise<StreamEntry[]>;
	/** The oldest entry still in the ring, or null when it is empty. */
	oldest(): Promise<StreamEntry | null>;
}

const POSITION_RE = /^\d{1,16}-\d{1,16}$/;

/** A position a caller may hand back: exactly a stream id. Anything else is refused before it reaches a command. */
export function parsePosition(raw: unknown): { ok: true; position: string | null } | { ok: false; problem: string } {
	if (raw === undefined || raw === null || raw === "") return { ok: true, position: null };
	if (typeof raw !== "string" || !POSITION_RE.test(raw)) return { ok: false, problem: "after must be a position returned by this tool (digits, a dash, digits)" };
	return { ok: true, position: raw };
}

/** Whether position `a` is before position `b` in the stream's order (milliseconds, then sequence). */
export function positionBefore(a: string, b: string): boolean {
	const [aMs = 0, aSeq = 0] = a.split("-").map(Number);
	const [bMs = 0, bSeq = 0] = b.split("-").map(Number);
	return aMs < bMs || (aMs === bMs && aSeq < bSeq);
}

export function parseCount(raw: unknown): { ok: true; count: number } | { ok: false; problem: string } {
	if (raw === undefined) return { ok: true, count: STREAM_READ_DEFAULT };
	if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > STREAM_READ_MAX) return { ok: false, problem: `count must be a whole number from 1 to ${STREAM_READ_MAX}` };
	return { ok: true, count: raw };
}

/** XRANGE's reply: `[[position, [field, value, ...]], ...]` (a flat field list, or a map under RESP3). Entries that are not ours (missing id, kind or ts) are skipped. */
export function parseRange(reply: unknown): StreamEntry[] {
	if (!Array.isArray(reply)) throw new StreamBackendError("XRANGE", "reply is not a list of entries");
	const entries: StreamEntry[] = [];
	for (const item of reply) {
		if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string") continue;
		const fields: Record<string, unknown> = {};
		const raw = item[1];
		if (Array.isArray(raw)) for (let i = 0; i + 1 < raw.length; i += 2) fields[String(raw[i])] = raw[i + 1];
		else if (raw !== null && typeof raw === "object") Object.assign(fields, raw);
		const { id, kind, ts } = fields;
		if (typeof id === "string" && typeof kind === "string" && typeof ts === "string" && POSITION_RE.test(item[0])) entries.push({ position: item[0], id, kind, ts });
	}
	return entries;
}

/** The part of Bun's `RedisClient` this backend uses. A fake stands in for it in tests. */
export interface StreamRedisClient {
	connect(): Promise<unknown>;
	send(command: string, args: string[]): Promise<unknown>;
	close(): void;
}
export type MakeStreamClient = (url: string, connectTimeoutMs: number) => StreamRedisClient;

/** A failed stream command or connection. The message is redacted: a connection error can quote the URL. */
export class StreamBackendError extends Error {
	readonly operation: StreamCommand | "connect";

	constructor(operation: StreamCommand | "connect", cause: unknown) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		super(`event stream ${operation} failed: ${redact(detail.replace(/\b(?:redis|rediss):\/\/\S+/gi, `redis://${REDACTED}`))}`);
		this.name = "StreamBackendError";
		this.operation = operation;
	}
}

const defaultClient: MakeStreamClient = (url, connectTimeoutMs) => new RedisClient(url, { connectionTimeout: connectTimeoutMs, idleTimeout: 0, autoReconnect: false, maxRetries: 0, enableOfflineQueue: false });

async function bounded<T>(read: Promise<T>, budgetMs: number, label: string): Promise<T> {
	const deadline = sharedDeadline(budgetMs, label);
	try {
		return await deadline.race(read);
	} finally {
		deadline.clear();
	}
}

/** A `StreamBackend` over one connection, opened on first use. A command that fails closes the connection, so the next call opens a fresh one; nothing retries on its own. */
export function dragonflyStreamBackend(url: string, connectTimeoutMs: number, makeClient: MakeStreamClient = defaultClient, commandTimeoutMs: number = COMMAND_TIMEOUT_MS): StreamBackend {
	let client: StreamRedisClient | null = null;
	let opening: Promise<StreamRedisClient> | null = null;

	const open = (): Promise<StreamRedisClient> => {
		if (client !== null) return Promise.resolve(client);
		if (opening !== null) return opening;
		const next = makeClient(url, connectTimeoutMs);
		opening = bounded(next.connect(), connectTimeoutMs, "event stream connect").then(
			() => {
				client = next;
				opening = null;
				return next;
			},
			(cause: unknown) => {
				opening = null;
				closeQuietly(next);
				throw new StreamBackendError("connect", cause);
			},
		);
		return opening;
	};

	const run = async (command: StreamCommand, args: string[]): Promise<unknown> => {
		const redis = await open();
		try {
			return await bounded(redis.send(command, args), commandTimeoutMs, `event stream ${command}`);
		} catch (cause: unknown) {
			if (client === redis) client = null;
			closeQuietly(redis);
			throw new StreamBackendError(command, cause);
		}
	};

	return {
		async append(entry, maxLen) {
			// `~` lets the server trim in whole nodes: the ring is approximately maxLen, which is all a hot tier needs.
			await run("XADD", [EVENT_STREAM_KEY, "MAXLEN", "~", String(maxLen), "*", "id", entry.id, "kind", entry.kind, "ts", entry.ts]);
		},
		async read(after, count) {
			return parseRange(await run("XRANGE", [EVENT_STREAM_KEY, after === null ? "-" : `(${after}`, "+", "COUNT", String(count)]));
		},
		async oldest() {
			return parseRange(await run("XRANGE", [EVENT_STREAM_KEY, "-", "+", "COUNT", "1"]))[0] ?? null;
		},
	};
}

function closeQuietly(redis: StreamRedisClient): void {
	try {
		redis.close();
	} catch {
		// The socket is already gone; there is nothing left to release.
	}
}

export interface StreamStats {
	appended: number;
	failed: number;
	last_error: string | null;
}
