import { describe, expect, test } from "bun:test";
import { CACHE_TTL, type CacheRedis, ReadThroughCache } from "./cache.ts";
import {
	ADAPTIVE_FAILED_MEMO_MS,
	ADAPTIVE_MIN_OBSERVATIONS,
	ADAPTIVE_RECORD_SCRIPT,
	ADAPTIVE_READ_SCRIPT,
	ADAPTIVE_STATE_KEY,
	ADAPTIVE_TTL_BOUNDS,
	CACHE_ADAPTIVE_CLASSES,
	CacheAdaptive,
	adaptiveTtlS,
	type AdaptiveCacheClass,
	type CacheScriptPort,
} from "./cache-adaptive.ts";

/** Counts that try to break the bounds: NaN, infinities, negatives, the floor, and values past any clamp. */
const ADVERSARIAL = [Number.NaN, Number.NEGATIVE_INFINITY, -1, 0, 0.5, ADAPTIVE_MIN_OBSERVATIONS - 1, ADAPTIVE_MIN_OBSERVATIONS, 1e9, 1e300, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER];

describe("adaptiveTtlS", () => {
	test("the cap stays inside each class's bounds, as integers, under adversarial telemetry", () => {
		for (const klass of CACHE_ADAPTIVE_CLASSES) {
			const bounds = ADAPTIVE_TTL_BOUNDS[klass];
			for (const hits of ADVERSARIAL) {
				for (const stale of ADVERSARIAL) {
					const ttl = adaptiveTtlS(klass, { hits, stale }, CACHE_TTL[klass]);
					expect({ klass, hits, stale, integer: Number.isInteger(ttl), inside: ttl >= bounds.minS && ttl <= bounds.maxS }).toEqual({
						klass,
						hits,
						stale,
						integer: true,
						inside: true,
					});
				}
			}
		}
	});

	test("all hits hold the longest cap and all stale the shortest", () => {
		for (const klass of CACHE_ADAPTIVE_CLASSES) {
			const bounds = ADAPTIVE_TTL_BOUNDS[klass];
			expect(adaptiveTtlS(klass, { hits: 1_000_000, stale: 0 }, CACHE_TTL[klass])).toBe(bounds.maxS);
			expect(adaptiveTtlS(klass, { hits: 0, stale: 1_000_000 }, CACHE_TTL[klass])).toBe(bounds.minS);
			expect(adaptiveTtlS(klass, { hits: Number.POSITIVE_INFINITY, stale: 0 }, CACHE_TTL[klass])).toBe(bounds.maxS);
		}
	});

	test("below the observation floor the class default holds", () => {
		expect(adaptiveTtlS("brief", { hits: 5, stale: 5 }, CACHE_TTL.brief)).toBe(CACHE_TTL.brief);
		expect(adaptiveTtlS("brief", { hits: 0, stale: 0 }, CACHE_TTL.brief)).toBe(CACHE_TTL.brief);
		expect(adaptiveTtlS("brief", { hits: Number.NaN, stale: Number.NEGATIVE_INFINITY }, CACHE_TTL.brief)).toBe(CACHE_TTL.brief);
	});

	test("more stale outcomes never raise the cap", () => {
		const caps = [0, 50, 100, 200, 400, 800, 1_600, 10_000].map((stale) => adaptiveTtlS("memory-search", { hits: 500, stale }, CACHE_TTL["memory-search"]));
		expect(caps).toEqual([...caps].sort((a, b) => b - a));
	});

	test("every class default sits inside its own bounds", () => {
		for (const klass of CACHE_ADAPTIVE_CLASSES) {
			const bounds = ADAPTIVE_TTL_BOUNDS[klass];
			expect({ klass, inside: CACHE_TTL[klass] >= bounds.minS && CACHE_TTL[klass] <= bounds.maxS }).toEqual({ klass, inside: true });
		}
	});
});

/** A Dragonfly stand-in that keeps every value past its TTL, so an expired entry can only be refused by its own envelope. It answers the two adaptive scripts with their Redis semantics. */
class FakeStore implements CacheRedis {
	readonly values = new Map<string, string>();
	readonly hashes = new Map<string, Map<string, string>>();
	readonly ttls: number[] = [];
	evals = 0;
	evalFails = false;
	evalHangs = false;

	hash(key: string): Map<string, string> {
		const existing = this.hashes.get(key);
		if (existing !== undefined) return existing;
		const created = new Map<string, string>();
		this.hashes.set(key, created);
		return created;
	}

	async get(key: string): Promise<string | null> {
		return this.values.get(key) ?? null;
	}

	async set(key: string, value: string, ttlSeconds: number): Promise<void> {
		this.values.set(key, value);
		this.ttls.push(ttlSeconds);
	}

	async incr(key: string): Promise<number> {
		const next = Number(this.values.get(key) ?? "0") + 1;
		this.values.set(key, String(next));
		return next;
	}

	async eval(script: string, keys: readonly string[], args: readonly string[]): Promise<unknown> {
		this.evals += 1;
		if (this.evalFails) throw new Error("connect ECONNREFUSED");
		if (this.evalHangs) return Promise.withResolvers<unknown>().promise;
		const [key = ""] = keys;
		const hash = this.hash(key);
		if (script === ADAPTIVE_READ_SCRIPT) return args.map((field) => hash.get(field) ?? null);
		if (script === ADAPTIVE_RECORD_SCRIPT) {
			const [field = "", cap = "0"] = args;
			const next = Math.min(Number(hash.get(field) ?? "0") + 1, Number(cap));
			hash.set(field, String(next));
			return next;
		}
		throw new Error("unexpected script");
	}
}

/** The cache's script seam over the store: a rejected eval is `ok: false`, as `ReadThroughCache.script` reports it. */
function scriptPort(store: FakeStore): CacheScriptPort {
	return {
		script: async (script, keys, args) => {
			try {
				return { ok: true, value: await store.eval(script, keys, args) };
			} catch {
				return { ok: false, reason: "failed" };
			}
		},
	};
}

function seedTelemetry(store: FakeStore, klass: AdaptiveCacheClass, counts: { hits: string; stale: string }): void {
	const hash = store.hash(ADAPTIVE_STATE_KEY);
	hash.set(`${klass}:h`, counts.hits);
	hash.set(`${klass}:s`, counts.stale);
}

function cacheWith(store: FakeStore, clock: { ms: number }, adaptiveTtl: boolean): ReadThroughCache {
	return new ReadThroughCache({ redis: store, enabled: true, now: () => clock.ms, adaptiveTtl, log: () => {} });
}

function brief(cache: ReadThroughCache, load: () => Promise<string>): Promise<string> {
	return cache.getOrLoad({ klass: "brief", surface: "cursor", args: { q: "x" }, generations: [], load });
}

/** The envelope the one stored entry carries. */
function storedEnvelope(store: FakeStore): { v: string; exp?: number } {
	const [raw = "{}"] = [...store.values.values()];
	return JSON.parse(raw) as { v: string; exp?: number };
}

describe("the write cap and the read expiry", () => {
	test("an adaptive write expires at its learned cap, and a read never serves it past that expiry", async () => {
		const store = new FakeStore();
		const clock = { ms: 1_000_000 };
		seedTelemetry(store, "brief", { hits: "0", stale: "1000" });
		const cache = cacheWith(store, clock, true);
		let loads = 0;
		const load = async (): Promise<string> => {
			loads += 1;
			return `load-${loads}`;
		};
		expect(await brief(cache, load)).toBe("load-1");
		expect(store.ttls).toEqual([ADAPTIVE_TTL_BOUNDS.brief.minS]);
		expect(storedEnvelope(store).exp).toBe(clock.ms + ADAPTIVE_TTL_BOUNDS.brief.minS * 1000);

		clock.ms += ADAPTIVE_TTL_BOUNDS.brief.minS * 1000 - 1;
		expect(await brief(cache, load)).toBe("load-1");

		clock.ms += 1;
		expect(await brief(cache, load)).toBe("load-2");
		expect(loads).toBe(2);
	});

	test("with no telemetry an adaptive write keeps the class default, and its expiry is the default lifetime", async () => {
		const store = new FakeStore();
		const clock = { ms: 2_000_000 };
		const cache = cacheWith(store, clock, true);
		await brief(cache, async () => "fresh");
		expect(store.ttls).toEqual([CACHE_TTL.brief]);
		expect(storedEnvelope(store).exp).toBe(clock.ms + CACHE_TTL.brief * 1000);
	});

	test("a failed telemetry read writes with the default TTL", async () => {
		const store = new FakeStore();
		const clock = { ms: 3_000_000 };
		store.evalFails = true;
		const cache = cacheWith(store, clock, true);
		await brief(cache, async () => "fresh");
		expect(store.ttls).toEqual([CACHE_TTL.brief]);
		expect(storedEnvelope(store).exp).toBe(clock.ms + CACHE_TTL.brief * 1000);
	});

	test("a telemetry read that runs past its deadline writes with the default TTL", async () => {
		const store = new FakeStore();
		const clock = { ms: 4_000_000 };
		store.evalHangs = true;
		const cache = cacheWith(store, clock, true);
		await brief(cache, async () => "fresh");
		expect(store.ttls).toEqual([CACHE_TTL.brief]);
	});

	test("with the flag off the entry is today's envelope and TTL, and no telemetry is read", async () => {
		const store = new FakeStore();
		const clock = { ms: 5_000_000 };
		seedTelemetry(store, "brief", { hits: "0", stale: "1000" });
		const cache = cacheWith(store, clock, false);
		await brief(cache, async () => "fresh");
		expect(store.ttls).toEqual([CACHE_TTL.brief]);
		expect([...store.values.values()]).toEqual([JSON.stringify({ v: "fresh" })]);
		expect(store.evals).toBe(0);
	});

	test("recorded hits and stale serves are counted in the telemetry hash", async () => {
		const store = new FakeStore();
		const adaptive = new CacheAdaptive({ cache: scriptPort(store), defaultTtlS: CACHE_TTL, now: () => 6_000_000 });
		await adaptive.record("brief", "hit");
		await adaptive.record("brief", "hit");
		await adaptive.record("brief", "stale");
		expect({ hits: store.hash(ADAPTIVE_STATE_KEY).get("brief:h"), stale: store.hash(ADAPTIVE_STATE_KEY).get("brief:s") }).toEqual({ hits: "2", stale: "1" });
	});
});

describe("CacheAdaptive", () => {
	test("a failed read holds the default for the failed-read window only, then reads telemetry again", async () => {
		const store = new FakeStore();
		let now = 7_000_000;
		const adaptive = new CacheAdaptive({ cache: scriptPort(store), defaultTtlS: CACHE_TTL, now: () => now });
		store.evalFails = true;
		expect(await adaptive.capFor("brief")).toBe(CACHE_TTL.brief);
		store.evalFails = false;
		seedTelemetry(store, "brief", { hits: "0", stale: "1000" });
		now += ADAPTIVE_FAILED_MEMO_MS - 1;
		expect(await adaptive.capFor("brief")).toBe(CACHE_TTL.brief);
		now += 1;
		expect(await adaptive.capFor("brief")).toBe(ADAPTIVE_TTL_BOUNDS.brief.minS);
	});
});
