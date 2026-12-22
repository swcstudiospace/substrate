import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import type { NexusPort } from "./port.ts";
import {
	composeRecall,
	recallCacheKey,
	type ComposedRecall,
	type ComposeDeps,
	type RecallRunRecord,
	type SourceHit,
} from "./recall-compose.ts";

const NOW = 1_700_000_000_000;
const SPACE = "sub-shared";
const QUERY = "what is known";
const SURFACE = "memory-search";

function hit(source: SourceHit["source"], concept: string, text: string, score: number): SourceHit {
	return { source, concept, text, score, provenance: null };
}

function fakeNexus(recall: NexusPort["recall"]): NexusPort {
	const notConfigured = async () => ({ ok: false, reason: "not-configured" }) as const;
	return {
		configured: true,
		health: notConfigured,
		executeKip: notConfigured,
		observe: notConfigured,
		recall,
		revise: notConfigured,
		forget: notConfigured,
		probe: notConfigured,
		attention: notConfigured,
		maintain: notConfigured,
		exportDigest: notConfigured,
	};
}

interface HarnessOptions {
	nexusRecall?: NexusPort["recall"];
	index?: (query: string, limit: number) => Promise<SourceHit[]>;
	hindsight?: (query: string, limit: number) => Promise<SourceHit[]>;
	lightrag?: (query: string, limit: number) => Promise<SourceHit[]>;
	withCache?: boolean;
	persistRun?: (run: RecallRunRecord) => Promise<void>;
}

function makeHarness(options: HarnessOptions = {}) {
	const calls = { nexus: 0, index: 0, hindsight: 0, lightrag: 0, cacheGet: 0, cacheSet: 0, persist: 0 };
	const persisted: RecallRunRecord[] = [];
	const store = new Map<string, { value: ComposedRecall; storedAtMs: number }>();
	const nexusRecall: NexusPort["recall"] =
		options.nexusRecall ?? (async () => ({ ok: true, value: { hits: [], briefing: null } }));
	const deps: ComposeDeps = {
		nexus: fakeNexus(async (input) => {
			calls.nexus += 1;
			return nexusRecall(input);
		}),
		indexSearch: async (query, limit) => {
			calls.index += 1;
			return options.index ? options.index(query, limit) : [];
		},
		hindsightRecall: async (query, limit) => {
			calls.hindsight += 1;
			return options.hindsight ? options.hindsight(query, limit) : [];
		},
		lightragSearch: async (query, limit) => {
			calls.lightrag += 1;
			return options.lightrag ? options.lightrag(query, limit) : [];
		},
		cache:
			options.withCache === false
				? null
				: {
						get: async (key) => {
							calls.cacheGet += 1;
							return store.get(key) ?? null;
						},
						set: async (key, value) => {
							calls.cacheSet += 1;
							store.set(key, { value, storedAtMs: NOW });
						},
					},
		persistRun: async (run) => {
			calls.persist += 1;
			persisted.push(run);
			if (options.persistRun) await options.persistRun(run);
		},
		now: () => NOW,
	};
	const seed = (storedAtMs: number, value: ComposedRecall) =>
		store.set(recallCacheKey(SPACE, QUERY), { value, storedAtMs });
	return { deps, calls, persisted, store, seed };
}

function storedRecall(hits: SourceHit[]): ComposedRecall {
	return {
		state: "success",
		hits,
		cache: "miss",
		nexus: "used",
		degradedReasons: [],
		statePath: ["idle", "loading", "success"],
		runId: "stored-run",
	};
}

describe("recallCacheKey", () => {
	test("is versioned, spaced and carries only the query digest", () => {
		const digest = createHash("sha256").update(QUERY).digest("hex");
		expect(recallCacheKey(SPACE, QUERY)).toBe(`anda:recall:v1:${SPACE}:${digest}`);
	});
});

describe("composeRecall cache", () => {
	test("fresh cache hit returns the stored value with zero source calls", async () => {
		const stored = storedRecall([hit("index", "cached", "cached text", 0.7)]);
		const { deps, calls, seed } = makeHarness({
			index: async () => {
				throw new Error("must not be called");
			},
		});
		seed(NOW - 5_000, stored);

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, ttlS: 10 }, deps);

		expect(result).toEqual({ ...stored, cache: "hit" });
		expect(calls).toEqual({ nexus: 0, index: 0, hindsight: 0, lightrag: 0, cacheGet: 1, cacheSet: 0, persist: 0 });
	});

	test("stale entry is recomposed on success and written back", async () => {
		const { deps, calls, seed } = makeHarness({
			index: async () => [hit("index", "fresh", "fresh text", 0.8)],
		});
		seed(NOW - 15_000, storedRecall([hit("index", "old", "old text", 0.9)]));

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, ttlS: 10 }, deps);

		expect(result.state).toBe("success");
		expect(result.cache).toBe("miss");
		expect(result.hits).toEqual([hit("index", "fresh", "fresh text", 0.8)]);
		expect(calls.cacheSet).toBe(1);
		expect(calls.persist).toBe(1);
	});

	test("stale entry is served degraded when recomposition totally fails", async () => {
		const staleHits = [hit("hindsight", "old", "old text", 0.6)];
		const fail = async (): Promise<SourceHit[]> => {
			throw new Error("down");
		};
		const { deps, calls, persisted, seed } = makeHarness({
			nexusRecall: async () => ({ ok: false, reason: "unavailable" }),
			index: fail,
			hindsight: fail,
			lightrag: fail,
		});
		seed(NOW - 15_000, storedRecall(staleHits));

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, ttlS: 10 }, deps);

		expect(result.state).toBe("degraded");
		expect(result.cache).toBe("stale");
		expect(result.nexus).toBe("unavailable");
		expect(result.hits).toEqual(staleHits);
		expect(result.degradedReasons).toContain("cache_stale");
		expect(result.degradedReasons).toContain("nexus_unavailable");
		expect(result.statePath).toEqual(["idle", "loading", "degraded"]);
		expect(calls.cacheSet).toBe(0);
		expect(persisted).toHaveLength(1);
		expect(persisted[0]?.state).toBe("degraded");
		expect(persisted[0]?.hitCount).toBe(1);
		expect(persisted[0]?.sourcesUsed).toEqual([]);
	});
});

describe("composeRecall composition", () => {
	test("miss composes all four sources with exact dedup and sort", async () => {
		const { deps, calls, persisted } = makeHarness({
			nexusRecall: async () => ({
				ok: true,
				value: {
					hits: [{ concept: "zeta", text: "Alpha  Fact", score: 0.5, actor: "a", provenance: "receipt-1" }],
					briefing: null,
				},
			}),
			index: async () => [{ source: "index", concept: "alpha", text: "alpha fact", score: 0.9, provenance: "idx" }],
			hindsight: async () => [hit("hindsight", "beta", "second", 0.9)],
			lightrag: async () => [hit("lightrag", "aardvark", "third", 0.9)],
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		// First hit in fixed source order (anda) keeps its fields; score is the max (index's 0.9) and
		// provenance becomes the sorted contributing sources. Equal scores tie-break by concept ascending.
		expect(result.hits).toEqual([
			hit("lightrag", "aardvark", "third", 0.9),
			hit("hindsight", "beta", "second", 0.9),
			{ source: "anda", concept: "zeta", text: "Alpha  Fact", score: 0.9, provenance: "anda,index" },
		]);
		expect(result.state).toBe("success");
		expect(result.cache).toBe("miss");
		expect(result.nexus).toBe("used");
		expect(result.degradedReasons).toEqual([]);
		expect(result.statePath).toEqual(["idle", "loading", "success"]);
		expect(calls.cacheSet).toBe(1);
		expect(persisted).toHaveLength(1);
		expect(persisted[0]).toEqual({
			runId: result.runId,
			at: new Date(NOW).toISOString(),
			queryHash: createHash("sha256").update(QUERY).digest("hex"),
			space: SPACE,
			state: "success",
			hitCount: 3,
			sourcesUsed: ["anda", "index", "hindsight", "lightrag"],
		});
	});

	test("nexus unavailable falls back to the other sources, degraded with the marker", async () => {
		const { deps } = makeHarness({
			nexusRecall: async () => ({ ok: false, reason: "timeout" }),
			index: async () => [hit("index", "only", "only text", 0.4)],
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("degraded");
		expect(result.nexus).toBe("unavailable");
		expect(result.degradedReasons).toEqual(["nexus_unavailable"]);
		expect(result.hits).toEqual([hit("index", "only", "only text", 0.4)]);
		expect(result.statePath).toEqual(["idle", "loading", "degraded"]);
	});

	test("nexus not-configured with no hits is empty, still carrying the degraded reason", async () => {
		const { deps } = makeHarness({
			nexusRecall: async () => ({ ok: false, reason: "not-configured" }),
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("empty");
		expect(result.nexus).toBe("not-configured");
		expect(result.degradedReasons).toEqual(["nexus_unavailable"]);
		expect(result.hits).toEqual([]);
		expect(result.statePath).toEqual(["idle", "loading", "empty"]);
	});

	test("one throwing source yields a partial, labeled degradation", async () => {
		const { deps, persisted } = makeHarness({
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			hindsight: async () => {
				throw new Error("hindsight down");
			},
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("degraded");
		expect(result.degradedReasons).toEqual(["source_failed:hindsight"]);
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
		expect(persisted[0]?.sourcesUsed).toEqual(["anda", "index", "lightrag"]);
	});

	test("empty everywhere is empty", async () => {
		const { deps } = makeHarness();

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("empty");
		expect(result.nexus).toBe("used");
		expect(result.degradedReasons).toEqual([]);
		expect(result.hits).toEqual([]);
	});

	test("all sources and the nexus failing with no stale value is error", async () => {
		const fail = async (): Promise<SourceHit[]> => {
			throw new Error("down");
		};
		const { deps, calls } = makeHarness({
			nexusRecall: async () => ({ ok: false, reason: "breaker-open" }),
			index: fail,
			hindsight: fail,
			lightrag: fail,
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("error");
		expect(result.hits).toEqual([]);
		expect(result.degradedReasons).toEqual([
			"nexus_unavailable",
			"source_failed:index",
			"source_failed:hindsight",
			"source_failed:lightrag",
		]);
		expect(result.statePath).toEqual(["idle", "loading", "error"]);
		expect(calls.cacheSet).toBe(0);
		expect(calls.persist).toBe(1);
	});

	test("no cache injected composes as bypass", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "kept", "kept text", 0.3)],
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("success");
		expect(result.cache).toBe("bypass");
	});
});

describe("composeRecall persistence and identity", () => {
	test("persistRun failure is tolerated: same state and hits, persist_failed appended", async () => {
		const { deps } = makeHarness({
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			persistRun: async () => {
				throw new Error("ledger down");
			},
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("success");
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
		expect(result.degradedReasons).toEqual(["persist_failed"]);
	});

	test("runId is the deterministic sha256 of [space, query, surface]", async () => {
		const first = makeHarness({ withCache: false });
		const second = makeHarness({ withCache: false });

		const a = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, first.deps);
		const b = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, second.deps);
		const otherSurface = await composeRecall({ query: QUERY, space: SPACE, surface: "other" }, second.deps);

		const expected = createHash("sha256").update(JSON.stringify([SPACE, QUERY, SURFACE])).digest("hex");
		expect(a.runId).toBe(expected);
		expect(b.runId).toBe(expected);
		expect(otherSurface.runId).not.toBe(expected);
	});

	test("empty query is an error with zero calls of any kind", async () => {
		const { deps, calls } = makeHarness();

		const result = await composeRecall({ query: "   ", space: SPACE, surface: SURFACE }, deps);

		expect(result.state).toBe("error");
		expect(result.cache).toBe("bypass");
		expect(result.hits).toEqual([]);
		expect(result.statePath).toEqual(["idle", "loading", "error"]);
		expect(calls).toEqual({ nexus: 0, index: 0, hindsight: 0, lightrag: 0, cacheGet: 0, cacheSet: 0, persist: 0 });
	});
});

describe("router skips (XFD-65)", () => {
	test("a skipped store is not called, its reason is recorded, and the other stores' hits keep their provenance", async () => {
		const { deps, calls } = makeHarness({ withCache: false, index: async () => [{ ...hit("index", "c", "a fact", 0.5), provenance: "mem-1" }], lightrag: async () => [hit("lightrag", "d", "a doc", 0.4)] });
		const out = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, skipped: [{ store: "anda", reason: "unavailable" }] }, deps);
		expect(calls).toMatchObject({ nexus: 0, index: 1, lightrag: 1 });
		expect(out.state).toBe("degraded");
		expect(out.degradedReasons).toEqual(["source_skipped:anda:unavailable"]);
		expect(out.hits.map((h) => [h.source, h.provenance])).toEqual([["index", "mem-1"], ["lightrag", null]]);
	});
	test("both derived stores skipped: the index still answers, and nothing it says is lost", async () => {
		const { deps, calls } = makeHarness({ withCache: false, index: async () => [{ ...hit("index", "c", "a fact", 0.5), provenance: "mem-1" }] });
		const out = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, skipped: [{ store: "lightrag", reason: "unavailable" }, { store: "anda", reason: "unknown" }] }, deps);
		expect(calls).toMatchObject({ nexus: 0, lightrag: 0 });
		expect(out.degradedReasons).toEqual(["source_skipped:anda:unknown", "source_skipped:lightrag:unavailable"]);
		expect(out.hits).toEqual([{ ...hit("index", "c", "a fact", 0.5), provenance: "mem-1" }]);
	});
});
