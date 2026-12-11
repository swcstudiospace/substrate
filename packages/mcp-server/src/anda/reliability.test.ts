import { describe, expect, test } from "bun:test";
import type { NexusPort, NexusResult } from "./port.ts";
import {
	chaosVerdict,
	createProbeCache,
	probeFirst,
	reconcilePairs,
	scoreParity,
	type ChaosInput,
	type ChaosVerdict,
	type ReconcileInput,
} from "./reliability.ts";

const SPACE = "sub-shared";

function makeClock(start = 1_000_000) {
	let nowMs = start;
	return {
		now: () => nowMs,
		advance(ms: number): void {
			nowMs += ms;
		},
	};
}

type ProbeAnswer = NexusResult<{ known: boolean }>;

function makePort(answer: ProbeAnswer | (() => ProbeAnswer)) {
	let calls = 0;
	const topics: string[] = [];
	const port: Pick<NexusPort, "probe"> = {
		probe: async (_space, topic) => {
			calls += 1;
			topics.push(topic);
			return typeof answer === "function" ? answer() : answer;
		},
	};
	return {
		port,
		topics,
		get calls(): number {
			return calls;
		},
	};
}

describe("createProbeCache (F13)", () => {
	test("unknown is null; a cached negative is false, not null", () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		expect(cache.get(SPACE, "alpha")).toBeNull();
		cache.put(SPACE, "alpha", true);
		cache.put(SPACE, "beta", false);
		expect(cache.get(SPACE, "alpha")).toBe(true);
		expect(cache.get(SPACE, "beta")).toBe(false);
		expect(cache.size).toBe(2);
	});

	test("keys normalize like recall (trim, lowercase, collapse) and stay per-space", () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		cache.put(SPACE, "  Alpha   BETA\tgamma ", true);
		expect(cache.get(SPACE, "alpha beta gamma")).toBe(true);
		expect(cache.get("sub-other", "alpha beta gamma")).toBeNull();
	});

	test("entries expire at the ttl boundary and are dropped on read", () => {
		const clock = makeClock();
		const cache = createProbeCache({ ttlMs: 1_000, now: clock.now });
		cache.put(SPACE, "alpha", true);
		clock.advance(999);
		expect(cache.get(SPACE, "alpha")).toBe(true);
		clock.advance(1);
		expect(cache.get(SPACE, "alpha")).toBeNull();
		expect(cache.size).toBe(0);
	});

	test("the default ttl is 60s", () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		cache.put(SPACE, "alpha", false);
		clock.advance(59_999);
		expect(cache.get(SPACE, "alpha")).toBe(false);
		clock.advance(1);
		expect(cache.get(SPACE, "alpha")).toBeNull();
	});

	test("past capacity the oldest-inserted entry is evicted; re-put refreshes insertion order", () => {
		const clock = makeClock();
		const cache = createProbeCache({ maxEntries: 3, now: clock.now });
		cache.put(SPACE, "a", true);
		cache.put(SPACE, "b", true);
		cache.put(SPACE, "c", true);
		cache.put(SPACE, "d", true);
		expect(cache.size).toBe(3);
		expect(cache.get(SPACE, "a")).toBeNull();
		expect(cache.get(SPACE, "b")).toBe(true);
		// Refreshing b makes c the oldest, so the next overflow evicts c, not b.
		cache.put(SPACE, "b", false);
		cache.put(SPACE, "e", true);
		expect(cache.get(SPACE, "c")).toBeNull();
		expect(cache.get(SPACE, "b")).toBe(false);
		expect(cache.get(SPACE, "d")).toBe(true);
		expect(cache.get(SPACE, "e")).toBe(true);
	});

	test("blank spaces and topics are never stored", () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		cache.put(SPACE, "   ", true);
		cache.put("", "alpha", true);
		expect(cache.size).toBe(0);
		expect(cache.get(SPACE, "   ")).toBeNull();
	});
});

describe("probeFirst (F13)", () => {
	test("a cache hit answers without calling the port, negative included", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		cache.put(SPACE, "known topic", true);
		cache.put(SPACE, "unknown topic", false);
		const fake = makePort({ ok: true, value: { known: true } });
		expect(await probeFirst(fake.port, cache, SPACE, " Known   Topic ")).toEqual({ known: true, source: "cache" });
		expect(await probeFirst(fake.port, cache, SPACE, "unknown topic")).toEqual({ known: false, source: "cache" });
		expect(fake.calls).toBe(0);
	});

	test("a miss probes the nexus once, then serves from cache", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		const fake = makePort({ ok: true, value: { known: true } });
		expect(await probeFirst(fake.port, cache, SPACE, "alpha")).toEqual({ known: true, source: "nexus" });
		expect(await probeFirst(fake.port, cache, SPACE, "alpha")).toEqual({ known: true, source: "cache" });
		expect(fake.calls).toBe(1);
	});

	test("a definitive nexus negative is answered and cached as false", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		const fake = makePort({ ok: true, value: { known: false } });
		expect(await probeFirst(fake.port, cache, SPACE, "never seen")).toEqual({ known: false, source: "nexus" });
		expect(await probeFirst(fake.port, cache, SPACE, "never seen")).toEqual({ known: false, source: "cache" });
		expect(fake.calls).toBe(1);
	});

	test("a port failure is unknown with known null — never a claimed negative — and is not cached", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		let answer: ProbeAnswer = { ok: false, reason: "not-configured" };
		const fake = makePort(() => answer);
		expect(await probeFirst(fake.port, cache, SPACE, "alpha")).toEqual({ known: null, source: "unknown" });
		expect(cache.get(SPACE, "alpha")).toBeNull();
		answer = { ok: true, value: { known: true } };
		expect(await probeFirst(fake.port, cache, SPACE, "alpha")).toEqual({ known: true, source: "nexus" });
		expect(fake.calls).toBe(2);
	});

	test("a throwing port settles to unknown and never rejects", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		const port: Pick<NexusPort, "probe"> = {
			probe: async () => {
				throw new Error("transport exploded");
			},
		};
		expect(await probeFirst(port, cache, SPACE, "alpha")).toEqual({ known: null, source: "unknown" });
		expect(cache.size).toBe(0);
	});

	test("an expired entry re-probes the nexus", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ ttlMs: 500, now: clock.now });
		const fake = makePort({ ok: true, value: { known: true } });
		expect((await probeFirst(fake.port, cache, SPACE, "alpha")).source).toBe("nexus");
		clock.advance(500);
		expect((await probeFirst(fake.port, cache, SPACE, "alpha")).source).toBe("nexus");
		expect(fake.calls).toBe(2);
	});

	test("a blank topic is unknown without touching the port", async () => {
		const clock = makeClock();
		const cache = createProbeCache({ now: clock.now });
		const fake = makePort({ ok: true, value: { known: true } });
		expect(await probeFirst(fake.port, cache, SPACE, "   ")).toEqual({ known: null, source: "unknown" });
		expect(fake.calls).toBe(0);
	});
});

const DIGEST_A = "a".repeat(64);
const DIGEST_B = "b".repeat(64);

function reconcileInput(overrides: Partial<ReconcileInput> = {}): ReconcileInput {
	return {
		index: { count: 10, digest: DIGEST_A },
		hindsight: { count: 10, digest: DIGEST_A },
		anda: { count: 10, digest: DIGEST_A },
		warehouseDecisions: 10,
		ledgerLinks: 10,
		cacheGenerations: { memory: 3, anda: 3 },
		...overrides,
	};
}

describe("reconcilePairs (F14, report only)", () => {
	test("aligned stores and generations report in-sync in the fixed pair order", () => {
		const report = reconcilePairs(reconcileInput());
		expect(report.pairs.map((pair) => pair.pair)).toEqual(["index-hindsight", "index-anda", "hindsight-anda", "warehouse-anda"]);
		expect(report.pairs.map((pair) => pair.state)).toEqual(["in-sync", "in-sync", "in-sync", "in-sync"]);
		expect(report.pairs[0]).toEqual({ pair: "index-hindsight", state: "in-sync", leftCount: 10, rightCount: 10 });
		expect(report.cacheGenerations).toEqual({ memory: 3, anda: 3 });
		expect(report.cacheDrifted).toBe(false);
		expect(report.drifted).toBe(false);
	});

	test("a differing count with equal digests is count-drift on that store's pairs only", () => {
		const report = reconcilePairs(reconcileInput({ hindsight: { count: 9, digest: DIGEST_A } }));
		expect(report.pairs.map((pair) => pair.state)).toEqual(["count-drift", "in-sync", "count-drift", "in-sync"]);
		expect(report.pairs[0]?.leftCount).toBe(10);
		expect(report.pairs[0]?.rightCount).toBe(9);
		expect(report.drifted).toBe(true);
	});

	test("a differing digest with equal counts is digest-drift", () => {
		const report = reconcilePairs(reconcileInput({ anda: { count: 10, digest: DIGEST_B } }));
		expect(report.pairs.map((pair) => pair.state)).toEqual(["in-sync", "digest-drift", "digest-drift", "in-sync"]);
		expect(report.drifted).toBe(true);
	});

	test("a differing count and digest is both-drift", () => {
		const report = reconcilePairs(reconcileInput({ anda: { count: 4, digest: DIGEST_B } }));
		expect(report.pairs.map((pair) => pair.state)).toEqual(["in-sync", "both-drift", "both-drift", "in-sync"]);
		expect(report.drifted).toBe(true);
	});

	test("an invalid digest counts as digest drift even when the strings match", () => {
		const upper = "A".repeat(64);
		const report = reconcilePairs(
			reconcileInput({ index: { count: 10, digest: upper }, anda: { count: 10, digest: upper } }),
		);
		// index-anda holds the same string on both sides, but uppercase is not a valid 64-hex digest.
		expect(report.pairs.map((pair) => pair.state)).toEqual(["digest-drift", "digest-drift", "digest-drift", "in-sync"]);
		const truncated = reconcilePairs(reconcileInput({ anda: { count: 10, digest: "abc" } }));
		expect(truncated.pairs.map((pair) => pair.state)).toEqual(["in-sync", "digest-drift", "digest-drift", "in-sync"]);
	});

	test("an invalid count reads as null and drifts the count side", () => {
		const report = reconcilePairs(reconcileInput({ index: { count: -1, digest: DIGEST_A } }));
		expect(report.pairs[0]?.leftCount).toBeNull();
		expect(report.pairs.map((pair) => pair.state)).toEqual(["count-drift", "count-drift", "in-sync", "in-sync"]);
		expect(report.drifted).toBe(true);
	});

	test("differing cache generations drift the report even when every pair is in-sync", () => {
		const report = reconcilePairs(reconcileInput({ cacheGenerations: { memory: 3, anda: 4 } }));
		expect(report.pairs.every((pair) => pair.state === "in-sync")).toBe(true);
		expect(report.cacheGenerations).toEqual({ memory: 3, anda: 4 });
		expect(report.cacheDrifted).toBe(true);
		expect(report.drifted).toBe(true);
	});

	test("the warehouse-anda pair compares warehouse decision rows against ledger links, count only (A3)", () => {
		const aligned = reconcilePairs(reconcileInput());
		expect(aligned.pairs[3]).toEqual({ pair: "warehouse-anda", state: "in-sync", leftCount: 10, rightCount: 10 });
		const drifted = reconcilePairs(reconcileInput({ warehouseDecisions: 7 }));
		expect(drifted.pairs[3]).toEqual({ pair: "warehouse-anda", state: "count-drift", leftCount: 7, rightCount: 10 });
		expect(drifted.pairs.slice(0, 3).every((pair) => pair.state === "in-sync")).toBe(true);
		expect(drifted.drifted).toBe(true);
	});

	test("a missing or invalid warehouse-anda count reads as null and drifts, never throws (A3)", () => {
		const withoutWarehouse = reconcileInput();
		delete withoutWarehouse.warehouseDecisions;
		delete withoutWarehouse.ledgerLinks;
		const missing = reconcilePairs(withoutWarehouse);
		expect(missing.pairs[3]).toEqual({ pair: "warehouse-anda", state: "count-drift", leftCount: null, rightCount: null });
		expect(missing.drifted).toBe(true);
		const invalid = reconcilePairs(reconcileInput({ ledgerLinks: -1 }));
		expect(invalid.pairs[3]?.rightCount).toBeNull();
		expect(invalid.pairs[3]?.state).toBe("count-drift");
	});
});

describe("scoreParity (F20)", () => {
	test("recall@k counts only the first k concepts, per store, with exact fractions", () => {
		const report = scoreParity(
			[
				{ query: "q1", expectedConcepts: ["Alpha", "beta", "gamma", "delta"] },
				{ query: "q2", expectedConcepts: ["epsilon", "zeta"] },
			],
			{
				anda: [
					// gamma sits past k=4, so q1 scores 2 (alpha, beta), not 3.
					{ query: " Q1 ", concepts: ["alpha", "BETA", "noise-1", "noise-2", "gamma"] },
					{ query: "q2", concepts: ["zeta", "epsilon"] },
				],
				hindsight: [{ query: "q1", concepts: ["alpha", "beta", "gamma", "delta"] }],
				lightrag: [
					{ query: "q1", concepts: [] },
					{ query: "q2", concepts: ["EPSILON"] },
				],
			},
		);
		expect(report.stores.map((row) => row.store)).toEqual(["anda", "hindsight", "lightrag"]);
		expect(report.queries).toBe(2);
		expect(report.totalExpected).toBe(6);
		const [anda, hindsight, lightrag] = report.stores;
		expect(anda).toEqual({ store: "anda", hits: 4, total: 6, recallAtK: 4 / 6, missingQueries: 0 });
		expect(hindsight).toEqual({ store: "hindsight", hits: 4, total: 6, recallAtK: 4 / 6, missingQueries: 1 });
		expect(lightrag).toEqual({ store: "lightrag", hits: 1, total: 6, recallAtK: 1 / 6, missingQueries: 0 });
	});

	test("duplicate and blank expected concepts collapse before k and total are set", () => {
		const report = scoreParity(
			[{ query: "q", expectedConcepts: ["alpha", "ALPHA", " alpha ", ""] }],
			{ anda: [{ query: "q", concepts: ["alpha"] }], hindsight: [], lightrag: [] },
		);
		expect(report.totalExpected).toBe(1);
		expect(report.stores[0]?.hits).toBe(1);
		expect(report.stores[0]?.recallAtK).toBe(1);
		expect(report.stores[1]?.missingQueries).toBe(1);
		expect(report.stores[1]?.recallAtK).toBe(0);
	});

	test("an empty golden set scores every store vacuously complete", () => {
		const report = scoreParity([], { anda: [], hindsight: [], lightrag: [] });
		expect(report.queries).toBe(0);
		expect(report.totalExpected).toBe(0);
		for (const row of report.stores) {
			expect(row.hits).toBe(0);
			expect(row.total).toBe(0);
			expect(row.recallAtK).toBe(1);
			expect(row.missingQueries).toBe(0);
		}
	});

	test("results for queries outside the golden set are ignored", () => {
		const report = scoreParity(
			[{ query: "q1", expectedConcepts: ["alpha"] }],
			{
				anda: [
					{ query: "unrelated", concepts: ["alpha"] },
					{ query: "q1", concepts: ["other"] },
				],
				hindsight: [],
				lightrag: [],
			},
		);
		expect(report.stores[0]?.hits).toBe(0);
		expect(report.stores[0]?.missingQueries).toBe(0);
	});
});

describe("chaosVerdict (F20)", () => {
	const cases: [ChaosInput, ChaosVerdict][] = [
		// Nexus up inside the budget is the full path, whatever the source count.
		[{ nexusUp: true, sourcesUp: 3, briefMs: 100 }, "full"],
		[{ nexusUp: true, sourcesUp: 0, briefMs: 100 }, "full"],
		[{ nexusUp: true, sourcesUp: 0, briefMs: 1_500 }, "full"],
		// The degrade proof: nexus down, two or more sources up, brief inside budget.
		[{ nexusUp: false, sourcesUp: 2, briefMs: 100 }, "degraded-two-store"],
		[{ nexusUp: false, sourcesUp: 3, briefMs: 1_500 }, "degraded-two-store"],
		// Nexus down with fewer than two sources cannot brief: failed.
		[{ nexusUp: false, sourcesUp: 1, briefMs: 100 }, "failed"],
		[{ nexusUp: false, sourcesUp: 0, briefMs: 100 }, "failed"],
		// Over budget wins over every other consideration.
		[{ nexusUp: true, sourcesUp: 3, briefMs: 1_501 }, "over-budget"],
		[{ nexusUp: false, sourcesUp: 2, briefMs: 9_999 }, "over-budget"],
		[{ nexusUp: false, sourcesUp: 0, briefMs: 9_999 }, "over-budget"],
		// A custom budget replaces the 1500ms default.
		[{ nexusUp: false, sourcesUp: 2, briefMs: 500, budgetMs: 400 }, "over-budget"],
		[{ nexusUp: false, sourcesUp: 2, briefMs: 2_000, budgetMs: 5_000 }, "degraded-two-store"],
		// No usable brief time means no brief was produced.
		[{ nexusUp: true, sourcesUp: 3, briefMs: Number.NaN }, "failed"],
		[{ nexusUp: false, sourcesUp: 3, briefMs: -5 }, "failed"],
	];

	for (const [input, expected] of cases) {
		test(`${JSON.stringify(input)} -> ${expected}`, () => {
			expect(chaosVerdict(input)).toBe(expected);
		});
	}
});
