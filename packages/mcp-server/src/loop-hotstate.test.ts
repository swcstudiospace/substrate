/**
 * Loop hotstate cache (Phase 4, unit U1): frontier hints with event
 * invalidation, staleness ages, flush proof, and gate/presence TTL semantics
 * over a fake `CacheLike` with a fake clock. No server, no Redis.
 */
import { describe, expect, test } from "bun:test";
import type { Frontier } from "../../graph/src/frontier.ts";
import {
	cacheFrontier,
	frontierCacheKey,
	frontierInvalidator,
	gatePendingKey,
	invalidateSteeringDirectives,
	onLoopTransition,
	presenceKey,
	readFrontierCache,
	readGatePending,
	readPresence,
	readSteeringDirectives,
	refreshPresence,
	setGatePending,
	setPresence,
	steeringCacheKey,
	type CacheLike,
	type SteeringDirectiveSource,
} from "./loop-hotstate.ts";

const T0 = 1_000_000;

const FRONTIER: Frontier = {
	ready: ["a"],
	blocked: [{ node: "b", blockers: [{ node: "c", state: "running", ageMs: 42 }] }],
	terminal: ["d"],
};

/** An in-memory `CacheLike` whose TTL expiry follows a fake clock in ms. `flush()` deletes every key. */
class FakeHotCache implements CacheLike {
	readonly values = new Map<string, string>();
	readonly expiresAt = new Map<string, number>();
	nowMs = T0;

	private live(key: string): boolean {
		const at = this.expiresAt.get(key);
		if (at === undefined) return this.values.has(key);
		if (at <= this.nowMs) {
			this.expiresAt.delete(key);
			this.values.delete(key);
			return false;
		}
		return this.values.has(key);
	}

	async get(key: string): Promise<string | null> {
		return this.live(key) ? (this.values.get(key) ?? null) : null;
	}

	async set(key: string, value: string, ttlSeconds: number): Promise<void> {
		this.values.set(key, value);
		this.expiresAt.set(key, this.nowMs + ttlSeconds * 1000);
	}

	async del(key: string): Promise<number> {
		const had = this.live(key);
		this.values.delete(key);
		this.expiresAt.delete(key);
		return had ? 1 : 0;
	}

	flush(): void {
		this.values.clear();
		this.expiresAt.clear();
	}
}

describe("loop hotstate key shapes", () => {
	test("frontier, gate and presence keys", () => {
		expect(frontierCacheKey("g1")).toBe("loop:frontier:g1");
		expect(gatePendingKey("g1", "n1")).toBe("loop:gate:g1:n1");
		expect(presenceKey("s1")).toBe("loop:presence:s1");
	});
});

describe("frontier cache with event invalidation", () => {
	test("cache then invalidate-via-event => miss; other graphs untouched", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		await cacheFrontier(fake, "g2", FRONTIER, 60_000, T0);

		const event = { graph_id: "g1", kind: "loop.transition" };
		await onLoopTransition(fake, event);

		const gone = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(gone.frontier).toBeNull();
		expect(gone.stale).toBe(true);

		const kept = await readFrontierCache(fake, "g2", T0, 5_000);
		expect(kept.frontier).toEqual(FRONTIER);
		expect(kept.stale).toBe(false);
	});

	test("a direct invalidator deletes the key, and a graph-less event deletes nothing", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		await onLoopTransition(fake, { graph_id: null });
		expect((await readFrontierCache(fake, "g1", T0, 5_000)).frontier).toEqual(FRONTIER);

		await frontierInvalidator(fake, "g1");
		expect((await readFrontierCache(fake, "g1", T0, 5_000)).frontier).toBeNull();
	});

	test("stale flag flips past maxStaleMs", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		const fresh = await readFrontierCache(fake, "g1", T0 + 5_000, 5_000);
		expect(fresh.frontier).toEqual(FRONTIER);
		expect(fresh.ageMs).toBe(5_000);
		expect(fresh.stale).toBe(false);

		const stale = await readFrontierCache(fake, "g1", T0 + 5_001, 5_000);
		expect(stale.frontier).toEqual(FRONTIER);
		expect(stale.ageMs).toBe(5_001);
		expect(stale.stale).toBe(true);
	});
});

describe("flush proof", () => {
	test("flush misses every reader; explicit re-cache reproduces the identical frontier", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		await setGatePending(fake, "g1", "n1", "pending", 60_000, T0);
		await setPresence(fake, "s1", "active", 60_000, T0);

		const before = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(before.frontier).toEqual(FRONTIER);
		expect(await readGatePending<string>(fake, "g1", "n1", T0)).not.toBeNull();
		expect(await readPresence<string>(fake, "s1", T0)).not.toBeNull();

		fake.flush();

		const flushed = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(flushed.frontier).toBeNull();
		expect(flushed.stale).toBe(true);
		expect(await readGatePending<string>(fake, "g1", "n1", T0)).toBeNull();
		expect(await readPresence<string>(fake, "s1", T0)).toBeNull();

		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);
		const after = await readFrontierCache(fake, "g1", T0, 5_000);
		expect(after.frontier).toEqual(before.frontier);
		expect(after.frontier).toEqual(FRONTIER);
		expect(after.ageMs).toBe(0);
		expect(after.stale).toBe(false);
	});
});

describe("gate and presence TTL semantics (fake clock)", () => {
	test("gate pending is served within its TTL and misses after it", async () => {
		const fake = new FakeHotCache();
		await setGatePending(fake, "g1", "n1", "pending", 2_000, T0);

		const hit = await readGatePending<string>(fake, "g1", "n1", T0 + 1_999);
		expect(hit).toEqual({ value: "pending", setAtMs: T0, ageMs: 1_999 });

		fake.nowMs = T0 + 2_000;
		expect(await readGatePending<string>(fake, "g1", "n1", T0 + 2_000)).toBeNull();
	});

	test("presence is served within its TTL, misses after it, and refresh extends the lifetime", async () => {
		const fake = new FakeHotCache();
		await setPresence(fake, "s1", "active", 2_000, T0);

		expect((await readPresence<string>(fake, "s1", T0 + 1_999))?.value).toBe("active");

		fake.nowMs = T0 + 2_000;
		expect(await readPresence<string>(fake, "s1", T0 + 2_000)).toBeNull();

		fake.nowMs = T0;
		await setPresence(fake, "s1", "active", 2_000, T0);
		fake.nowMs = T0 + 1_500;
		await refreshPresence(fake, "s1", "active", 2_000, T0 + 1_500);

		expect((await readPresence<string>(fake, "s1", T0 + 2_500))?.value).toBe("active");

		fake.nowMs = T0 + 3_500;
		expect(await readPresence<string>(fake, "s1", T0 + 3_500)).toBeNull();
	});
});

describe("frontier staleness boundary and envelope validation", () => {
	test("nowMs behind computedAtMs clamps age to zero and reads fresh", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		const behind = await readFrontierCache(fake, "g1", T0 - 5_000, 5_000);

		expect(behind.frontier).toEqual(FRONTIER);
		expect(behind.ageMs).toBe(0);
		expect(behind.stale).toBe(false);
	});

	test("a non-JSON entry and a wrong-shape envelope both read as a miss", async () => {
		const fake = new FakeHotCache();
		await fake.set(frontierCacheKey("g1"), "not-json{{{", 60);
		await fake.set(frontierCacheKey("g2"), JSON.stringify({ computedAtMs: "soon" }), 60);

		for (const graphId of ["g1", "g2"]) {
			const read = await readFrontierCache(fake, graphId, T0, 5_000);
			expect(read.frontier).toBeNull();
			expect(read.ageMs).toBe(Number.POSITIVE_INFINITY);
			expect(read.stale).toBe(true);
		}
	});

	test("readFrontierCache rejects a negative or non-finite maxStaleMs", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		await expect(readFrontierCache(fake, "g1", T0, -1)).rejects.toThrow(RangeError);
		await expect(readFrontierCache(fake, "g1", T0, Number.NaN)).rejects.toThrow(RangeError);
	});

	test("cacheFrontier rejects a non-positive or non-finite ttlMs", async () => {
		const fake = new FakeHotCache();

		await expect(cacheFrontier(fake, "g1", FRONTIER, 0, T0)).rejects.toThrow(RangeError);
		await expect(cacheFrontier(fake, "g1", FRONTIER, Number.NaN, T0)).rejects.toThrow(RangeError);
	});

	test("a frontier hint expires at its TTL and re-caching replaces it with a fresh age", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 1_000, T0);
		fake.nowMs = T0 + 1_000;
		const expired = await readFrontierCache(fake, "g1", T0 + 1_000, 5_000);
		expect(expired.frontier).toBeNull();
		expect(expired.stale).toBe(true);

		const replacement: Frontier = { ready: ["x"], blocked: [], terminal: [] };
		fake.nowMs = T0 + 60_000;
		await cacheFrontier(fake, "g1", replacement, 60_000, T0 + 60_000);
		const reRead = await readFrontierCache(fake, "g1", T0 + 61_000, 5_000);
		expect(reRead.frontier).toEqual(replacement);
		expect(reRead.ageMs).toBe(1_000);
		expect(reRead.stale).toBe(false);
	});

	test("an empty-string graph id event invalidates nothing", async () => {
		const fake = new FakeHotCache();
		await cacheFrontier(fake, "g1", FRONTIER, 60_000, T0);

		await onLoopTransition(fake, { graph_id: "" });

		expect((await readFrontierCache(fake, "g1", T0, 5_000)).frontier).toEqual(FRONTIER);
	});
});

describe("gate and presence hint enrichment", () => {
	test("gate hint age clamps at zero when nowMs precedes setAtMs", async () => {
		const fake = new FakeHotCache();
		await setGatePending(fake, "g1", "n1", "pending", 60_000, T0);

		expect(await readGatePending<string>(fake, "g1", "n1", T0 - 1_000)).toEqual({
			value: "pending",
			setAtMs: T0,
			ageMs: 0,
		});
	});

	test("a corrupt gate entry reads as null and a different node misses", async () => {
		const fake = new FakeHotCache();
		await fake.set(gatePendingKey("g1", "n1"), "{{{corrupt", 60);

		expect(await readGatePending<string>(fake, "g1", "n1", T0)).toBeNull();

		await setGatePending(fake, "g1", "n1", "pending", 60_000, T0);
		expect(await readGatePending<string>(fake, "g1", "n2", T0)).toBeNull();
	});

	test("overwriting a gate hint serves the new value with the new setAtMs", async () => {
		const fake = new FakeHotCache();
		await setGatePending(fake, "g1", "n1", "first", 60_000, T0);
		await setGatePending(fake, "g1", "n1", "second", 60_000, T0 + 3_000);

		expect(await readGatePending<string>(fake, "g1", "n1", T0 + 4_000)).toEqual({
			value: "second",
			setAtMs: T0 + 3_000,
			ageMs: 1_000,
		});
	});

	test("presence TTL rounds up to whole seconds", async () => {
		const fake = new FakeHotCache();
		await setPresence(fake, "s1", "active", 1_500, T0);

		expect((await readPresence<string>(fake, "s1", T0 + 1_999))?.value).toBe("active");

		fake.nowMs = T0 + 2_000;
		expect(await readPresence<string>(fake, "s1", T0 + 2_000)).toBeNull();
	});

	test("presence refresh stores the refreshed value, not just a new TTL", async () => {
		const fake = new FakeHotCache();
		await setPresence(fake, "s1", "before", 60_000, T0);
		await refreshPresence(fake, "s1", "after", 60_000, T0 + 5_000);

		expect(await readPresence<string>(fake, "s1", T0 + 6_000)).toEqual({
			value: "after",
			setAtMs: T0 + 5_000,
			ageMs: 1_000,
		});
	});
});

interface FakeDirective {
	id: string;
	action: string;
	body: string;
}

const DIRECTIVES_A: readonly FakeDirective[] = [
	{ id: "d1", action: "pause", body: "hold for review" },
	{ id: "d2", action: "annotate", body: "note the risk" },
];

const DIRECTIVES_B: readonly FakeDirective[] = [{ id: "d3", action: "redirect", body: "take the other path" }];

/**
 * The durable record as an injected read-only source: a generation the
 * owner bumps on every directive change, plus the directives themselves.
 * `loads` counts durable loads so a test can prove the fast path served from
 * cache; `writes` proves the cache never wrote the record back.
 */
class FakeDirectiveSource implements SteeringDirectiveSource<FakeDirective> {
	generationValue = 1;
	directives: readonly FakeDirective[] = DIRECTIVES_A;
	loads = 0;
	writes = 0;

	async generation(_sessionId: string): Promise<number> {
		return this.generationValue;
	}

	async loadDirectives(_sessionId: string): Promise<readonly FakeDirective[]> {
		this.loads++;
		return this.directives;
	}
}

describe("steering directive fast path (S5 5.2)", () => {
	test("steering cache key follows the loop key shape", () => {
		expect(steeringCacheKey("s1")).toBe("loop:steering:s1");
	});

	test("fast-path read returns the same directives as the durable record (parity)", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		const viaFastPath = await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		const fromDurable = await source.loadDirectives("s1");

		expect(viaFastPath).toEqual(fromDurable);
		expect(viaFastPath).toEqual(DIRECTIVES_A);
	});

	test("a second fast-path read at the same generation is served from cache, not the durable record", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		const loadsAfterFirst = source.loads;
		const again = await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 1_000);

		expect(again).toEqual(DIRECTIVES_A);
		expect(source.loads).toBe(loadsAfterFirst);
	});

	test("a generation bump invalidates the cached directive view", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		const loadsAfterFirst = source.loads;

		source.generationValue = 2;
		source.directives = DIRECTIVES_B;
		const afterBump = await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 1_000);

		expect(afterBump).toEqual(DIRECTIVES_B);
		expect(source.loads).toBe(loadsAfterFirst + 1);
	});

	test("invalidateSteeringDirectives drops the cached view so the next read reloads", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		const loadsAfterFirst = source.loads;

		await invalidateSteeringDirectives(fake, "s1");
		await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 1_000);

		expect(source.loads).toBe(loadsAfterFirst + 1);
	});

	test("cache-off configuration produces identical output to cache-on", async () => {
		const source = new FakeDirectiveSource();

		const cacheOn = new FakeHotCache();
		const onFirst = await readSteeringDirectives(cacheOn, source, "s1", 60_000, T0);
		const onSecond = await readSteeringDirectives(cacheOn, source, "s1", 60_000, T0 + 1_000);

		const cacheOffCache = new FakeHotCache();
		const off = await readSteeringDirectives(cacheOffCache, source, "s1", 60_000, T0 + 1_000, { enabled: false });
		const offNullCache = await readSteeringDirectives(null, source, "s1", 60_000, T0 + 1_000, { enabled: false });

		expect(off).toEqual(onSecond);
		expect(off).toEqual(onFirst);
		expect(offNullCache).toEqual(onSecond);
		// Cache-off never touched its cache: the key was never written.
		expect(cacheOffCache.values.has(steeringCacheKey("s1"))).toBe(false);
	});

	test("cache-off reads the durable record on every call, even when a cache entry exists", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		const loadsAfterPrime = source.loads;

		source.directives = DIRECTIVES_B;
		const off = await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 1_000, { enabled: false });

		// The generation did not move, but cache-off ignores the view entirely.
		expect(off).toEqual(DIRECTIVES_B);
		expect(source.loads).toBe(loadsAfterPrime + 1);
	});

	test("the fast path never writes the durable record", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();

		await readSteeringDirectives(fake, source, "s1", 60_000, T0);
		await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 1_000);
		await invalidateSteeringDirectives(fake, "s1");
		await readSteeringDirectives(fake, source, "s1", 60_000, T0 + 2_000, { enabled: false });

		expect(source.writes).toBe(0);
		expect(source.directives).toEqual(DIRECTIVES_A);
		expect(source.generationValue).toBe(1);
	});

	test("a corrupt steering entry reads as a miss and reloads from the durable record", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();
		await fake.set(steeringCacheKey("s1"), "{{{corrupt", 60);

		const got = await readSteeringDirectives(fake, source, "s1", 60_000, T0);

		expect(got).toEqual(DIRECTIVES_A);
		expect(source.loads).toBe(1);
	});

	test("a cache that throws on get/set still answers from the durable record (fail-open)", async () => {
		const source = new FakeDirectiveSource();
		const broken: CacheLike = {
			async get() {
				throw new Error("cache down");
			},
			async set() {
				throw new Error("cache down");
			},
			async del() {
				throw new Error("cache down");
			},
		};

		const got = await readSteeringDirectives(broken, source, "s1", 60_000, T0);

		expect(got).toEqual(DIRECTIVES_A);
		await invalidateSteeringDirectives(broken, "s1");
	});

	test("a generation-probe failure falls back to the durable record (fail-open)", async () => {
		const fake = new FakeHotCache();
		const source = new FakeDirectiveSource();
		source.generation = async () => {
			throw new Error("generation down");
		};

		const got = await readSteeringDirectives(fake, source, "s1", 60_000, T0);

		expect(got).toEqual(DIRECTIVES_A);
		expect(source.loads).toBe(1);
	});
});
