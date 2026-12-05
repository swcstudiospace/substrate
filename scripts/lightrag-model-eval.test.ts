/**
 * LightRAG model vote harness tests (D2): dry-run only, no network.
 * The fake provider evokes both production paths; the harness must stop after
 * 3 fixtures each (6 calls total) with no runaway recursion, and the rate
 * limiter must space calls.
 */
import { describe, expect, test } from "bun:test";
import {
	FakeProvider, FIXTURE_FILES, MAX_CALLS, MODELS, buildAliasMap, loadGold,
	parseArgs, runHarness, scoreExtraction, DEFAULTS,
} from "./lightrag-model-eval.ts";


/** Run the harness in-process with a controllable clock, returning report + provider. */
async function run(delayMs = 0, ceiling: number | null = null) {
	const gold = loadGold();
	const provider = new FakeProvider(gold);
	let clock = 1000;
	const sleeps: number[] = [];
	const report = await runHarness(
		{ ...DEFAULTS, delayMs, dailyCeiling: ceiling },
		{ provider, sleep: async (ms) => { sleeps.push(ms); clock += ms; }, now: () => clock },
	);
	return { report, provider, sleeps };
}

describe("fake provider", () => {
	test("evokes both production paths (ember 1.0 and spark 1.3 contributor)", async () => {
		const { report, provider } = await run();
		const ids = new Set(provider.calls.map((c) => c.model));
		expect(ids.has("muse-ember-1.0")).toBe(true);
		expect(ids.has("muse-spark-1.3")).toBe(true);
		expect(MODELS.map((m) => m.id)).toEqual(["muse-ember-1.0", "muse-spark-1.3"]);
		expect(report.models.map((m: { model: string }) => m.model)).toEqual(["muse-ember-1.0", "muse-spark-1.3"]);
	});

	test("every call carries the same shared extraction prompt", async () => {
		const { provider } = await run();
		for (const c of provider.calls) expect(c.prompt).toContain("You extract entities and relations");
		for (const c of provider.calls) expect(c.ok).toBe(true);
	});

	test("harness stops after 3 fixtures each — no runaway recursion", async () => {
		const { report, provider } = await run();
		expect(FIXTURE_FILES).toHaveLength(3);
		expect(MAX_CALLS).toBe(6);
		expect(provider.calls).toHaveLength(6);
		for (const m of MODELS) {
			const mine = provider.calls.filter((c) => c.model === m.id);
			expect(mine).toHaveLength(3);
			expect(new Set(mine.map((c) => c.fixture))).toEqual(new Set(FIXTURE_FILES));
		}
		expect(report.totalCalls).toBe(6);
		expect(report.models.every((m: { fixturesRun: number }) => m.fixturesRun === 3)).toBe(true);
	});

	test("total extraction ceiling caps calls (subscription safeguard)", async () => {
		const { report, provider } = await run(0, 4);
		expect(provider.calls).toHaveLength(4);
		expect(report.totalCalls).toBe(4);
		expect(report.warnings.some((w: string) => w.includes("LOW"))).toBe(true);
	});
});

describe("scoring", () => {
	test("verbatim gold extraction scores F1 1.0 on entity and relation", () => {
		const gold = loadGold();
		const aliases = buildAliasMap(gold);
		for (const f of FIXTURE_FILES) {
			const g = gold.fixtures[f];
			if (g === undefined) throw new Error(`gold fixture missing: ${f}`);
			const s = scoreExtraction(g, g, aliases);
			expect(s.entity.f1).toBe(1);
			expect(s.relation.f1).toBe(1);
		}
	});

	test("a dropped relation drops recall below 1 while entities stay perfect", () => {
		const gold = loadGold();
		const aliases = buildAliasMap(gold);
		const g = gold.fixtures[FIXTURE_FILES[0]];
		if (g === undefined) throw new Error("gold fixture missing");
		const s = scoreExtraction(g, { entities: g.entities, relations: g.relations.slice(0, -1) }, aliases);
		expect(s.entity.r).toBe(1);
		expect(s.relation.r).toBeLessThan(1);
	});

	test("aliases resolve variants to canonical names", () => {
		const gold = loadGold();
		const aliases = buildAliasMap(gold);
		const g = gold.fixtures[FIXTURE_FILES[0]];
		if (g === undefined) throw new Error("gold fixture missing");
		const s = scoreExtraction(g, { entities: [{ name: "LightRAG v1.5.7", kind: "component" }], relations: [] }, aliases);
		expect(s.entity.hit).toBe(1);
	});
});

describe("rate limiter and report", () => {
	test("delays between calls and reports calls per minute", async () => {
		const { report, sleeps } = await run(5000);
		// 6 calls, first is immediate, the other 5 wait the full delay (fake clock never advances otherwise).
		expect(sleeps).toHaveLength(5);
		expect(sleeps.every((s) => s === 5000)).toBe(true);
		expect(report.callsPerMinute).toBe(12);
	});

	test("JSON report carries both models' scores and the ADR-0012 recall baseline", async () => {
		const { report } = await run();
		expect(report.mode).toBe("dry");
		expect(report.recall.queries).toBe(93);
		expect(report.recall.recall5).toBe(1);
		expect(report.passF1Min).toBe(0.8);
		for (const m of report.models) {
			expect(typeof m.entity.f1).toBe("number");
			expect(typeof m.relation.f1).toBe("number");
			expect(m.latency.calls).toBe(3);
		}
		// ember returns gold verbatim, so it must outscore spark on relations.
		const ember = report.models.find((m: { model: string }) => m.model === "muse-ember-1.0");
		const spark = report.models.find((m: { model: string }) => m.model === "muse-spark-1.3");
		if (ember === undefined || spark === undefined) throw new Error("model scores missing");
		expect(ember.entity.f1).toBe(1);
		expect(spark.relation.f1).toBeLessThan(ember.relation.f1);
	});
});

describe("argument safeguard", () => {
	test("--live without --execute is refused", () => {
		expect(parseArgs(["--live"])).toMatch("--execute");
		expect(typeof parseArgs(["--live", "--execute"])).toBe("object");
	});

	test("bad ceiling and unknown flags are refused", () => {
		expect(parseArgs(["--daily-ceiling", "0"])).toMatch("positive integer");
		expect(parseArgs(["--bogus"])).toMatch("unknown argument");
	});
});
