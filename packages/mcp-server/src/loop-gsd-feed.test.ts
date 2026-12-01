/**
 * `loop-gsd-feed`: GSD planning records mapped onto inferred loop transition
 * events.
 *
 * Proved here: an applied record maps to an inferred event with the right
 * graph, node, phase, states, sequence and wall time (and the event parses
 * back as inferred through `parseLoopTransition`); a refused outcome maps to
 * `to_state: "refused"`; an unmapped phase is refused with a typed reason;
 * and the same record fed twice mints the same idempotency key.
 */
import { describe, expect, test } from "bun:test";
import { parseLoopTransition } from "./loop-event.ts";
import { GSD_FEED_ACTOR, gsdToLoopTransition, type GsdTransitionRecord } from "./loop-gsd-feed.ts";

type Overrides = { [K in keyof GsdTransitionRecord]?: GsdTransitionRecord[K] | undefined };

function appliedRecord(overrides: Overrides = {}): GsdTransitionRecord {
	const record: GsdTransitionRecord = {
		phaseId: "54",
		from: "LOADING",
		to: "SUCCESS",
		outcome: "applied",
		ts: "2026-11-20T02:42:00.000Z",
		planningSessionId: "sess-1",
		stepId: "step-1",
		phase: "execute",
	};
	const mutable = record as unknown as Record<string, unknown>;
	for (const [key, value] of Object.entries(overrides)) {
		if (value === undefined) delete mutable[key];
		else mutable[key] = value;
	}
	return record;
}

describe("gsdToLoopTransition applied", () => {
	test("an applied record maps to an inferred event with the right phase and node", () => {
		const result = gsdToLoopTransition(appliedRecord(), 7);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.inferred).toBe(true);
		expect(result.event.graph_id).toBe("sess-1");
		expect(result.event.node_id).toBe("step-1");
		expect(result.event.phase).toBe("execute");
		expect(result.event.from_state).toBe("LOADING");
		expect(result.event.to_state).toBe("SUCCESS");
		expect(result.event.seq).toBe(7);
		expect(result.event.wall_ts).toBe("2026-11-20T02:42:00.000Z");
		expect(result.event.actor).toBe(GSD_FEED_ACTOR);
		expect(result.event.schema_version).toBe("1");
	});

	test("the mapped event parses back as inferred", () => {
		const result = gsdToLoopTransition(appliedRecord(), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		const parsed = parseLoopTransition(result.event, "inferred");
		expect(parsed.type).toBe("inferred");
	});

	test("the node falls back to phaseId when no step id is carried", () => {
		const result = gsdToLoopTransition(appliedRecord({ stepId: undefined }), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.node_id).toBe("54");
	});

	test("the graph falls back to the checkout key", () => {
		const result = gsdToLoopTransition(appliedRecord({ planningSessionId: undefined, checkout: "wt-123" }), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.graph_id).toBe("wt-123");
	});
});

describe("gsdToLoopTransition refused outcome", () => {
	test("a refused outcome maps to to_state refused", () => {
		const result = gsdToLoopTransition(appliedRecord({ outcome: "refused", to: "EMPTY" }), 3);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.to_state).toBe("refused");
	});
});

describe("gsdToLoopTransition unmapped input", () => {
	test("an unmapped phase is refused typed", () => {
		const result = gsdToLoopTransition(appliedRecord({ phase: "cleanup" }), 1);
		expect(result.type).toBe("refused");
		if (result.type === "refused") {
			expect(result.reason.code).toBe("invalid-event");
			expect(result.reason.field).toBe("phase");
		}
	});

	test("a missing phase is refused typed", () => {
		const result = gsdToLoopTransition(appliedRecord({ phase: undefined }), 1);
		expect(result.type).toBe("refused");
	});

	test("a record with no graph key is refused typed", () => {
		const result = gsdToLoopTransition(appliedRecord({ planningSessionId: undefined }), 1);
		expect(result.type).toBe("refused");
		if (result.type === "refused") expect(result.reason.field).toBe("graph_id");
	});

	test("a bad seq is refused typed", () => {
		expect(gsdToLoopTransition(appliedRecord(), -1).type).toBe("refused");
		expect(gsdToLoopTransition(appliedRecord(), 1.5).type).toBe("refused");
	});
});

describe("gsdToLoopTransition deterministic ids", () => {
	test("the same record twice yields the same idempotency key", () => {
		const record = appliedRecord();
		const first = gsdToLoopTransition(record, 1);
		const second = gsdToLoopTransition(record, 2);
		if (first.type !== "inferred" || second.type !== "inferred") throw new Error("expected inferred");
		expect(first.event.idempotency_key).toBe(second.event.idempotency_key);
		expect(first.event.idempotency_key.length).toBeGreaterThanOrEqual(8);
		expect(first.event.correlation_id).toBe(second.event.correlation_id);
	});

	test("a record-carried correlation id is carried, not reminted", () => {
		const result = gsdToLoopTransition(appliedRecord({ correlationId: "own-corr-1" }), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.correlation_id).toBe("own-corr-1");
	});
});
