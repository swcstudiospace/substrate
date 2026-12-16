/**
 * Adaptive cache TTL (v117 phase 116, MF22).
 *
 * A read-through class's write cap is learned from its own hit and stale telemetry, kept in Dragonfly outside the
 * `substrate:v1:` namespace, and clamped to a per-class minimum and maximum. Every adaptive entry carries its expiry in its
 * envelope, so a read never serves it at or past that expiry, whatever TTL the store still holds.
 *
 * `SUBSTRATE_CACHE_ADAPTIVE` (default off): off writes today's envelope with today's TTL and reads no telemetry.
 */

/**
 * The classes whose write cap is learned. Left out on purpose: `brief-snapshot` (the forget-mark TTL is derived from it),
 * `recall-snapshot` (its TTL is the setting's maximum), and `shared` and `emb` (they carry their own per-kind TTLs).
 */
export const CACHE_ADAPTIVE_CLASSES = ["brief", "memory-search", "graph-view", "docs-search", "warehouse"] as const;
export type AdaptiveCacheClass = (typeof CACHE_ADAPTIVE_CLASSES)[number];

export function isAdaptiveClass(klass: string): klass is AdaptiveCacheClass {
	return (CACHE_ADAPTIVE_CLASSES as readonly string[]).includes(klass);
}

export interface TtlBounds {
	minS: number;
	maxS: number;
}

/** Per-class write-cap bounds, seconds. Each contains the class default in `CACHE_TTL`, so the cap is that default until telemetry moves it. */
export const ADAPTIVE_TTL_BOUNDS: Readonly<Record<AdaptiveCacheClass, TtlBounds>> = {
	brief: { minS: 60, maxS: 600 },
	"memory-search": { minS: 120, maxS: 1_200 },
	"graph-view": { minS: 15, maxS: 120 },
	"docs-search": { minS: 60, maxS: 900 },
	warehouse: { minS: 60, maxS: 900 },
};

/** Outcomes a class needs before its telemetry moves the cap; fewer keeps the default. */
export const ADAPTIVE_MIN_OBSERVATIONS = 20;
/** The largest count used or stored per field. Larger telemetry is clamped here, so no value can overflow or dominate. */
export const MAX_TELEMETRY_COUNT = 1_000_000_000;
/** How long a learned cap is reused before telemetry is read again, ms. */
export const ADAPTIVE_REFRESH_MS = 60_000;
/** How long the default cap is reused after a failed or late read, ms. */
export const ADAPTIVE_FAILED_MEMO_MS = 5_000;
/** The most a write-path telemetry read waits before the default cap is used, ms. */
export const ADAPTIVE_READ_DEADLINE_MS = 250;
/** The most a telemetry increment waits before it is dropped, ms. */
export const ADAPTIVE_WRITE_DEADLINE_MS = 250;

/** The Dragonfly hash of telemetry. Outside the cache namespace: it is learned state, not a cached answer. */
export const ADAPTIVE_STATE_KEY = "substrate:cache-adaptive:v1";

/** Adds 1 to the field `ARGV[1]`, holding it at the cap `ARGV[2]`, and returns the new value. */
export const ADAPTIVE_RECORD_SCRIPT = `local n = redis.call("HINCRBY", KEYS[1], ARGV[1], 1); if n > tonumber(ARGV[2]) then redis.call("HSET", KEYS[1], ARGV[1], ARGV[2]) end; return n`;

/** Returns the fields named in `ARGV`, in order; an unset field is nil. */
export const ADAPTIVE_READ_SCRIPT = `return redis.call("HMGET", KEYS[1], unpack(ARGV))`;

export type TelemetryEvent = "hit" | "stale";

export interface AdaptiveCounts {
	hits: number;
	stale: number;
}

/** The one call the telemetry needs from the cache: a Lua script run under its own deadline and breaker. `ReadThroughCache.script` is this. */
export interface CacheScriptPort {
	script(script: string, keys: readonly string[], args: readonly string[]): Promise<{ ok: true; value: unknown } | { ok: false; reason: string }>;
}

export type Settled<T> = { ok: true; value: T } | { ok: false };

/**
 * `work` settled within `ms`. A rejection and a late settle both resolve as `ok: false`; the late result is dropped, and its own
 * rejection is absorbed so it never surfaces as an unhandled one.
 */
export async function settleWithinMs<T>(work: Promise<T>, ms: number): Promise<Settled<T>> {
	const late = Promise.withResolvers<Settled<T>>();
	const timer = setTimeout(() => late.resolve({ ok: false }), ms);
	const done = work.then(
		(value): Settled<T> => ({ ok: true, value }),
		(): Settled<T> => ({ ok: false }),
	);
	try {
		return await Promise.race([done, late.promise]);
	} finally {
		clearTimeout(timer);
	}
}

/** A stored count as a number in [0, MAX_TELEMETRY_COUNT]: NaN and negatives are 0, and anything larger is clamped. */
function sanitizeCount(value: number): number {
	if (Number.isNaN(value) || value <= 0) return 0;
	return Math.min(Math.floor(value), MAX_TELEMETRY_COUNT);
}

/** A count read from the store (a string, or nil for an unset field): a non-numeric or missing value counts as 0. */
export function countOf(raw: unknown): number {
	return typeof raw === "string" ? sanitizeCount(Number(raw)) : 0;
}

/**
 * The write cap for `klass` from its telemetry. Below `ADAPTIVE_MIN_OBSERVATIONS` outcomes the cap is the default, clamped. Otherwise it
 * falls linearly from `maxS` (no stale outcome) to `minS` (all stale): an entry that is served stale often is kept for less time.
 * Always inside the class bounds, whatever the counts are.
 */
export function adaptiveTtlS(klass: AdaptiveCacheClass, counts: AdaptiveCounts, defaultS: number): number {
	const bounds = ADAPTIVE_TTL_BOUNDS[klass];
	const hits = sanitizeCount(counts.hits);
	const stale = sanitizeCount(counts.stale);
	const observed = hits + stale;
	const ttlS = observed < ADAPTIVE_MIN_OBSERVATIONS ? defaultS : bounds.minS + (bounds.maxS - bounds.minS) * (1 - stale / observed);
	return Math.min(bounds.maxS, Math.max(bounds.minS, Math.floor(ttlS)));
}

export interface CacheAdaptiveOptions {
	cache: CacheScriptPort;
	/** The class defaults the cap falls back to; `CACHE_TTL` in production. */
	defaultTtlS: Readonly<Record<AdaptiveCacheClass, number>>;
	now: () => number;
}

interface Memo {
	ttlS: number;
	atMs: number;
	holdMs: number;
}

const NO_COUNTS: AdaptiveCounts = { hits: 0, stale: 0 };

/** The learned write caps of the adaptive classes. A read or an increment that fails or runs late never changes an answer; it only leaves the default in place. */
export class CacheAdaptive {
	private readonly cache: CacheScriptPort;
	private readonly defaultTtlS: Readonly<Record<AdaptiveCacheClass, number>>;
	private readonly now: () => number;
	private readonly memo = new Map<AdaptiveCacheClass, Memo>();

	constructor(options: CacheAdaptiveOptions) {
		this.cache = options.cache;
		this.defaultTtlS = options.defaultTtlS;
		this.now = options.now;
	}

	/** The write cap for `klass`: its learned value, or the default when telemetry is absent, late or unreadable. */
	async capFor(klass: AdaptiveCacheClass): Promise<number> {
		const now = this.now();
		const held = this.memo.get(klass);
		if (held !== undefined && now >= held.atMs && now - held.atMs < held.holdMs) return held.ttlS;
		const counts = await this.readCounts(klass);
		const ttlS = adaptiveTtlS(klass, counts ?? NO_COUNTS, this.defaultTtlS[klass]);
		this.memo.set(klass, { ttlS, atMs: now, holdMs: counts === null ? ADAPTIVE_FAILED_MEMO_MS : ADAPTIVE_REFRESH_MS });
		return ttlS;
	}

	/** One telemetry event for `klass`, counted in Dragonfly under its deadline. A failed or late increment is dropped. */
	async record(klass: AdaptiveCacheClass, event: TelemetryEvent): Promise<void> {
		const field = `${klass}:${event === "hit" ? "h" : "s"}`;
		await settleWithinMs(this.cache.script(ADAPTIVE_RECORD_SCRIPT, [ADAPTIVE_STATE_KEY], [field, String(MAX_TELEMETRY_COUNT)]), ADAPTIVE_WRITE_DEADLINE_MS);
	}

	/** The hit and stale counts of `klass`, or null when the read failed, ran late or was malformed. */
	private async readCounts(klass: AdaptiveCacheClass): Promise<AdaptiveCounts | null> {
		const read = await settleWithinMs(this.cache.script(ADAPTIVE_READ_SCRIPT, [ADAPTIVE_STATE_KEY], [`${klass}:h`, `${klass}:s`]), ADAPTIVE_READ_DEADLINE_MS);
		if (!read.ok || !read.value.ok) return null;
		const reply: unknown = read.value.value;
		if (!Array.isArray(reply) || reply.length !== 2) return null;
		return { hits: countOf(reply[0]), stale: countOf(reply[1]) };
	}
}
