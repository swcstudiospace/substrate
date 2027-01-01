/**
 * Predictive prefetch (v117 phase 116, MF23).
 *
 * After a recall with intent I in lane L, the follow-up queries most often seen after that query are published on
 * `fabric.learn.prefetch` so a consumer can warm them. The transitions are counted in Dragonfly, keyed by (lane, intent, query), and
 * each key keeps at most `PREFETCH_MAX_SUCCESSORS` follow-ups. Publishes pass a token bucket and a bounded queue. Nothing is read,
 * written or published unless the flag is on and a publish boundary is supplied (the NATS plane is not off).
 *
 * `SUBSTRATE_RECALL_PREFETCH` (default off).
 */
import { createHash } from "node:crypto";
import type { RecallIntent } from "./brief-recall-intent.ts";
import { type CacheScriptPort, countOf, settleWithinMs } from "./cache-adaptive.ts";

/** The NATS subject a warm-up request is published on. */
export const PREFETCH_SUBJECT = "fabric.learn.prefetch";
/** The Dragonfly key prefix of the transition state. Outside the cache namespace: learned state, not a cached answer. */
export const PREFETCH_STATE_PREFIX = "substrate:recall-prefetch:v1";
/** Follow-up queries published per recall. */
export const PREFETCH_TOP_K = 3;
/** Tokens refilled per second: the sustained publish rate. */
export const PREFETCH_RATE_PER_S = 2;
/** Tokens a bucket holds: the most publishes in one burst. */
export const PREFETCH_BURST = 4;
/** Items the queue holds. A publish that would exceed it is dropped and counted. */
export const PREFETCH_QUEUE_MAX = 16;
/** Distinct follow-up queries one transition key keeps. A new one beyond this is not counted. */
export const PREFETCH_MAX_SUCCESSORS = 16;
/** Characters kept of a normalised query. */
export const PREFETCH_MAX_QUERY_CHARS = 200;
/** Characters kept of a lane name. */
export const PREFETCH_MAX_LANE_CHARS = 64;
/** Seconds a transition key lives after its last update. */
export const PREFETCH_TRANSITION_TTL_S = 7 * 24 * 60 * 60;
/** Seconds the last query of a (lane, intent) is remembered. */
export const PREFETCH_LAST_TTL_S = 60 * 60;
/** The most one store step waits, ms. A late step publishes nothing. */
export const PREFETCH_READ_DEADLINE_MS = 250;

/**
 * KEYS[1] the (lane, intent) last query, KEYS[2] the successors of the current query. ARGV[1] the current query, ARGV[2] the last
 * query's TTL. Sets the last query, then returns the query before it (nil when none) and the successor pairs read before this step.
 */
export const PREFETCH_OBSERVE_SCRIPT = `local previous = redis.call("GET", KEYS[1]); redis.call("SET", KEYS[1], ARGV[1], "EX", ARGV[2]); return {previous or false, redis.call("HGETALL", KEYS[2])}`;

/**
 * Counts one transition. KEYS[1] the successors of the previous query, ARGV[1] the next query, ARGV[2] the successor cap, ARGV[3] the
 * key TTL. A new successor is added only while the key holds fewer than the cap, so the key stays bounded.
 */
export const PREFETCH_TRANSITION_SCRIPT = `if redis.call("HEXISTS", KEYS[1], ARGV[1]) == 1 then redis.call("HINCRBY", KEYS[1], ARGV[1], 1) elseif redis.call("HLEN", KEYS[1]) < tonumber(ARGV[2]) then redis.call("HSET", KEYS[1], ARGV[1], 1) end; redis.call("EXPIRE", KEYS[1], ARGV[3]); return 1`;

/** Hands one warm-up request to the NATS plane. Resolves true when the plane accepted it; a rejection counts as a failure. */
export type PrefetchPublish = (subject: string, payload: Record<string, unknown>, dedupeKey: string) => Promise<boolean>;

export interface PrefetchStats {
	dispatched: number;
	failed: number;
	dropped: number;
	queued: number;
}

export interface PredictivePrefetchOptions {
	cache: CacheScriptPort;
	/** `SUBSTRATE_RECALL_PREFETCH=on`. Off does no store work and publishes nothing. */
	enabled: boolean;
	/** The NATS publish boundary, or null while `SUBSTRATE_NATS` is off: nothing is read, written or published. */
	publish: PrefetchPublish | null;
	now: () => number;
	/** Consumer-lag admission (CF-EVENTS-08); a follow-up it refuses is not queued and counts as dropped. */
	admit?: (subject: string) => boolean;
}

interface PendingPublish {
	dedupeKey: string;
	payload: Record<string, unknown>;
}

type Successor = [string, number];

/** A token bucket: refills `PREFETCH_RATE_PER_S` tokens a second up to `PREFETCH_BURST`. A clock that goes backwards refills nothing. */
class TokenBucket {
	private tokens: number = PREFETCH_BURST;
	private lastMs: number;

	constructor(nowMs: number) {
		this.lastMs = nowMs;
	}

	/** Takes one token if one is available after the refill for the time since the last refill. */
	take(nowMs: number): boolean {
		if (nowMs > this.lastMs) {
			this.tokens = Math.min(PREFETCH_BURST, this.tokens + ((nowMs - this.lastMs) / 1000) * PREFETCH_RATE_PER_S);
			this.lastMs = nowMs;
		}
		if (this.tokens < 1) return false;
		this.tokens -= 1;
		return true;
	}
}

function digest(text: string): string {
	return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

/** The text a query is keyed by: whitespace collapsed, lower-cased, clipped. Null when nothing is left. */
export function normalizeQuery(query: string): string | null {
	const text = query.replace(/\s+/g, " ").trim().toLowerCase().slice(0, PREFETCH_MAX_QUERY_CHARS).trim();
	return text === "" ? null : text;
}

function scopeOf(lane: string, intent: RecallIntent): string {
	return `${digest(lane)}:${intent}`;
}

function lastKeyOf(scope: string): string {
	return `${PREFETCH_STATE_PREFIX}:last:${scope}`;
}

function successorsKeyOf(scope: string, query: string): string {
	return `${PREFETCH_STATE_PREFIX}:next:${scope}:${digest(query)}`;
}

/** The observe step's reply: the previous query (null when none) and the successor pairs. Null when the reply is malformed. */
function parseObserveReply(value: unknown): { previous: string | null; successors: Successor[] } | null {
	if (!Array.isArray(value) || value.length !== 2) return null;
	const previous: unknown = value[0] === false ? null : value[0];
	if (previous !== null && typeof previous !== "string") return null;
	const flat: unknown = value[1];
	if (!Array.isArray(flat)) return null;
	const successors: Successor[] = [];
	for (let index = 0; index + 1 < flat.length; index += 2) {
		const text: unknown = flat[index];
		if (typeof text === "string") successors.push([text, countOf(flat[index + 1])]);
	}
	return { previous, successors };
}

/** Most frequent first; equal counts by query text, so the order is deterministic. */
function byRank(a: Successor, b: Successor): number {
	if (a[1] !== b[1]) return b[1] - a[1];
	if (a[0] === b[0]) return 0;
	return a[0] < b[0] ? -1 : 1;
}

/** Follow-up predictions after recalls. Never throws: a store read that fails or runs late publishes nothing. */
export class PredictivePrefetch {
	private readonly cache: CacheScriptPort;
	private readonly enabled: boolean;
	private readonly publish: PrefetchPublish | null;
	private readonly now: () => number;
	private readonly admit: ((subject: string) => boolean) | undefined;
	private readonly bucket: TokenBucket;
	private readonly queue: PendingPublish[] = [];
	private dispatched = 0;
	private failed = 0;
	private dropped = 0;

	constructor(options: PredictivePrefetchOptions) {
		this.cache = options.cache;
		this.enabled = options.enabled;
		this.publish = options.publish;
		this.now = options.now;
		this.admit = options.admit;
		this.bucket = new TokenBucket(options.now());
	}

	/**
	 * Records the transition from the previous recall in this (lane, intent) into `query`, then queues the top follow-ups of `query`
	 * and publishes what the token budget allows. Items the budget does not cover wait in the queue for a later call.
	 */
	async observe(input: { lane: string; intent: RecallIntent; query: string; repo?: string }): Promise<void> {
		const publish = this.publish;
		if (!this.enabled || publish === null) return;
		const query = normalizeQuery(input.query);
		if (query === null) return;
		const lane = input.lane.slice(0, PREFETCH_MAX_LANE_CHARS);
		const scope = scopeOf(lane, input.intent);
		const step = await settleWithinMs(
			this.cache.script(PREFETCH_OBSERVE_SCRIPT, [lastKeyOf(scope), successorsKeyOf(scope, query)], [query, String(PREFETCH_LAST_TTL_S)]),
			PREFETCH_READ_DEADLINE_MS,
		);
		if (!step.ok || !step.value.ok) return;
		const reply = parseObserveReply(step.value.value);
		if (reply === null) return;
		if (reply.previous !== null && reply.previous !== query) {
			await settleWithinMs(
				this.cache.script(PREFETCH_TRANSITION_SCRIPT, [successorsKeyOf(scope, reply.previous)], [query, String(PREFETCH_MAX_SUCCESSORS), String(PREFETCH_TRANSITION_TTL_S)]),
				PREFETCH_READ_DEADLINE_MS,
			);
		}
		const top = reply.successors
			.filter(([text]) => text !== query)
			.sort(byRank)
			.slice(0, PREFETCH_TOP_K);
		for (const [text, count] of top) {
			this.enqueue({
				dedupeKey: `prefetch:${digest(`${scope}\n${text}${input.repo === undefined ? "" : `\n${input.repo}`}`)}`,
				payload: { lane, intent: input.intent, query: text, count, ...(input.repo === undefined ? {} : { repo: input.repo }) },
			});
		}
		this.drain(publish);
	}

	stats(): PrefetchStats {
		return { dispatched: this.dispatched, failed: this.failed, dropped: this.dropped, queued: this.queue.length };
	}

	private enqueue(item: PendingPublish): void {
		if (this.queue.length >= PREFETCH_QUEUE_MAX || this.admit?.(PREFETCH_SUBJECT) === false) {
			this.dropped += 1;
			return;
		}
		this.queue.push(item);
	}

	/** Publishes queued items while the bucket has a token. Synchronous, so a burst is spent in one call. */
	private drain(publish: PrefetchPublish): void {
		while (this.queue.length > 0 && this.bucket.take(this.now())) {
			const item = this.queue.shift();
			if (item === undefined) return;
			this.dispatch(publish, item);
		}
	}

	private dispatch(publish: PrefetchPublish, item: PendingPublish): void {
		this.dispatched += 1;
		let sent: Promise<boolean>;
		try {
			sent = publish(PREFETCH_SUBJECT, item.payload, item.dedupeKey);
		} catch {
			this.failed += 1;
			return;
		}
		void sent.then(
			(accepted) => {
				if (!accepted) this.failed += 1;
			},
			() => {
				this.failed += 1;
			},
		);
	}
}
