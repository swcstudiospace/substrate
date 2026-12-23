import { describe, expect, test } from "bun:test";
import {
	evaluateGoldenRecall,
	GOLDEN_RECALL_FIXTURES,
	type GoldenPlane,
	type GoldenPlanePort,
} from "./golden-recall-eval.ts";

function portServing(serves: (plane: GoldenPlane, query: string) => readonly string[]): GoldenPlanePort {
	return { topIds: async (plane, query) => serves(plane, query) };
}

describe("XFD-79 golden recall eval (report-only)", () => {
	test("per-plane hit counts report over the fixed fixtures", async () => {
		const port = portServing((plane, query) => {
			const fixture = GOLDEN_RECALL_FIXTURES.find((entry) => entry.query === query);
			return fixture?.expected[plane] ?? [];
		});
		const report = await evaluateGoldenRecall(port, {});
		expect(report.regressions).toBe(0);
		expect(report.findings).toEqual([]);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 3, expected: 3, queries: 3 });
		expect(report.perPlane.find((tally) => tally.plane === "greptime")).toMatchObject({ hits: 2, expected: 2, queries: 2 });
	});

	test("a drop below baseline is a labeled regression finding, not a silent pass", async () => {
		const port = portServing(() => []);
		const report = await evaluateGoldenRecall(port, { index: 3, hindsight: 2 });
		expect(report.regressions).toBeGreaterThan(0);
		const indexFinding = report.findings.find((finding) => finding.plane === "index");
		expect(indexFinding?.kind).toBe("regression");
		expect(indexFinding).toMatchObject({ baselineHits: 3, actualHits: 0 });
	});

	test("a down live twin leg skips clean: no finding, listed as skipped", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag") throw new Error("twin leg down");
				const fixture = GOLDEN_RECALL_FIXTURES.find((entry) => entry.query === query);
				return fixture?.expected[plane] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 });
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
		// Only the fixture actually queried (and failed) counts in the denominator.
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 0, expected: 1, queries: 1 });
	});

	test("a plane failing mid-run preserves hits already observed and counts only queried fixtures", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag" && query !== "deploy freeze policy") throw new Error("twin leg down mid-run");
				const fixture = GOLDEN_RECALL_FIXTURES.find((entry) => entry.query === query);
				return fixture?.expected[plane] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, {});
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		// First fixture hit preserved; second queried and failed; none after it counted.
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 1, expected: 2, queries: 2 });
	});

	test("a hung plane call times out and skips clean instead of blocking the eval", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") return new Promise<readonly string[]>(() => {});
				return [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 }, GOLDEN_RECALL_FIXTURES, 5, 10);
		expect(report.skippedPlanes).toContain("lightrag");
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
	});

	test("a zero per-call deadline is already expired: a hung plane skips clean instead of hanging", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") return new Promise<readonly string[]>(() => {});
				return [];
			},
		};
		const fixtures = [{ query: "deploy freeze policy", expected: { lightrag: ["lr-deploy-freeze"] } }];
		const report = await evaluateGoldenRecall(port, {}, fixtures, 5, 0);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings).toEqual([]);
	});

	test("an expired-before-start deadline does not invoke the plane port at all", async () => {
		let calls = 0;
		const port: GoldenPlanePort = {
			topIds: async (plane) => {
				if (plane === "lightrag") calls += 1;
				return [];
			},
		};
		const fixtures = [{ query: "deploy freeze policy", expected: { lightrag: ["lr-deploy-freeze"] } }];
		const report = await evaluateGoldenRecall(port, {}, fixtures, 5, 0);
		expect(calls).toBe(0);
		expect(report.skippedPlanes).toEqual(["lightrag"]);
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

	test("no baseline entry for a plane manufactures no regression finding", async () => {
		const report = await evaluateGoldenRecall(portServing(() => []), { index: 3 });
		expect(report.findings.map((finding) => finding.plane)).toEqual(["index"]);
	});

	test("F-11: a non-positive topK is a no-op skip, never a manufactured regression", async () => {
		let calls = 0;
		const port: GoldenPlanePort = { topIds: async () => { calls += 1; return ["idx-deploy-freeze"]; } };
		const report = await evaluateGoldenRecall(port, { index: 3 }, GOLDEN_RECALL_FIXTURES, -1);
		expect(calls).toBe(0);
		expect(report.findings).toEqual([]);
		expect(report.regressions).toBe(0);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 0, expected: 0, queries: 0 });
		expect(report.skippedPlanes).toContain("index");
	});

	test("F-6: a positive fractional topK clamps to at least 1 instead of skipping every plane", async () => {
		const port = portServing((plane, query) => GOLDEN_RECALL_FIXTURES.find((e) => e.query === query)?.expected[plane] ?? []);
		const report = await evaluateGoldenRecall(port, {}, GOLDEN_RECALL_FIXTURES, 0.9);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((t) => t.plane === "index")?.queries).toBeGreaterThan(0);
	});

	test("F-3: a >24.8-day finite timeout does not spuriously skip a fast plane", async () => {
		const port = portServing((plane, query) => GOLDEN_RECALL_FIXTURES.find((e) => e.query === query)?.expected[plane] ?? []);
		const report = await evaluateGoldenRecall(port, {}, GOLDEN_RECALL_FIXTURES, 5, 30 * 86_400_000);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((t) => t.plane === "index")?.hits).toBe(3);
	});

	test("F-2: a non-array plane answer skips that plane clean instead of rejecting the eval", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				if (plane === "lightrag") return null as never;
				return GOLDEN_RECALL_FIXTURES.find((entry) => entry.query === query)?.expected[plane] ?? [];
			},
		};
		const report = await evaluateGoldenRecall(port, { lightrag: 99 });
		expect(report.skippedPlanes).toEqual(["lightrag"]);
		expect(report.findings.some((finding) => finding.plane === "lightrag")).toBe(false);
		expect(report.perPlane.find((tally) => tally.plane === "lightrag")).toMatchObject({ hits: 0, expected: 1, queries: 1 });
		expect(report.perPlane.find((tally) => tally.plane === "index")?.hits).toBe(3);
	});

	test("F-3: an unbounded topK judges every returned id instead of skipping every plane", async () => {
		const port: GoldenPlanePort = {
			topIds: async (plane, query) => {
				const expected = GOLDEN_RECALL_FIXTURES.find((entry) => entry.query === query)?.expected[plane] ?? [];
				return [...Array.from({ length: 6 }, (_, index) => `noise-${index}`), ...expected];
			},
		};
		const report = await evaluateGoldenRecall(port, {}, GOLDEN_RECALL_FIXTURES, Number.POSITIVE_INFINITY);
		expect(report.skippedPlanes).toEqual([]);
		expect(report.perPlane.find((tally) => tally.plane === "index")).toMatchObject({ hits: 3, expected: 3, queries: 3 });
	});

	test("only the top K ids count as hits", async () => {
		const port = portServing(() => ["noise-1", "noise-2", "noise-3", "noise-4", "noise-5", "idx-deploy-freeze"]);
		const report = await evaluateGoldenRecall(port, {}, GOLDEN_RECALL_FIXTURES, 5);
		expect(report.perPlane.find((tally) => tally.plane === "index")?.hits).toBe(0);
	});
});
