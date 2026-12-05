/**
 * `brief-budget` (T10): per-section timing, declared-order shedding
 * inside the gateway discipline, and health percentiles over injected
 * records.
 *
 * Proved here: a timing fixture attributes each cost to its own
 * section; an artificially slow optional section sheds in the declared
 * order and the brief arrives inside budget and marked; the consumer
 * always receives a brief (never silence) under slow-section load; and
 * p50/p95 are computed over injected records only, never invented.
 */
import { describe, expect, test } from "bun:test";
import {
	composeBudgetedBrief,
	computeSectionPercentiles,
	effectiveBudgetMs,
	GATEWAY_TIMEOUT_MS,
	isWarmMarkerFresh,
	mostExpensiveOptional,
	OPTIONAL_SHED_ORDER,
	receiveBriefWithinGateway,
	shedToBudget,
	timeSections,
	warmMarkerFor,
	type BriefBudgetRecord,
	type BriefSectionName,
} from "./brief-budget.ts";

/** A clock that hands out the given ticks in order, then repeats the last. */
function tickClock(ticks: readonly number[]): () => number {
	let index = 0;
	return () => {
		const value = ticks[Math.min(index, ticks.length - 1)] ?? 0;
		index += 1;
		return value;
	};
}

function textSection(name: BriefSectionName): () => string {
	return () => `## ${name}\nbody of ${name}`;
}

describe("timeSections", () => {
	test("timing fixture attributes costs to the right sections", () => {
		const { timings, failedSections } = timeSections(
			{
				frontier: textSection("frontier"),
				history: textSection("history"),
				steering: textSection("steering"),
				burn: textSection("burn"),
				drift: textSection("drift"),
			},
			tickClock([0, 10, 10, 35, 35, 40, 40, 90, 90, 100]),
		);
		expect(failedSections).toEqual([]);
		expect(timings).toEqual([
			{ name: "frontier", ms: 10 },
			{ name: "history", ms: 25 },
			{ name: "steering", ms: 5 },
			{ name: "burn", ms: 50 },
			{ name: "drift", ms: 10 },
		]);
	});

	test("a throwing section still records its timing and fails open", () => {
		const { sections, timings, failedSections } = timeSections(
			{
				frontier: textSection("frontier"),
				history: () => {
					throw new Error("history store down");
				},
			},
			tickClock([0, 5, 5, 12]),
		);
		expect(failedSections).toEqual(["history"]);
		expect(timings).toEqual([
			{ name: "frontier", ms: 5 },
			{ name: "history", ms: 7 },
		]);
		expect(sections.find((section) => section.name === "history")?.text).toBe("");
	});
});

describe("shedToBudget", () => {
	test("an artificially slow section sheds in the declared order and arrives inside budget, marked", () => {
		const result = composeBudgetedBrief(
			{
				frontier: textSection("frontier"),
				history: textSection("history"),
				steering: textSection("steering"),
				burn: textSection("burn"),
				drift: textSection("drift"),
			},
			{ budgetMs: 120, clock: tickClock([0, 10, 10, 610, 610, 620, 620, 640, 640, 650]) },
		);
		// history (600ms) is the slow optional section and sheds first.
		expect(result.shedSections).toEqual(["history"]);
		expect(OPTIONAL_SHED_ORDER[0]).toBe("history");
		expect(result.record.timings).toEqual([
			{ name: "frontier", ms: 10 },
			{ name: "history", ms: 600 },
			{ name: "steering", ms: 10 },
			{ name: "burn", ms: 20 },
			{ name: "drift", ms: 10 },
		]);
		expect(result.record.totalMs).toBe(650);
		expect(result.withinBudget).toBe(true);
		expect(result.degraded).toBe(true);
		expect(result.text).toContain("## frontier");
		expect(result.text).not.toContain("## History");
		expect(result.text).toContain("Degraded: shed history to meet brief budget 120ms");
	});

	test("shedToBudget sheds in OPTIONAL_SHED_ORDER until the total fits", () => {
		const { kept, shedSections } = shedToBudget(
			[
				{ name: "frontier", text: "F", ms: 10 },
				{ name: "history", text: "H", ms: 500 },
				{ name: "drift", text: "D", ms: 400 },
				{ name: "burn", text: "B", ms: 300 },
				{ name: "steering", text: "S", ms: 200 },
			],
			100,
		);
		expect(shedSections).toEqual(["history", "drift", "burn", "steering"]);
		expect(kept.map((section) => section.name)).toEqual(["frontier"]);
	});

	test("frontier never sheds, even when it alone exceeds the budget", () => {
		const result = composeBudgetedBrief(
			{ frontier: textSection("frontier"), history: textSection("history") },
			{ budgetMs: 50, clock: tickClock([0, 500, 500, 510]) },
		);
		expect(result.shedSections).toEqual(["history"]);
		expect(result.withinBudget).toBe(false);
		expect(result.text).toContain("## frontier");
		expect(result.text).toContain("Degraded: shed history");
	});

	test("mostExpensiveOptional names the costliest optional section", () => {
		expect(
			mostExpensiveOptional([
				{ name: "frontier", ms: 999 },
				{ name: "history", ms: 10 },
				{ name: "burn", ms: 80 },
			]),
		).toBe("burn");
		expect(mostExpensiveOptional([{ name: "frontier", ms: 10 }])).toBeNull();
	});
});

describe("gateway discipline", () => {
	test("effective budget sits inside the gateway envelope", () => {
		expect(GATEWAY_TIMEOUT_MS).toBe(1500);
		expect(effectiveBudgetMs(5000)).toBe(GATEWAY_TIMEOUT_MS - 300);
		expect(effectiveBudgetMs(800)).toBe(800);
		expect(effectiveBudgetMs(0)).toBe(0);
	});

	test("consumer-side fixture: brief received, not silence, under slow-section load", () => {
		const result = composeBudgetedBrief(
			{
				frontier: textSection("frontier"),
				history: textSection("history"),
				steering: textSection("steering"),
				burn: textSection("burn"),
				drift: textSection("drift"),
			},
			{ budgetMs: 120, clock: tickClock([0, 10, 10, 2000, 2000, 2010, 2010, 2030, 2030, 2040]) },
		);
		const receipt = receiveBriefWithinGateway(result);
		expect(receipt.received).toBe(true);
		expect(receipt.timedOutSilence).toBe(false);
		expect(receipt.text).toContain("## frontier");
		expect(receipt.text).toContain("Degraded: shed history");
		expect(receipt.withinGateway).toBe(false);
	});
});

describe("computeSectionPercentiles", () => {
	function record(timings: BriefBudgetRecord["timings"]): BriefBudgetRecord {
		return {
			graphId: null,
			timings,
			totalMs: timings.reduce((sum, timing) => sum + timing.ms, 0),
			budgetMs: 1200,
			gatewayMs: GATEWAY_TIMEOUT_MS,
			shedSections: [],
			withinBudget: true,
			degraded: false,
			failedSections: [],
		};
	}

	test("p50/p95 are computed over injected records and never invent data", () => {
		const percentiles = computeSectionPercentiles([
			record([
				{ name: "frontier", ms: 10 },
				{ name: "history", ms: 100 },
			]),
			record([
				{ name: "frontier", ms: 20 },
				{ name: "history", ms: 200 },
			]),
			record([{ name: "frontier", ms: 30 }]),
			record([{ name: "frontier", ms: 40 }]),
		]);
		expect(percentiles).toEqual([
			{ name: "frontier", count: 4, p50Ms: 20, p95Ms: 40, maxMs: 40 },
			{ name: "history", count: 2, p50Ms: 100, p95Ms: 200, maxMs: 200 },
		]);
	});

	test("no records yields no percentiles, never invented rows", () => {
		expect(computeSectionPercentiles([])).toEqual([]);
		expect(computeSectionPercentiles([record([])])).toEqual([]);
	});
});

describe("warm markers", () => {
	test("warm marker carries the hotstate frontier key and replays generation discipline", () => {
		const marker = warmMarkerFor("graph-1", 7, ["frontier", "history"], 1_000);
		expect(marker.cacheKey).toBe("loop:frontier:graph-1");
		expect(marker.generation).toBe(7);
		expect(isWarmMarkerFresh(marker, 7, 1_500, 1_000)).toBe(true);
		expect(isWarmMarkerFresh(marker, 8, 1_500, 1_000)).toBe(false);
		expect(isWarmMarkerFresh(marker, 7, 2_500, 1_000)).toBe(false);
	});
});
