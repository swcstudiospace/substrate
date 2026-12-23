import { describe, expect, test } from "bun:test";
import { CONSISTENCY_OBJECTIVES, type ConsistencyCounts, evaluateConsistencySlos } from "./consistency-slo.ts";
import { evaluatePlaneSlos, PlaneWindow, sloCatalogue } from "./slo.ts";

const counts = (over: Partial<ConsistencyCounts>): ConsistencyCounts => ({ checked: 0, mismatched: 0, lagChecks: 0, lagOver: 0, ...over });
const planes = evaluatePlaneSlos([], { configured: { greptime: true }, window: new PlaneWindow(), now: 0 });
const row = (dataClass: string, over: Partial<ConsistencyCounts>) => evaluateConsistencySlos({ [dataClass]: counts(over) }, planes).find((entry) => entry.data_class === dataClass);

describe("consistency error budgets (XFD-40)", () => {
	test("every data class has a row, and the availability catalogue is unchanged beside it", () => {
		const rows = evaluateConsistencySlos({}, planes);
		expect(rows.map((entry) => entry.id)).toEqual(CONSISTENCY_OBJECTIVES.map((objective) => `consistency.${objective.dataClass}`));
		expect(rows.every((entry) => entry.status === "insufficient-data" && entry.burn === "unknown" && entry.budget_remaining === null)).toBe(true);
		expect(sloCatalogue()).toHaveLength(4);
	});

	test("each row carries its plane's availability verdict, or null where no plane objective covers it", () => {
		const rows = evaluateConsistencySlos({}, planes);
		expect(rows.find((entry) => entry.data_class === "ledger")?.availability).toEqual({ id: "plane.greptime.availability", status: "insufficient-data" });
		expect(rows.find((entry) => entry.data_class === "cache")?.availability).toEqual({ id: "plane.cache.availability", status: "unconfigured" });
		expect(rows.find((entry) => entry.data_class === "cdc-stream")?.availability).toBeNull();
	});

	test("budget remaining and burn move from healthy through burning to exhausted and breached", () => {
		expect(row("telemetry-olap", { checked: 1000 })).toMatchObject({ status: "ok", burn: "healthy", budget_remaining: 1 });
		expect(row("telemetry-olap", { checked: 1000, mismatched: 5 })).toMatchObject({ status: "ok", burn: "burning", budget_remaining: 0.5 });
		expect(row("telemetry-olap", { checked: 1000, mismatched: 10 })).toMatchObject({ status: "ok", burn: "exhausted", budget_remaining: 0 });
		expect(row("telemetry-olap", { checked: 1000, mismatched: 11 })).toMatchObject({ status: "breached", burn: "exhausted", budget_remaining: 0 });
	});

	test("the worse of the two budgets decides, and an unjudged one is null", () => {
		expect(row("cdc-stream", { checked: 5, lagChecks: 100, lagOver: 2 })).toMatchObject({ status: "breached", budgets: { mismatch: null, lag: { bad: 2, allowed_bad: 1 } } });
		expect(row("telemetry-olap", { checked: 1000, lagChecks: 1000, lagOver: 6 })).toMatchObject({ status: "ok", burn: "burning" });
	});

	test("an objective that allows nothing: none bad is healthy, one is a breach", () => {
		const strict = [{ dataClass: "ledger", mismatchTarget: 1, lagTarget: 0.99, plane: null }];
		const judge = (mismatched: number) => evaluateConsistencySlos({ ledger: counts({ checked: 100, mismatched }) }, planes, strict)[0];
		expect(judge(0)).toMatchObject({ status: "ok", burn: "healthy", budget_remaining: 1 });
		expect(judge(1)).toMatchObject({ status: "breached", burn: "exhausted", budget_remaining: 0 });
	});

	test("too few readings are never judged, whatever they say", () => {
		expect(row("vector-recall", { checked: 19, mismatched: 19 })).toMatchObject({ status: "insufficient-data", burn: "unknown" });
	});
});
