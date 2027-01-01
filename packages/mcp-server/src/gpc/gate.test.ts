import { describe, expect, test } from "bun:test";
import type { EventInput } from "../types.ts";
import { couldBeLoopTransition, judgeTransition } from "./gate.ts";

function event(payload: Record<string, unknown>, extra: Partial<EventInput> = {}): EventInput {
	return { surface: "omp", kind: "note", summary: "gate test event", session_id: "s-gpc", payload, ...extra };
}

const sloPayload = { action: "slo.transition", runtime: "slo", objective: "brief.p95", state: "breached", observed: 1200, target: 800 };

const transitionFields = {
	graph_id: "g1",
	node_id: "n1",
	phase: "execute",
	from_state: "PHASE_QUEUED",
	to_state: "PHASE_EXECUTING",
	correlation_id: "run-1",
	actor: "a01",
	evidence_refs: [],
	idempotency_key: "gpc-gate-key-1",
	wall_ts: Date.UTC(2026, 11, 23, 0, 0, 1),
	seq: 1,
	schema_version: "1",
};

describe("couldBeLoopTransition", () => {
	test("a registered non-loop transition action (slo.transition) is an ordinary event", () => {
		const slo = event(sloPayload);
		expect(judgeTransition(slo)).toBeNull();
		expect(couldBeLoopTransition(slo)).toBe(false);
	});

	test("a spelling variant of slo.transition stays fail-closed", () => {
		for (const action of ["SLO.TRANSITION", "slo.transition ", " slo.transition"]) {
			const variant = event({ ...sloPayload, action });
			expect(couldBeLoopTransition(variant)).toBe(true);
			expect(judgeTransition(variant)).toBeNull();
		}
	});

	test("another action that mentions transition stays fail-closed as a candidate", () => {
		const other = event({ action: "docs.transition" });
		expect(couldBeLoopTransition(other)).toBe(true);
		expect(judgeTransition(other)).toBeNull();
	});

	test("a transition-shaped payload carrying slo.transition stays fail-closed", () => {
		const shaped = event({ ...sloPayload, node_id: "n1", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", idempotency_key: "gpc-gate-key-4" });
		expect(couldBeLoopTransition(shaped)).toBe(true);
		expect(judgeTransition(shaped)).toBeNull();
	});

	test("loop.transition and its case or whitespace variants are candidates; only the exact action is judged", () => {
		const move = event({ action: "loop.transition", ...transitionFields });
		expect(couldBeLoopTransition(move)).toBe(true);
		expect(judgeTransition(move)).not.toBeNull();
		const variant = event({ action: " LOOP.TRANSITION " });
		expect(couldBeLoopTransition(variant)).toBe(true);
		expect(judgeTransition(variant)).toBeNull();
	});

	test("a transition-shaped payload with no action remains fail-closed", () => {
		const shaped = event({ node_id: "n1", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", idempotency_key: "gpc-gate-key-2" });
		expect(couldBeLoopTransition(shaped)).toBe(true);
		expect(judgeTransition(shaped)).toBeNull();
	});

	test("an explicit typed action naming loop.transition is a candidate even when the payload action is not", () => {
		const smuggled = event(sloPayload, { action: "loop.transition" });
		expect(couldBeLoopTransition(smuggled)).toBe(true);
		expect(judgeTransition(smuggled)).toBeNull();
		expect(couldBeLoopTransition(event({}, { action: " LOOP.TRANSITION " }))).toBe(true);
	});

	test("an explicit typed action names loop.transition with a non-object payload stays a candidate", () => {
		const shaped = event("not-an-object" as never, { action: "loop.transition" });
		expect(couldBeLoopTransition(shaped)).toBe(true);
	});

	test("a transition-shaped payload with no action stays a candidate when normalization throws", () => {
		const shaped = event(
			{ node_id: "n1", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", idempotency_key: "gpc-gate-key-3" },
			{ surface: "no-such-surface" as never },
		);
		expect(couldBeLoopTransition(shaped)).toBe(true);
	});
});
