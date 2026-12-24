import { describe, expect, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { Substrate } from "./service.ts";
import {
	evaluateGoldenRecall,
	GOLDEN_RECALL_FIXTURES,
	type GoldenPlane,
	type GoldenPlanePort,
} from "./golden-recall-eval.ts";

// Local fixtures for these unit tests only — not the shipped default set, which
// stays empty until ids are verified against a live plane (see golden-recall-eval.ts).
const FIXTURES = [
	{ query: "deploy freeze policy", expected: { anda: ["anda-deploy-freeze"], index: ["idx-deploy-freeze"], hindsight: ["hind-deploy-freeze"], lightrag: ["lr-deploy-freeze"], greptime: ["grep-deploy-freeze"] } },
	{ query: "memory recall budget", expected: { anda: ["anda-recall-budget"], index: ["idx-recall-budget"], hindsight: ["hind-recall-budget"], lightrag: ["lr-recall-budget"] } },
	{ query: "provenance anchor proof", expected: { index: ["idx-anchor-proof"], hindsight: ["hind-anchor-proof"], greptime: ["grep-anchor-proof"] } },
] as const;

function portServing(serves: (plane: GoldenPlane, query: string) => readonly string[]): GoldenPlanePort {
	return { topIds: async (plane, query) => serves(plane, query) };
}

describe("XFD-79 golden recall eval (report-only)", () => {
	test("the shipped default fixture set is empty until ids are verified against a live plane", async () => {
		expect(GOLDEN_RECALL_FIXTURES).toEqual([]);
		const report = await evaluateGoldenRecall(portServing(() => []), { index: 3 });
		expect(report.regressions).toBe(0);
		expect(report.perPlane.every((tally) => tally.hits === 0 && tally.expected === 0)).toBe(true);
	});

	test("per-plane hit counts report over the fixed fixtures", async () => {
		// The port serves literal ids written out here, independently of FIXTURES.
		const served: Record<string, Partial<Record<GoldenPlane, readonly string[]>>> = {
			"deploy freeze policy": { anda: ["anda-deploy-freeze"], index: ["idx-deploy-freeze"], hindsight: ["hind-deploy-freeze"], lightrag: ["lr-deploy-freeze"], greptime: ["grep-deploy-freeze"] },
			"memory recall budget": { anda: ["anda-recall-budget"], index: ["idx-recall-budget"], hindsight: ["hind-recall-budget"], lightrag: ["lr-recall-budget"] },
			"provenance anchor proof": { index: ["idx-anchor-proof"], hindsight: ["hind-anchor-proof"], greptime: ["grep-anchor-proof"] },
		};
		const port = portServing((plane, query) => served[query]?.[plane] ?? []);
		const report = await evaluateGoldenRecall(port, {}, FIXTURES);
		expect(report.regressions).toBe(0);
		expect(report.findings).toEqual([]);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 3, expected: 3, queries: 3 });
		expect(report.perPlane.find((tally) => tally.plane === "greptime")).toMatchObject({ hits: 2, expected: 2, queries: 2 });
	});

	test("a drop below baseline is a labeled regression finding, not a silent pass", async () => {
		const report = await evaluateGoldenRecall(portServing(() => []), { index: 3, hindsight: 2 }, FIXTURES);
		expect(report.regressions).toBeGreaterThan(0);
		const indexFinding = report.findings.find((finding) => finding.plane === "index");
		expect(indexFinding?.kind).toBe("regression");
		expect(indexFinding).toMatchObject({ baselineHits: 3, actualHits: 0 });
	});

	test("a down live twin leg skips clean: no finding, listed as skipped", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag") throw new Error("twin leg down");
				return FIXTURES.find((entry) => entry.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 }, FIXTURES);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
	});

	test("a plane failing mid-run preserves hits already observed and counts only queried fixtures", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag" && query !== "deploy freeze policy") throw new Error("twin leg down mid-run");
				return FIXTURES.find((entry) => entry.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, {}, FIXTURES);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 1, expected: 1, queries: 1 });
	});

	test("a hung plane call times out and skips clean instead of blocking the eval", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") return new Promise<readonly string[]>(() => {});
				return [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 }, FIXTURES, 5, 10);
		expect(report.skippedPlanes).toContain("lightrag");
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
	});

	test("a zero per-call deadline is already expired: a hung plane skips clean instead of hanging", async () => {
		let calls = 0;
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") { calls += 1; return new Promise<readonly string[]>(() => {}); }
				return [];
			},
		};
		const fixtures = [{ query: "deploy freeze policy", expected: { lightrag: ["lr-deploy-freeze"] } }];
		const report = await evaluateGoldenRecall(port, {}, fixtures, 5, 0);
		expect(calls).toBe(0);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings).toEqual([]);
	});

	test("a plane rejecting after its deadline skips clean and its late rejection is swallowed", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") {
					await new Promise<void>((resolve) => setTimeout(resolve, 20));
					throw new Error("late twin-leg failure");
				}
				return [];
			},
		};
		const fixtures = [{ query: "deploy freeze policy", expected: { lightrag: ["lr-deploy-freeze"] } }];
		const report = await evaluateGoldenRecall(port, {}, fixtures, 5, 5);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings).toEqual([]);
	});

	test("a baselined plane never queried is not probed with a fixture query that does not expect it", async () => {
		const fixtures = [{ query: "deploy freeze policy", expected: { index: ["idx-deploy-freeze"] } }];
		let probeCalls = 0;
		const down: GoldenPlanePort = { topIds: async (plane) => { if (plane === "lightrag") { probeCalls += 1; throw new Error("twin leg down"); } return []; } };
		const downReport = await evaluateGoldenRecall(down, { lightrag: 2 }, fixtures);
		expect(probeCalls).toBe(0);
		expect(downReport.skippedPlanes).toEqual([]);
		expect(downReport.findings).toEqual([]);
		expect(downReport.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
	});

	test("F-8: with no fixtures there is no probe query, so the port is never called with an empty query", async () => {
		let calls = 0;
		const port: GoldenPlanePort = { topIds: async () => { calls += 1; throw new Error("must not be probed"); } };
		const report = await evaluateGoldenRecall(port, { lightrag: 2 }, []);
		expect(calls).toBe(0);
		expect(report.skippedPlanes).toEqual([]);
	});

	test("a baselined plane that was never queried manufactures no regression finding", async () => {
		// FIXTURES never expect `greptime` in most queries but do in two; use a
		// fixture set naming only `index` so every other baselined plane has
		// queries/expected 0 and must not regress on hits 0.
		const fixtures = [{ query: "deploy freeze policy", expected: { index: ["idx-deploy-freeze"] } }];
		const report = await evaluateGoldenRecall(portServing(() => []), { index: 1, greptime: 2, anda: 1 }, fixtures);
		expect(report.findings.map((finding) => finding.plane)).toEqual(["index"]);
		expect(report.perPlane.find((tally) => tally.plane === "greptime")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
	});

	test("no baseline entry for a plane manufactures no regression finding", async () => {
		const report = await evaluateGoldenRecall(portServing(() => []), { index: 3 }, FIXTURES);
		expect(report.findings.map((finding) => finding.plane)).toEqual(["index"]);
	});

	test("F-11: a non-positive topK is a no-op skip, never a manufactured regression", async () => {
		let calls = 0;
		const port: GoldenPlanePort = { topIds: async () => { calls += 1; return ["idx-deploy-freeze"]; } };
		const report = await evaluateGoldenRecall(port, { index: 3 }, FIXTURES, -1);
		expect(calls).toBe(0);
		expect(report.findings).toEqual([]);
		expect(report.regressions).toBe(0);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
		expect(report.skippedPlanes).toContain("index");
	});

	test("F-6: a positive fractional topK clamps to at least 1 instead of skipping every plane", async () => {
		const port = portServing((plane, query) => FIXTURES.find((e) => e.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? []);
		const report = await evaluateGoldenRecall(port, {}, FIXTURES, 0.9);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((t) => t.plane === "index")?.queries).toBeGreaterThan(0);
	});

	test("F-3: a >24.8-day finite timeout does not spuriously skip a fast plane", async () => {
		const port = portServing((plane, query) => FIXTURES.find((e) => e.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? []);
		const report = await evaluateGoldenRecall(port, {}, FIXTURES, 5, 30 * 86_400_000);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((t) => t.plane === "index")?.hits).toBe(3);
	});

	test("F-3: a finite timeout above 2^31-1 is chunked, not unbounded: a hung plane skips clean as chunks elapse", async () => {
		const realSetTimeout = globalThis.setTimeout;
		const realClearTimeout = globalThis.clearTimeout;
		const scheduled: { callback: () => void; delay: number }[] = [];
		globalThis.setTimeout = ((callback: () => void, delay?: number) => {
			const entry = { callback, delay: delay ?? 0 };
			scheduled.push(entry);
			return entry as never;
		}) as unknown as typeof setTimeout;
		globalThis.clearTimeout = (() => {}) as typeof clearTimeout;
		try {
			const port: GoldenPlanePort = {
				topIds: async (plane) => (plane === "lightrag" ? new Promise<readonly string[]>(() => {}) : []),
			};
			const fixtures = [{ query: "deploy freeze policy", expected: { lightrag: ["lr-deploy-freeze"] } }];
			const pending = evaluateGoldenRecall(port, {}, fixtures, 5, 30 * 86_400_000);
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(scheduled).toHaveLength(1);
			expect(scheduled[0]?.delay).toBe(2_147_483_647);
			scheduled[0]?.callback();
			expect(scheduled).toHaveLength(2);
			expect(scheduled[1]?.delay).toBe(30 * 86_400_000 - 2_147_483_647);
			scheduled[1]?.callback();
			const report = await pending;
			expect(report.skippedPlanes).toEqual(["lightrag"]);
			expect(report.findings).toEqual([]);
		} finally {
			globalThis.setTimeout = realSetTimeout;
			globalThis.clearTimeout = realClearTimeout;
		}
	});

	test("F-2: a non-array plane answer skips that plane clean instead of rejecting the eval", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag") return null as never;
				return FIXTURES.find((entry) => entry.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 }, FIXTURES);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
		expect(report.perPlane.find((tally) => tally.plane === "index")?.hits).toBe(3);
	});

	test("F-3: an unbounded topK judges every returned id instead of skipping every plane", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				const expected = FIXTURES.find((entry) => entry.query === query)?.expected[plane as keyof (typeof FIXTURES)[number]["expected"]] ?? [];
				return [...Array.from({ length: 6 }, (_, index) => `noise-${index}`), ...expected];
			},
		};
		const report = await evaluateGoldenRecall(port, {}, FIXTURES, Number.POSITIVE_INFINITY);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 3, expected: 3, queries: 3 });
	});

	test("only the top K ids count as hits", async () => {
		const port = portServing(() => ["noise-1", "noise-2", "noise-3", "noise-4", "noise-5", "idx-deploy-freeze"]);
		const report = await evaluateGoldenRecall(port, {}, FIXTURES, 5);
		expect(report.perPlane.find((tally) => tally.plane === "index")?.hits).toBe(0);
	});
});

describe("the eval over the substrate's plane ports (XFD-79)", () => {
	test("asks the Nexus through the canary port, reports a drop below baseline, and skips the planes with no port", async () => {
		const anda = new AndaFake();
		const seededId = anda.seed("sub-cursor", "Deploys happen on Fridays.");
		const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow" }), { index: null, greptime: null, andaFetch: anda.fetch });
		const report = await substrate.goldenRecallEval([{ query: "deploys happen", expected: { anda: ["no-such-concept"], index: ["i-1"], greptime: ["g-1"] } }], { anda: 1 }, "cursor");
		expect(anda.requests.some((request) => request.path === "/kip")).toBe(true);
		expect(report.perPlane.find((tally) => tally.plane === "anda")).toMatchObject({ queries: 1, expected: 1, hits: 0 });
		expect(report.findings.map((finding) => finding.plane)).toEqual(["anda"]);
		expect(report.skippedPlanes).toEqual(["index", "greptime"]);
		// F-5: a real hit through the same port — the seeded evidence id is the hit's concept
		// (`toRecallHit`: concept is the element name, else its id), so expecting it must score a hit.
		// A port that always answered [] would fail here while still passing the drop case above.
		const hitReport = await substrate.goldenRecallEval([{ query: "deploys happen", expected: { anda: [seededId] } }], { anda: 1 }, "cursor");
		expect(anda.requests.some((request) => request.method === "POST" && request.path === "/kip")).toBe(true);
		expect(hitReport.perPlane.find((tally) => tally.plane === "anda")).toMatchObject({ queries: 1, expected: 1, hits: 1 });
		expect(hitReport.findings).toEqual([]);
		expect(hitReport.skippedPlanes).toEqual(["index", "greptime"]);
	});
});
