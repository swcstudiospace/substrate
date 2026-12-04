/**
 * The load harness proves its report from fixtures alone: no wall-clock
 * assertion, no flaky machine timing. Every timed path runs under an
 * injected clock (a toggle that makes each sample exactly `stepMs`), and
 * the graph builders are pinned on determinism (same seed, same graph).
 *
 * What each test proves, and the bug it would catch:
 * - a small fixture completes and returns `{ graphSize, edges, churn,
 *   perQuery }`, so the nightly JSON shape never drifts silently;
 * - `perQuery` carries p50/p95 for all four queries (`projection`,
 *   `frontier`, `blocked-by`, `health`), so a dropped query fails loudly
 *   rather than reporting an aggregate pass;
 * - identical seeds produce identical reports (and identical graphs), so
 *   the characterisation is reproducible for a given seed;
 * - a query p95 over the sanity cap exits 1 and names the failing query
 *   and percentile, so a hang says which query regressed;
 * - an unknown flag exits 2 rather than silently running the harness.
 */
import { describe, expect, test } from "bun:test";
import {
	type HarnessClock,
	buildLoadGraph,
	findCapBreach,
	main,
	QUERY_NAMES,
	runHarness,
	summarize,
} from "./loop-load-harness.ts";

/** A clock that makes every timed sample exactly `stepMs`, whatever ran between the two reads. */
function fakeNow(stepMs: number): HarnessClock {
	let toggle = true;
	return () => {
		toggle = !toggle;
		return toggle ? stepMs : 0;
	};
}

/** Run `main` capturing console output, the way the bench tests do. */
async function runMain(argv: readonly string[], now: HarnessClock) {
	const lines: string[] = [];
	const errors: string[] = [];
	const origLog = console.log;
	const origError = console.error;
	console.log = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	console.error = (...args: unknown[]) => {
		errors.push(args.map(String).join(" "));
	};
	try {
		const code = await main(argv, { now });
		return { code, lines, errors };
	} finally {
		console.log = origLog;
		console.error = origError;
	}
}

describe("report shape over a small fixture graph", () => {
	test("harness over a small fixture completes and returns the report shape", () => {
		const report = runHarness({ size: 101, seed: 42, reps: 5, now: fakeNow(1) });
		expect(report.graphSize).toBe(101);
		expect(report.edges).toBeGreaterThanOrEqual(100);
		expect(Number.isInteger(report.churn)).toBe(true);
		expect(report.churn).toBeGreaterThanOrEqual(0);
		expect(Object.keys(report).sort()).toEqual(["churn", "edges", "graphSize", "perQuery"]);
	});

	test("report includes per-query p50/p95 for all four queries", () => {
		const report = runHarness({ size: 64, seed: 7, reps: 5, now: fakeNow(1) });
		expect(Object.keys(report.perQuery).sort()).toEqual([...QUERY_NAMES].sort());
		for (const name of QUERY_NAMES) {
			expect(report.perQuery[name]).toEqual({ p50: 1, p95: 1 });
		}
	});
});

describe("determinism", () => {
	test("identical seed produces identical report", () => {
		const first = runHarness({ size: 200, seed: 123, reps: 5, now: fakeNow(2) });
		const second = runHarness({ size: 200, seed: 123, reps: 5, now: fakeNow(2) });
		expect(second).toEqual(first);
	});

	test("identical seed rebuilds the identical graph", () => {
		const first = buildLoadGraph(200, 123);
		const second = buildLoadGraph(200, 123);
		expect(second.frontierGraph.nodes.map((node) => node.id)).toEqual(first.frontierGraph.nodes.map((node) => node.id));
		expect(second.frontierGraph.edges).toEqual(first.frontierGraph.edges);
		expect(second.events).toEqual(first.events);
		expect(second.churn).toBe(first.churn);
	});

	test("every node but the root has a depends edge, so the fixture never floats", () => {
		const graph = buildLoadGraph(37, 99);
		const depended = new Set(graph.frontierGraph.edges.filter((edge) => edge.kind === "depends").map((edge) => edge.from));
		for (const node of graph.frontierGraph.nodes) {
			if (node.id !== "n-00000") expect(depended.has(node.id)).toBe(true);
		}
	});

	test("summarize is nearest-rank: p50 and p95 of 1..100 are 50 and 95", () => {
		const samples = Array.from({ length: 100 }, (_, i) => i + 1);
		expect(summarize(samples)).toEqual({ p50: 50, p95: 95 });
	});
});

describe("main exits under injected timing", () => {
	test("under the cap exits 0 and prints one JSON report on stdout", async () => {
		const { code, lines, errors } = await runMain(["--size", "40", "--seed", "5", "--reps", "3"], fakeNow(1));
		expect(code).toBe(0);
		expect(errors).toEqual([]);
		expect(lines).toHaveLength(1);
		const report = JSON.parse(lines[0] as string);
		expect(report.graphSize).toBe(40);
		expect(Object.keys(report.perQuery).sort()).toEqual([...QUERY_NAMES].sort());
	});

	test("over the cap exits 1 and names the failing query and percentile", async () => {
		const { code, lines, errors } = await runMain(["--size", "40", "--reps", "3"], fakeNow(6_000));
		expect(code).toBe(1);
		// The raw report stays on stdout; the failure naming goes to stderr.
		expect(lines).toHaveLength(1);
		expect(JSON.parse(lines[0] as string).perQuery["projection"].p95).toBe(6_000);
		expect(errors).toHaveLength(1);
		expect(errors[0]).toContain("projection");
		expect(errors[0]).toContain("p95");
	});

	test("findCapBreach names the breached query and percentile, never an aggregate pass", () => {
		const report = runHarness({ size: 40, seed: 3, reps: 3, now: fakeNow(6_000) });
		const breach = findCapBreach(report);
		expect(breach?.query).toBe("projection");
		expect(breach?.percentile).toBe("p95");
		expect(breach?.valueMs).toBe(6_000);
	});

	test("unknown flag exits 2", async () => {
		const { code, errors } = await runMain(["--bogus"], fakeNow(1));
		expect(code).toBe(2);
		expect(errors[0]).toContain("--bogus");
	});
});
