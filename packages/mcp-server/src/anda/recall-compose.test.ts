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
			{
				source: "anda",
				concept: "zeta",
				text: "Alpha  Fact",
				score: 0.9,
				provenance: "anda,index",
				// XFD-77: the merged hit now also carries every contributing plane's provenance on the content-hash join key.
				sources: [
					{ plane: "anda", id: null, hash: expect.any(String) },
					{ plane: "index", id: null, hash: expect.any(String) },
				],
			},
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

	test("nexus not-configured with no hits is empty but keeps nexus_unavailable (F-3 contract)", async () => {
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

	test("XFD-72: a plane past its deadline is timed-out, never ok, and the rest still answer", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			hindsight: async () => {
				// Real timer on purpose: this test exercises the plane-deadline race against the platform clock.
				const { promise, resolve } = Promise.withResolvers<void>();
				setTimeout(resolve, 60);
				await promise;
				return [hit("hindsight", "late", "late text", 0.9)];
			},
		});

		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: 5 } },
			deps,
		);

		expect(result.planeResults).toEqual([
			{ name: "anda", status: "ok" },
			{ name: "index", status: "ok" },
			{ name: "hindsight", status: "timed-out" },
			{ name: "lightrag", status: "ok" },
		]);
		expect(result.degradedReasons).toContain("source_timed_out:hindsight");
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
	});

	test("XFD-72/77: the same memory in three planes merges to one cited result with all plane+id provenances", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => ({
				ok: true,
				value: { hits: [{ concept: "freeze", text: "Deploy freeze on Fridays", score: 0.5, actor: null, provenance: null }], briefing: null },
			}),
			index: async () => [{ ...hit("index", "freeze", "deploy freeze on fridays", 0.7), id: "idx-1" }],
			hindsight: async () => [{ ...hit("hindsight", "freeze", "  DEPLOY   FREEZE ON FRIDAYS ", 0.6), id: "hind-1" }],
		});

		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);

		expect(result.hits).toHaveLength(1);
		const merged = result.hits[0];
		expect(merged?.score).toBe(0.7);
		expect(merged?.provenance).toBe("anda,hindsight,index");
		expect(merged?.sources?.map((entry) => [entry.plane, entry.id])).toEqual([
			["anda", null],
			["hindsight", "hind-1"],
			["index", "idx-1"],
		]);
		const hashes = new Set(merged?.sources?.map((entry) => entry.hash));
		expect(hashes.size).toBe(1);
		expect(result.planeResults?.every((entry) => entry.status === "ok")).toBe(true);
	});

	test("XFD-78: a stale plane is down-weighted and flagged stale, never equal-ranked with fresh", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "fresh", "fresh text", 0.8)],
			hindsight: async () => [hit("hindsight", "stale", "stale text", 0.8)],
		});

		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: 2 * 86_400_000 } },
			deps,
		);

		expect(result.hits.map((entry) => entry.source)).toEqual(["index", "hindsight"]);
		const stale = result.hits[1];
		expect(stale?.score).toBeCloseTo(0.4);
		expect(stale?.sources).toEqual([
			expect.objectContaining({ plane: "hindsight", stale: true }),
		]);
		expect(result.hits[0]?.sources).toBeUndefined();
	});

	test("XFD-78/F-2: stale propagates to a merged hit surviving from a fresh plane", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "fresh", "same text", 0.8)],
			hindsight: async () => [hit("hindsight", "stale", "same text", 0.8)],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: 2 * 86_400_000 } },
			deps,
		);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.source).toBe("index");
		// stale describes the survivor only; the stale hindsight contributor carries it in sources[].
		expect(result.hits[0]?.stale).toBeUndefined();
		expect(result.hits[0]?.sources?.find((entry) => entry.plane === "hindsight")?.stale).toBe(true);
	});

	test("F-3: same-plane merge keeps sources when only the second hit carries an id", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "c", "same text", 0.5), { ...hit("index", "c", "same text", 0.6), id: "idx-9" }],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.sources?.map((entry) => entry.id)).toEqual([null, "idx-9"]);
	});

	test("F-1: same-plane duplicates with distinct ids keep both contributing ids", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [
				{ ...hit("index", "c", "same text", 0.5), id: "idx-1" },
				{ ...hit("index", "c", "same text", 0.6), id: "idx-2" },
			],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.sources?.map((entry) => [entry.plane, entry.id])).toEqual([
			["index", "idx-1"],
			["index", "idx-2"],
		]);
	});

	test("F-2: an infinite stale threshold disables stale detection", async () => {
		const { deps } = makeHarness({
			withCache: false,
			hindsight: async () => [{ ...hit("hindsight", "old", "old text", 0.8), lagMs: Number.POSITIVE_INFINITY }],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: 10 * 86_400_000 }, staleLagMs: Number.POSITIVE_INFINITY },
			deps,
		);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.score).toBe(0.8);
		expect(result.hits[0]?.stale).toBeUndefined();
		expect(result.hits[0]?.sources).toBeUndefined();
	});

	test("F-2: infinite or unknown lag is stale, and a NaN per-hit lag falls through to the plane lag", async () => {
		const composeWith = async (hindsightHit: SourceHit, planeLagMs?: number) => {
			const { deps } = makeHarness({ withCache: false, hindsight: async () => [hindsightHit] });
			return composeRecall(
				{
					query: QUERY,
					space: SPACE,
					surface: SURFACE,
					...(planeLagMs !== undefined ? { planeLagMs: { hindsight: planeLagMs } } : {}),
				},
				deps,
			);
		};
		// +Infinity per-hit lag is stale under the default threshold.
		const infinite = await composeWith({ ...hit("hindsight", "c", "infinite lag", 0.8), lagMs: Number.POSITIVE_INFINITY });
		expect(infinite.hits[0]?.score).toBeCloseTo(0.4);
		expect(infinite.hits[0]?.stale).toBe(true);
		// +Infinity plane lag is stale.
		const planeInfinite = await composeWith(hit("hindsight", "c", "plane infinite lag", 0.8), Number.POSITIVE_INFINITY);
		expect(planeInfinite.hits[0]?.stale).toBe(true);
		// NaN per-hit lag does not shadow a fresh plane lag.
		const nanFreshPlane = await composeWith({ ...hit("hindsight", "c", "nan hit fresh plane", 0.8), lagMs: Number.NaN }, 0);
		expect(nanFreshPlane.hits[0]?.score).toBe(0.8);
		expect(nanFreshPlane.hits[0]?.stale).toBeUndefined();
		// NaN per-hit lag falls through to a stale plane lag.
		const nanStalePlane = await composeWith({ ...hit("hindsight", "c", "nan hit stale plane", 0.8), lagMs: Number.NaN }, 2 * 86_400_000);
		expect(nanStalePlane.hits[0]?.stale).toBe(true);
		// Unknown lag with no usable fallback is unknown, not proven stale: fresh, full score, no flag.
		const nanAlone = await composeWith({ ...hit("hindsight", "c", "nan alone", 0.8), lagMs: Number.NaN });
		expect(nanAlone.hits[0]?.score).toBe(0.8);
		expect(nanAlone.hits[0]?.stale).toBeUndefined();
		const nanPlane = await composeWith(hit("hindsight", "c", "nan plane", 0.8), Number.NaN);
		expect(nanPlane.hits[0]?.score).toBe(0.8);
		expect(nanPlane.hits[0]?.stale).toBeUndefined();
	});

	test("a sole fresh hit carrying an id has no sources[] (the pre-XFD shape for single-plane hits)", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [{ ...hit("index", "only", "only text", 0.8), id: "idx-only" }],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.id).toBe("idx-only");
		expect(result.hits[0]?.sources).toBeUndefined();
		expect(result.hits[0]?.stale).toBeUndefined();
	});

	test("an expired-before-start deadline does not invoke the plane call at all", async () => {
		let hindsightCalls = 0;
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			hindsight: async () => {
				hindsightCalls += 1;
				return [hit("hindsight", "quick", "quick text", 0.9)];
			},
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: 0 } },
			deps,
		);
		expect(hindsightCalls).toBe(0);
		expect(result.planeResults).toContainEqual({ name: "hindsight", status: "timed-out" });
	});

	test("F-9: an already-expired anda deadline is timed-out even when the nexus is unconfigured", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => ({ ok: false, reason: "not-configured" }),
			index: async () => [hit("index", "kept", "kept text", 0.3)],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { anda: 0 } },
			{ ...deps, nexus: { ...deps.nexus, configured: false } },
		);
		expect(result.planeResults).toContainEqual({ name: "anda", status: "timed-out" });
		// A timeout is distinguishable from a healthy missing nexus: unavailable + nexus_timed_out.
		expect(result.nexus).toBe("unavailable");
		expect(result.degradedReasons).toEqual(["nexus_unavailable", "nexus_timed_out"]);
	});

	test("F-3: a fresh survivor without an id preserves the stale hit's id", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [{ ...hit("index", "stale", "same text", 0.8), id: "idx-stale", lagMs: 2 * 86_400_000 }, hit("index", "fresh", "same text", 0.8)],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.id).toBe("idx-stale");
		expect(result.hits[0]?.stale).toBeUndefined();
	});

	test("F-4: negative lags (finite and -Infinity, per-hit and plane) are fresh", async () => {
		const { deps } = makeHarness({
			withCache: false,
			hindsight: async () => [
				{ ...hit("hindsight", "neg", "negative lag", 0.8), lagMs: -5 },
				{ ...hit("hindsight", "neginf", "negative infinity lag", 0.8), lagMs: Number.NEGATIVE_INFINITY },
			],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: Number.NEGATIVE_INFINITY } }, deps);
		expect(result.hits.every((entry) => entry.stale === undefined)).toBe(true);
		expect(result.hits.map((entry) => entry.score)).toEqual([0.8, 0.8]);
	});

	test("a not-configured nexus is not a failed anda plane", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => ({ ok: false, reason: "not-configured" }),
			index: async () => [hit("index", "kept", "kept text", 0.3)],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		expect(result.planeResults).toContainEqual({ name: "anda", status: "not-configured" });
		expect(result.state).toBe("degraded");
		expect(result.degradedReasons).toEqual(["nexus_unavailable"]);
		expect(result.nexus).toBe("not-configured");
	});

	test("F-4: fresh survivor keeps its own score, not the stale hit's halved score", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => ({ ok: true, value: { hits: [{ concept: "stale", text: "Same Text", score: 1.9, actor: null, provenance: null }], briefing: null } }),
			index: async () => [hit("index", "fresh", "same text", 0.8)],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { anda: 2 * 86_400_000 } }, deps);
		expect(result.hits).toHaveLength(1);
		expect(result.hits[0]?.source).toBe("index");
		expect(result.hits[0]?.score).toBe(0.8);
		expect(result.hits[0]?.stale).toBeUndefined();
		expect(result.hits[0]?.sources?.find((entry) => entry.plane === "anda")?.stale).toBe(true);
	});

	test("F-1: a per-hit lagMs from the producing plane down-weights and flags stale without planeLagMs", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "fresh", "fresh text", 0.8)],
			hindsight: async () => [{ ...hit("hindsight", "stale", "stale text", 0.8), lagMs: 2 * 86_400_000 }],
		});
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE }, deps);
		const stale = result.hits.find((entry) => entry.source === "hindsight");
		expect(stale?.score).toBeCloseTo(0.4);
		expect(stale?.stale).toBe(true);
	});

	test("F-1: per-hit lagMs takes precedence over planeLagMs in both directions", async () => {
		const freshHit = makeHarness({ withCache: false, hindsight: async () => [{ ...hit("hindsight", "fresh", "fresh text", 0.8), lagMs: 0 }] });
		const fresh = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: 2 * 86_400_000 } }, freshHit.deps);
		expect(fresh.hits.find((entry) => entry.source === "hindsight")?.score).toBe(0.8);
		expect(fresh.hits.find((entry) => entry.source === "hindsight")?.stale).toBeUndefined();
		const staleHit = makeHarness({ withCache: false, hindsight: async () => [{ ...hit("hindsight", "stale", "stale text", 0.8), lagMs: 2 * 86_400_000 }] });
		const stale = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { hindsight: 0 } }, staleHit.deps);
		expect(stale.hits.find((entry) => entry.source === "hindsight")?.score).toBeCloseTo(0.4);
		expect(stale.hits.find((entry) => entry.source === "hindsight")?.stale).toBe(true);
	});

	test("F-3: a >24.8-day finite deadline does not spuriously time out a fast plane", async () => {
		const { deps } = makeHarness({ withCache: false, hindsight: async () => [hit("hindsight", "quick", "quick text", 0.9)] });
		const result = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: 30 * 86_400_000 } }, deps);
		expect(result.planeResults).toContainEqual({ name: "hindsight", status: "ok" });
	});

	test("F-1: a plane answering during a later deadline chunk leaves no timer pending", async () => {
		const realSetTimeout = globalThis.setTimeout;
		const realClearTimeout = globalThis.clearTimeout;
		const totalMs = 30 * 86_400_000;
		// Only the chunked deadline's own delays are captured; every other timer stays real.
		const chunkDelays = [2_147_483_647, totalMs - 2_147_483_647];
		const pending = new Map<object, () => void>();
		globalThis.setTimeout = ((callback: () => void, delay?: number) => {
			if (!chunkDelays.includes(delay ?? 0)) return realSetTimeout(callback, delay);
			const handle = {};
			pending.set(handle, callback);
			return handle;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = ((handle: unknown) => {
			if (!pending.delete(handle as object)) realClearTimeout(handle as ReturnType<typeof setTimeout>);
		}) as unknown as typeof clearTimeout;
		try {
			const plane = Promise.withResolvers<ReturnType<typeof hit>[]>();
			const { deps } = makeHarness({ withCache: false, hindsight: () => plane.promise });
			const composing = composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: totalMs } }, deps);
			while (pending.size === 0) await new Promise<void>((resolve) => setImmediate(resolve));
			const [first] = pending;
			if (first === undefined) throw new Error("no deadline chunk was scheduled");
			const [firstHandle, fireFirstChunk] = first;
			pending.delete(firstHandle);
			fireFirstChunk();
			expect(pending.size).toBe(1);
			plane.resolve([hit("hindsight", "late-chunk", "answered in chunk two", 0.9)]);
			const result = await composing;
			expect(result.planeResults).toContainEqual({ name: "hindsight", status: "ok" });
			expect(pending.size).toBe(0);
		} finally {
			globalThis.setTimeout = realSetTimeout;
			globalThis.clearTimeout = realClearTimeout;
		}
	});

	test("a zero plane deadline is already expired (timed-out), never unbounded", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			hindsight: async () => [hit("hindsight", "quick", "quick text", 0.9)],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: 0 } },
			deps,
		);
		expect(result.planeResults).toContainEqual({ name: "hindsight", status: "timed-out" });
		expect(result.degradedReasons).toContain("source_timed_out:hindsight");
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
	});

	test("a plane rejecting after its deadline settles timed-out and its late rejection is swallowed", async () => {
		const { deps } = makeHarness({
			withCache: false,
			index: async () => [hit("index", "kept", "kept text", 0.3)],
			hindsight: async () => {
				await new Promise<void>((resolve) => setTimeout(resolve, 20));
				throw new Error("late hindsight failure");
			},
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { hindsight: 5 } },
			deps,
		);
		expect(result.planeResults).toContainEqual({ name: "hindsight", status: "timed-out" });
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
	});

	test("nexus timeout reports nexus_unavailable once, with no duplicate source_timed_out:anda", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => new Promise<never>(() => {}),
			index: async () => [hit("index", "kept", "kept text", 0.3)],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeDeadlinesMs: { anda: 5 } },
			deps,
		);
		expect(result.planeResults).toContainEqual({ name: "anda", status: "timed-out" });
		expect(result.degradedReasons).toEqual(["nexus_unavailable", "nexus_timed_out"]);
		expect(result.hits).toEqual([hit("index", "kept", "kept text", 0.3)]);
	});

	test("XFD-78/F-7: a fresh duplicate survives over a stale first hit (anda stale, index fresh)", async () => {
		const { deps } = makeHarness({
			withCache: false,
			nexusRecall: async () => ({
				ok: true,
				value: { hits: [{ concept: "stale-concept", text: "Same Text", score: 0.9, actor: null, provenance: "stale-prov" }], briefing: null },
			}),
			index: async () => [{ ...hit("index", "fresh-concept", "same text", 0.8), id: "idx-fresh" }],
		});
		const result = await composeRecall(
			{ query: QUERY, space: SPACE, surface: SURFACE, planeLagMs: { anda: 2 * 86_400_000 } },
			deps,
		);
		expect(result.hits).toHaveLength(1);
		const merged = result.hits[0];
		expect(merged?.source).toBe("index");
		expect(merged?.concept).toBe("fresh-concept");
		expect(merged?.id).toBe("idx-fresh");
		expect(merged?.score).toBe(0.8);
		// The surviving index hit is fresh; only the anda contributor entry is stale.
		expect(merged?.stale).toBeUndefined();
		expect(merged?.provenance).toBe("anda,index");
		expect(merged?.sources?.map((entry) => entry.plane)).toEqual(["anda", "index"]);
		expect(merged?.sources?.find((entry) => entry.plane === "anda")?.stale).toBe(true);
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
		expect(out.degradedReasons).toEqual(["source_skipped:anda:unavailable", "nexus_unavailable"]);
		expect(out.planeResults).toEqual(expect.arrayContaining([expect.objectContaining({ name: "anda", status: "failed" })]));
		expect(out.hits.map((h) => [h.source, h.provenance])).toEqual([["index", "mem-1"], ["lightrag", null]]);
	});
	test("a lightrag store skipped as unconfigured does not degrade an otherwise complete answer", async () => {
		const { deps, calls } = makeHarness({ withCache: false, index: async () => [hit("index", "c", "a fact", 0.5)] });
		const out = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, skipped: [{ store: "lightrag", reason: "unconfigured" }] }, deps);
		expect(calls.lightrag).toBe(0);
		expect(out.state).toBe("success");
		expect(out.degradedReasons).toEqual(["source_skipped:lightrag:unconfigured"]);
		expect(out.hits).toEqual([hit("index", "c", "a fact", 0.5)]);
	});
	test("both derived stores skipped: the index still answers, and nothing it says is lost", async () => {
		const { deps, calls } = makeHarness({ withCache: false, index: async () => [{ ...hit("index", "c", "a fact", 0.5), provenance: "mem-1" }] });
		const out = await composeRecall({ query: QUERY, space: SPACE, surface: SURFACE, skipped: [{ store: "lightrag", reason: "unavailable" }, { store: "anda", reason: "unknown" }] }, deps);
		expect(calls).toMatchObject({ nexus: 0, lightrag: 0 });
		expect(out.degradedReasons).toEqual(["source_skipped:anda:unknown", "nexus_unavailable", "source_skipped:lightrag:unavailable"]);
		expect(out.hits).toEqual([{ ...hit("index", "c", "a fact", 0.5), provenance: "mem-1" }]);
	});
});
