/**
 * `loop-clock`: the Timescale hypertable DDL and the pure clock aggregation.
 *
 * Proved here against a hand-computed oracle: the known-duration fixture
 * stream yields exact per-phase p50/p95 durations, loop-back counts, gate
 * waits and HTIL burns, and ingest-lag statistics (nearest-rank percentiles:
 * rank `ceil(p / 100 * n)`, 1-based, over ascending-sorted samples); the
 * ingest-lag alarm fires when fixture lag exceeds 5 minutes and stays quiet
 * otherwise; the DDL carries the hypertable and the (graph_id, node_id)
 * index; and the aggregation is idempotent and does not mutate its input.
 */
import { describe, expect, test } from "bun:test";
import {
	INGEST_LAG_THRESHOLD_MS,
	LOOP_CLOCK_DDL_STATEMENTS,
	LOOP_TRANSITIONS_CAGG_SQL,
	LOOP_TRANSITIONS_HYPERTABLE_SQL,
	LOOP_TRANSITIONS_INDEX_SQL,
	LOOP_TRANSITIONS_TABLE_SQL,
	aggregateClock,
	ingestLagAlarm,
	type GateWait,
	type LoopTransition,
} from "./loop-clock.ts";

const DAY = "2026-12-01";

/** Build a transition; `ts`/`recorded_ts` are `HH:MM:SS` on the fixture day. */
function transition(at: string, recordedAt: string, overrides: Partial<LoopTransition> = {}): LoopTransition {
	return {
		graph_id: "graph-1",
		node_id: "node-a",
		ts: `${DAY}T${at}Z`,
		phase: "plan",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		seq: 1,
		recorded_ts: `${DAY}T${recordedAt}Z`,
		...overrides,
	};
}

/**
 * Hand-computed oracle fixture.
 * node-a: plan at 00:00, 00:10, 00:30, then execute at 00:40, 01:40, then
 *   plan again at 02:40 (a loop-back). Same-phase deltas: plan 600_000
 *   (00:10-00:00) and 1_200_000 (00:30-00:10); execute 3_600_000 (01:40-00:40).
 *   Lags: every node-a event recorded 60s after its ts.
 * node-b: verify at 00:00 and 00:05, so one verify delta of 300_000. The
 *   first event records 6 minutes after its ts (over the 5-minute alarm
 *   threshold); the second records 60s after.
 */
const FIXTURE: LoopTransition[] = [
	transition("00:00:00", "00:01:00", { ts: `${DAY}T00:00:00Z`, recorded_ts: `${DAY}T00:01:00Z`, phase: "plan", seq: 1 }),
	transition("00:10:00", "00:11:00", { ts: `${DAY}T00:10:00Z`, recorded_ts: `${DAY}T00:11:00Z`, phase: "plan", seq: 2 }),
	transition("00:30:00", "00:31:00", { ts: `${DAY}T00:30:00Z`, recorded_ts: `${DAY}T00:31:00Z`, phase: "plan", seq: 3 }),
	transition("00:40:00", "00:41:00", { ts: `${DAY}T00:40:00Z`, recorded_ts: `${DAY}T00:41:00Z`, phase: "execute", seq: 4 }),
	transition("01:40:00", "01:41:00", { ts: `${DAY}T01:40:00Z`, recorded_ts: `${DAY}T01:41:00Z`, phase: "execute", seq: 5 }),
	transition("02:40:00", "02:41:00", { ts: `${DAY}T02:40:00Z`, recorded_ts: `${DAY}T02:41:00Z`, phase: "plan", seq: 6 }),
	transition("00:00:00", "00:06:00", { node_id: "node-b", ts: `${DAY}T00:00:00Z`, recorded_ts: `${DAY}T00:06:00Z`, phase: "verify", seq: 1 }),
	transition("00:05:00", "00:06:00", { node_id: "node-b", ts: `${DAY}T00:05:00Z`, recorded_ts: `${DAY}T00:06:00Z`, phase: "verify", seq: 2 }),
];

/** Gate oracle: critical 5h over 4h breaches; high 10h under 24h does not; normal 80h over 72h breaches. */
const GATES: GateWait[] = [
	{ node_id: "node-b", gate: "verify", severity: "critical", waitMs: 5 * 60 * 60 * 1000 },
	{ node_id: "node-a", gate: "ship", severity: "high", waitMs: 10 * 60 * 60 * 1000 },
	{ node_id: "node-a", gate: "ship", severity: "normal", waitMs: 80 * 60 * 60 * 1000 },
];

describe("aggregateClock known-duration fixture", () => {
	test("per-phase duration percentiles match the hand-computed oracle", () => {
		const result = aggregateClock(FIXTURE, GATES);
		// plan samples [600_000, 1_200_000]: p50 rank ceil(0.5*2)=1 -> 600_000; p95 rank ceil(0.95*2)=2 -> 1_200_000.
		expect(result.phaseDurations["plan"]).toEqual({ count: 2, p50Ms: 600_000, p95Ms: 1_200_000 });
		// execute sample [3_600_000]: both percentiles land on the sole sample.
		expect(result.phaseDurations["execute"]).toEqual({ count: 1, p50Ms: 3_600_000, p95Ms: 3_600_000 });
		// verify sample [300_000].
		expect(result.phaseDurations["verify"]).toEqual({ count: 1, p50Ms: 300_000, p95Ms: 300_000 });
	});

	test("per-node loop counts match the hand-computed oracle", () => {
		const result = aggregateClock(FIXTURE, GATES);
		expect(result.loopCounts).toEqual({ "node-a": 1, "node-b": 0 });
	});

	test("gate waits and HTIL burn counts match the hand-computed oracle", () => {
		const result = aggregateClock(FIXTURE, GATES);
		// Sorted by node, then gate: node-a high, node-a normal, node-b critical.
		expect(result.gateWaits).toEqual([
			{ node_id: "node-a", gate: "ship", severity: "high", waitMs: 36_000_000, thresholdMs: 86_400_000, breached: false },
			{ node_id: "node-a", gate: "ship", severity: "normal", waitMs: 288_000_000, thresholdMs: 259_200_000, breached: true },
			{ node_id: "node-b", gate: "verify", severity: "critical", waitMs: 18_000_000, thresholdMs: 14_400_000, breached: true },
		]);
		expect(result.htilBurn).toEqual({ critical: 1, high: 0, normal: 1 });
	});

	test("ingest lag stats match the hand-computed oracle", () => {
		const result = aggregateClock(FIXTURE, GATES);
		// Lags: seven at 60_000 and one at 360_000 (n=8, ascending).
		// p50 rank ceil(0.5*8)=4 -> 60_000; p95 rank ceil(0.95*8)=8 -> 360_000; max 360_000.
		expect(result.ingestLag).toEqual({
			count: 8,
			p50Ms: 60_000,
			p95Ms: 360_000,
			maxMs: 360_000,
			overThresholdCount: 1,
			thresholdMs: INGEST_LAG_THRESHOLD_MS,
		});
		expect(INGEST_LAG_THRESHOLD_MS).toBe(300_000);
	});

	test("is idempotent and does not mutate its input", () => {
		const input = [...FIXTURE];
		const before = JSON.stringify(input);
		const first = aggregateClock(input, GATES);
		const second = aggregateClock(input, GATES);
		expect(second).toEqual(first);
		expect(JSON.stringify(input)).toBe(before);
	});
});

describe("ingestLagAlarm", () => {
	test("fires when fixture lag exceeds 5 minutes", () => {
		expect(ingestLagAlarm(aggregateClock(FIXTURE, GATES).ingestLag)).toBe(true);
	});

	test("is quiet when every lag is at or under 5 minutes", () => {
		const quiet = FIXTURE.filter((event) => event.node_id === "node-a");
		expect(ingestLagAlarm(aggregateClock(quiet).ingestLag)).toBe(false);
	});

	test("is quiet for an empty stream, whose lag stats are empty", () => {
		const result = aggregateClock([]);
		expect(result.ingestLag).toEqual({ count: 0, p50Ms: null, p95Ms: null, maxMs: null, overThresholdCount: 0, thresholdMs: INGEST_LAG_THRESHOLD_MS });
		expect(result.phaseDurations).toEqual({});
		expect(result.loopCounts).toEqual({});
		expect(result.gateWaits).toEqual([]);
		expect(result.htilBurn).toEqual({ critical: 0, high: 0, normal: 0 });
		expect(ingestLagAlarm(result.ingestLag)).toBe(false);
	});
});

describe("loop clock DDL", () => {
	test("declares the loop_transitions table with the required columns", () => {
		for (const column of ["graph_id", "node_id", "ts", "phase", "from_state", "to_state", "correlation_id", "seq", "recorded_ts"]) {
			expect(LOOP_TRANSITIONS_TABLE_SQL).toContain(column);
		}
		expect(LOOP_TRANSITIONS_TABLE_SQL).toContain("create table if not exists loop_transitions");
	});

	test("converts the table to a hypertable on ts", () => {
		expect(LOOP_TRANSITIONS_HYPERTABLE_SQL).toContain("create_hypertable");
		expect(LOOP_TRANSITIONS_HYPERTABLE_SQL).toContain("loop_transitions");
		expect(LOOP_TRANSITIONS_HYPERTABLE_SQL).toContain("'ts'");
	});

	test("indexes (graph_id, node_id) and ships a continuous aggregate", () => {
		expect(LOOP_TRANSITIONS_INDEX_SQL).toContain("(graph_id, node_id)");
		expect(LOOP_TRANSITIONS_CAGG_SQL).toContain("timescaledb.continuous");
		expect(LOOP_CLOCK_DDL_STATEMENTS).toContain(LOOP_TRANSITIONS_TABLE_SQL);
		expect(LOOP_CLOCK_DDL_STATEMENTS).toContain(LOOP_TRANSITIONS_HYPERTABLE_SQL);
		expect(LOOP_CLOCK_DDL_STATEMENTS).toContain(LOOP_TRANSITIONS_INDEX_SQL);
	});
});
