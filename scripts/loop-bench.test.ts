/**
 * The loop SLO bench proves its verdicts from fixtures alone: no wall-clock
 * assertion, no flaky machine timing. Every timed path runs under an
 * injected clock (a toggle that makes each sample exactly `stepMs`), and
 * the threshold verdicts are additionally pinned on hand-built rows.
 *
 * What each test proves, and the bug it would catch:
 * - a gated row under its ceiling exits 0, so a healthy loop stays silent;
 * - a gated row at/over its ceiling exits 1 and names its op, so a
 *   regression says which SLO drifted (frontier at 10k, transition-ingest
 *   at any size);
 * - the frontier ceiling is pinned to n=10,000: a hot 100-node row is
 *   reported, never gated, so small fixtures cannot fail the gate;
 * - `aggregate-clock` is reported but never gated: the doc names only two
 *   SLOs, and an ungated op must not start failing the bench;
 * - the fixture builders are deterministic and the bench measures the
 *   real `frontier` on them (hand-computed buckets), so the rows describe
 *   the production function, not a stand-in;
 * - an unknown flag exits 2 rather than silently running the full bench.
 */
import { describe, expect, test } from "bun:test";
import { frontier } from "../packages/graph/src/frontier.ts";
import { aggregateClock } from "../packages/mcp-server/src/loop-clock.ts";
import {
	type BenchClock,
	type BenchRow,
	buildClockEvents,
	buildFixtureGraph,
	buildGraphTransitions,
	BenchError,
	findBreaches,
	formatReport,
	FIXTURE_NOW_MS,
	ingestChunkSize,
	main,
	nodeId,
	parseArgs,
	runIngestPass,
	fixtureDelta,
	THRESHOLDS,
	summarize,
} from "./loop-bench.ts";

/** A clock that makes every timed sample exactly `stepMs`, whatever ran between the two reads. */
function fakeNow(stepMs: number): BenchClock {
	let toggle = true;
	return () => {
		toggle = !toggle;
		return toggle ? stepMs : 0;
	};
}

/** Run `main` capturing console output, the way the coverage check tests do. */
async function runBench(argv: readonly string[], now: BenchClock) {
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

function row(overrides: Partial<BenchRow> = {}): BenchRow {
	return { op: "frontier", topo: "chain", n: 10_000, p50Ms: 1, p95Ms: 1, ...overrides };
}

describe("threshold verdicts", () => {
	test("the gate is pinned: frontier < 100 ms at 10k nodes, transition-ingest < 50 ms at any size", () => {
		expect(THRESHOLDS).toContainEqual({ op: "frontier", n: 10_000, maxP95Ms: 100 });
		expect(THRESHOLDS).toContainEqual({ op: "transition-ingest", maxP95Ms: 50 });
	});

	test("gated rows under their ceilings have no breaches", () => {
		expect(findBreaches([row({ p95Ms: 99.99 }), row({ op: "transition-ingest", p95Ms: 49.99 })])).toEqual([]);
	});

	test("a gated row at its ceiling breaches and names its op", () => {
		expect(findBreaches([row({ p95Ms: 100 })])).toEqual([{ op: "frontier", topo: "chain", n: 10_000, p95Ms: 100, maxP95Ms: 100 }]);
		expect(findBreaches([row({ op: "transition-ingest", p95Ms: 50 })]).map((b) => b.op)).toEqual(["transition-ingest"]);
		const report = formatReport([row({ p95Ms: 120 })], findBreaches([row({ p95Ms: 120 })]));
		expect(report).toContain("frontier");
		expect(report).toContain("120.00");
	});

	test("the frontier ceiling applies at 10k only: a hot 100-node row is reported, never gated", () => {
		expect(findBreaches([row({ n: 100, p95Ms: 500 })])).toEqual([]);
	});

	test("aggregate-clock is reported, never gated", () => {
		expect(findBreaches([row({ op: "aggregate-clock", p95Ms: 5_000 })])).toEqual([]);
	});

	test("summarize is nearest-rank: p50 and p95 of 1..100 are 50 and 95", () => {
		const samples = Array.from({ length: 100 }, (_, i) => i + 1);
		expect(summarize(samples)).toEqual({ p50Ms: 50, p95Ms: 95 });
	});
});

describe("main exits under injected timing", () => {
	test("under the ceiling (1 ms samples) exits 0 and prints { op, n, p50Ms, p95Ms } rows", async () => {
		const { code, lines } = await runBench(["--size", "100", "--topo", "chain", "--json"], fakeNow(1));
		expect(code).toBe(0);
		const payload = JSON.parse(lines.join("\n")) as { rows: Array<Record<string, unknown>>; breaches: unknown[]; ok: boolean };
		expect(payload.ok).toBe(true);
		expect(payload.breaches).toEqual([]);
		expect(payload.rows).toHaveLength(3);
		for (const benchRow of payload.rows) {
			expect(benchRow).toMatchObject({ n: 100, p50Ms: 1, p95Ms: 1 });
		}
		expect(payload.rows.map((r) => r["op"])).toEqual(["frontier", "transition-ingest", "aggregate-clock"]);
	});

	test("over the ingest ceiling (60 ms samples) exits 1 and names transition-ingest", async () => {
		const { code, lines } = await runBench(["--size", "100", "--topo", "chain"], fakeNow(60));
		expect(code).toBe(1);
		expect(lines.join("\n")).toContain("transition-ingest");
		expect(lines.join("\n")).not.toContain("aggregate-clock chain n=100: p95 60.00ms over SLO");
	});

	test("an unknown flag exits 2 with a usage line, never a throw", async () => {
		const { code, errors } = await runBench(["--wat"], fakeNow(1));
		expect(code).toBe(2);
		expect(errors.join("\n")).toContain("--size");
	});
});

describe("fixture graphs", () => {
	test("chain and diamond carry 100 and 10,000 nodes with the expected edge counts", () => {
		expect(buildFixtureGraph("chain", 100).nodes).toHaveLength(100);
		expect(buildFixtureGraph("chain", 10_000).nodes).toHaveLength(10_000);
		expect(buildFixtureGraph("chain", 100).edges).toHaveLength(99);
		// Diamond: i-1 for every i>=1 plus i-2 for every i>=2, so 2n-3 edges.
		expect(buildFixtureGraph("diamond", 100).edges).toHaveLength(2 * 100 - 3);
		const big = buildFixtureGraph("diamond", 10_000);
		expect(big.nodes[0]?.id).toBe("n-00000");
		expect(big.nodes[9_999]?.id).toBe(nodeId(9_999));
	});

	test("building the same fixture twice yields the same graph (deterministic, no clock)", () => {
		expect(buildFixtureGraph("diamond", 100)).toEqual(buildFixtureGraph("diamond", 100));
	});

	test("an invalid size is a BenchError, not a silently empty bench", () => {
		expect(() => buildFixtureGraph("chain", 0)).toThrow(BenchError);
	});

	test("the real frontier on a chain fixture matches the hand-computed buckets", () => {
		// Every third node is terminal (0, 3, 6); node i depends on i-1.
		// Ready: every non-terminal node whose predecessor is terminal (1, 4).
		const graph = buildFixtureGraph("chain", 7);
		const result = frontier(graph, FIXTURE_NOW_MS);
		expect(result.terminal).toEqual(["n-00000", "n-00003", "n-00006"]);
		expect(result.ready).toEqual(["n-00001", "n-00004"]);
		expect(result.blocked).toEqual([
			{ node: "n-00002", blockers: [{ node: "n-00001", state: "running", ageMs: expect.any(Number) }] },
			{ node: "n-00005", blockers: [{ node: "n-00004", state: "running", ageMs: expect.any(Number) }] },
		]);
	});

	test("the real frontier on a diamond fixture respects both parents", () => {
		// Node 2 depends on both 1 (running) and 0 (terminal): blocked by 1 only.
		const result = frontier(buildFixtureGraph("diamond", 4), FIXTURE_NOW_MS);
		expect(result.terminal).toEqual(["n-00000", "n-00003"]);
		expect(result.ready).toEqual(["n-00001"]);
		expect(result.blocked.map((b) => b.node)).toEqual(["n-00002"]);
		expect(result.blocked[0]?.blockers.map((b) => b.node)).toEqual(["n-00001"]);
	});

	test("arguments default to both topos and sizes, and narrow by --size/--topo", () => {
		expect(parseArgs([])).toEqual({ json: false, sizes: [100, 10_000], topos: ["chain", "diamond"] });
		expect(parseArgs(["--size", "100", "--topo", "chain", "--json"])).toEqual({ json: true, sizes: [100], topos: ["chain"] });
		expect(() => parseArgs(["--size", "0"])).toThrow(BenchError);
		expect(() => parseArgs(["--topo", "mesh"])).toThrow(BenchError);
	});
});

describe("fixture transition stream", () => {
	test("graph transitions cover every fixture node once, in seq order", () => {
		const transitions = buildGraphTransitions(5);
		expect(transitions.map((t) => t.seq)).toEqual([1, 2, 3, 4, 5]);
		expect(transitions.map((t) => t.node_id)).toEqual([nodeId(0), nodeId(1), nodeId(2), nodeId(3), nodeId(4)]);
		expect(transitions[3]?.to_state).toBe("done");
	});

	test("clock events are the same stream with a 1 s ingest lag", () => {
		const events = buildClockEvents(4);
		expect(events).toHaveLength(4);
		for (const event of events) {
			expect(Date.parse(event.recorded_ts) - Date.parse(event.ts)).toBe(1_000);
		}
		const aggregate = aggregateClock(events);
		expect(aggregate.ingestLag.count).toBe(4);
		expect(aggregate.ingestLag.p50Ms).toBe(1_000);
	});

	test("one incremental pass samples once per chunk and projects without growing the node set", () => {
		const graph = buildFixtureGraph("chain", 12);
		const samples = runIngestPass(fixtureDelta(graph), buildGraphTransitions(12), fakeNow(7));
		// Chunk size is 10 at n=12, so 12 transitions land in 2 steps; every sample is the injected 7 ms.
		expect(ingestChunkSize(12)).toBe(10);
		expect(samples).toEqual([7, 7]);
	});
});
