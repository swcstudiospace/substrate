import { describe, expect, test } from "bun:test";
import { detectStreamGaps, eventPlaneStatus, labelPlaneRead, perStreamStatus, pollTransitions, promotionGate, repairRanges, schemaModes } from "./event-plane.ts";

describe("GAP-002 enhancements (ENH-009…014)", () => {
	test("ENH-009: authoritative only when configured and every check passes; failures are named", () => {
		expect(promotionGate("enforce", [{ name: "probe", ok: true }, { name: "breaker-closed", ok: true }])).toEqual({ mode: "authoritative", failing_checks: [] });
		expect(promotionGate("enforce", [{ name: "probe", ok: true }, { name: "breaker-closed", ok: false }])).toEqual({ mode: "shadow", failing_checks: ["breaker-closed"] });
		expect(promotionGate("enforce", [{ name: "probe", ok: null }])).toEqual({ mode: "shadow", failing_checks: ["probe"] });
		expect(promotionGate("shadow", [{ name: "probe", ok: true }])).toEqual({ mode: "shadow", failing_checks: [] });
		expect(promotionGate("enforce", [])).toEqual({ mode: "shadow", failing_checks: [] });
	});

	test("ENH-010: shadow-sourced reads carry the shadow label in the response", () => {
		expect(labelPlaneRead({ events: [1] }, "shadow")).toEqual({ events: [1], source_plane: "shadow", shadow: true });
		expect(labelPlaneRead({ events: [1] }, "authoritative")).toEqual({ events: [1], source_plane: "authoritative", shadow: false });
	});

	test("ENH-012: per-stream breaker and lag; an unmeasurable stream is unknown, never ok", () => {
		const status = perStreamStatus(
			[
				{ stream: "LEDGER", subject: "events.>", breaker: "closed", lag_ms: 120 },
				{ stream: "STEERING", subject: null, breaker: "open", lag_ms: 10 },
				{ stream: "AUDIT", subject: null, breaker: null, lag_ms: null },
				{ stream: "SLOW", subject: null, breaker: "closed", lag_ms: 99_000 },
			],
			5_000,
		);
		expect(status.map((row) => row.state)).toEqual(["ok", "degraded", "unknown", "degraded"]);
	});

	test("ENH-013: gaps are listed as ranges and repairable by replay; pruned ranges stay open", () => {
		const report = detectStreamGaps([1, 2, 3, 4, 5, 6, 7], [1, 2, 5, 7]);
		expect(report.gaps).toEqual([
			{ from_seq: 3, to_seq: 4, repairable: true },
			{ from_seq: 6, to_seq: 6, repairable: true },
		]);
		expect(report.complete_after_repair).toBe(true);
		expect(repairRanges(report)).toEqual([
			{ from_seq: 3, to_seq: 4 },
			{ from_seq: 6, to_seq: 6 },
		]);
		const pruned = detectStreamGaps([1, 2, 3], [3], 2);
		expect(pruned.gaps).toEqual([{ from_seq: 1, to_seq: 2, repairable: false }]);
		expect(pruned.complete_after_repair).toBe(false);
		expect(repairRanges(pruned)).toEqual([]);
	});

	test("ENH-014: per-schema mode is the schema's own; unknown is reported unknown, never inherited", () => {
		expect(schemaModes(["a:1", "b:2"], new Map([["a:1", "authoritative"]]))).toEqual([
			{ id: "a:1", mode: "authoritative" },
			{ id: "b:2", mode: "unknown" },
		]);
	});

	test("ENH-011: a transition poll delivers in ledger order and signals a missed range", () => {
		const retained = [
			{ seq: 5, subject: "cf.transition", payload: null },
			{ seq: 3, subject: "cf.transition", payload: null },
			{ seq: 4, subject: "cf.transition", payload: null },
		];
		const poll = pollTransitions(retained, 2);
		expect(poll.events.map((event) => event.seq)).toEqual([3, 4, 5]);
		expect(poll.next_cursor).toBe(5);
		expect(poll.gap).toBeNull();
		const behind = pollTransitions(retained, 0);
		expect(behind.gap).toEqual({ from_seq: 1, to_seq: 2 });
		expect(behind.events.map((event) => event.seq)).toEqual([3, 4, 5]);
		expect(pollTransitions([], 9)).toEqual({ events: [], next_cursor: 9, gap: null });
	});

	test("ENH-012 edges: lag exactly at budget is ok; an open breaker with unmeasured lag is unknown, not degraded-by-guess", () => {
		const status = perStreamStatus(
			[
				{ stream: "AT-BUDGET", subject: null, breaker: "closed", lag_ms: 5_000 },
				{ stream: "OPEN-UNMEASURED", subject: null, breaker: "open", lag_ms: null },
				{ stream: "HALF-OPEN", subject: null, breaker: "half-open", lag_ms: 0 },
			],
			5_000,
		);
		expect(status.map((row) => row.state)).toEqual(["ok", "unknown", "degraded"]);
	});

	test("ENH-011: a hole inside the retained window is signalled as a gap", () => {
		const poll = pollTransitions(
			[
				{ seq: 3, subject: "cf.transition", payload: null },
				{ seq: 5, subject: "cf.transition", payload: null },
			],
			2,
		);
		expect(poll.gap).toEqual({ from_seq: 4, to_seq: 4 });
		expect(poll.events.map((event) => event.seq)).toEqual([3, 5]);
	});

	test("eventPlaneStatus assembles gate and streams", () => {
		const status = eventPlaneStatus("shadow", [{ name: "probe", ok: true }], [{ stream: "LEDGER", subject: null, breaker: "closed", lag_ms: 1 }], 1_000);
		expect(status.promotion.mode).toBe("shadow");
		expect(status.streams[0]?.state).toBe("ok");
	});
});
