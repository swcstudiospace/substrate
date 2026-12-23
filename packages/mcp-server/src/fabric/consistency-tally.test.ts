import { describe, expect, test } from "bun:test";
import { CONSISTENCY_OBJECTIVES, evaluateConsistencySlos } from "@substrate/observability";
import { DATA_CLASSES } from "../dataplane-router.ts";
import { ConsistencyTally } from "./consistency-tally.ts";
import { lagRow } from "./lag.ts";

const CHECKED = "2026-12-22T00:00:00.000Z";
const NOW = Date.parse(CHECKED);

describe("consistency counters per data class (XFD-40)", () => {
	test("the objectives cover exactly the router's data classes", () => {
		expect(CONSISTENCY_OBJECTIVES.map((objective) => objective.dataClass)).toEqual([...DATA_CLASSES]);
	});

	test("lag rows feed their class: stale and skewed count as over, unknown is no sample", () => {
		const tally = new ConsistencyTally();
		tally.observeLag([lagRow("databend", NOW - 90_000_000, CHECKED, 86_400), lagRow("clickhouse", NOW, CHECKED, 900), lagRow("qdrant", null, CHECKED, 900), lagRow("redpanda", NOW + 3_600_000, CHECKED, 60)]);
		expect(tally.counts()).toEqual({ "telemetry-olap": { checked: 0, mismatched: 0, lagChecks: 2, lagOver: 1 }, "cdc-stream": { checked: 0, mismatched: 0, lagChecks: 1, lagOver: 1 } });
	});

	test("the index, index-read, coordination and presence objectives report insufficient-data until their class is fed", () => {
		const rows = evaluateConsistencySlos({}, []);
		for (const dataClass of ["index", "index-read", "coordination", "presence"]) {
			expect(rows.find((row) => row.data_class === dataClass)).toMatchObject({ status: "insufficient-data", budget_remaining: null, availability: null });
		}
	});

	test("mismatch counters accumulate and spend the class's budget", () => {
		const tally = new ConsistencyTally();
		tally.observeRows("event-queue", 500, 0);
		tally.observeRows("event-queue", 500, 2);
		// Two findings over one row: every row differed, never two hundred per cent of them.
		tally.observeRows("cache", 1, 2);
		expect(tally.counts().cache).toMatchObject({ checked: 2, mismatched: 2 });
		expect(evaluateConsistencySlos(tally.counts(), []).find((row) => row.data_class === "event-queue")).toMatchObject({ status: "breached", budgets: { mismatch: { total: 1000, bad: 2, allowed_bad: 1 } } });
	});
});
