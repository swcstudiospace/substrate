/**
 * `loop-gsd-feed`: GSD records mapped onto loop transition events, inferred
 * for planning diffs and emitted for hook records.
 *
 * Proved here: an applied record maps to an inferred event with the right
 * graph, node, phase, states, sequence and wall time (and the event parses
 * back as inferred through `parseLoopTransition`); a hook record maps to an
 * emitted event, preserving graph, node, phase, sequence, wall time, actor,
 * correlation id and idempotency key; a refused outcome maps to
 * `to_state: "refused"`; a verify-pass verdict maps to verify→ship and a
 * verify-fail verdict to verify→execute, each carrying the UAT report as an
 * evidence reference; unmapped input is refused with a typed reason naming
 * the field; and the same record fed twice mints the same idempotency key.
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

describe("gsdToLoopTransition emitted provenance", () => {
	test("a hook record maps to an emitted event with the right phase and node", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "hook" }), 7);
		if (result.type !== "emitted") throw new Error("expected emitted");
		expect(result.event.inferred).toBe(false);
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

	test("the emitted event parses back as emitted", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "hook" }), 1);
		if (result.type !== "emitted") throw new Error("expected emitted");
		const parsed = parseLoopTransition(result.event, "emitted");
		expect(parsed.type).toBe("emitted");
	});

	test("a checkpoint provenance also maps to emitted", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "checkpoint" }), 1);
		expect(result.type).toBe("emitted");
	});

	test("an explicitly inferred provenance stays inferred", () => {
		const result = gsdToLoopTransition(appliedRecord({ source: "inferred" }), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.inferred).toBe(true);
	});

	test("an emitted record keeps a record-named actor", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "hook", actor: "hook-runner" }), 1);
		if (result.type !== "emitted") throw new Error("expected emitted");
		expect(result.event.actor).toBe("hook-runner");
	});

	test("the same emitted record twice yields the same idempotency key", () => {
		const record = appliedRecord({ provenance: "hook" });
		const first = gsdToLoopTransition(record, 1);
		const second = gsdToLoopTransition(record, 2);
		if (first.type !== "emitted" || second.type !== "emitted") throw new Error("expected emitted");
		expect(first.event.idempotency_key).toBe(second.event.idempotency_key);
		expect(first.event.correlation_id).toBe(second.event.correlation_id);
	});

	test("an unknown provenance is refused typed", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "mystery" }), 1);
		expect(result.type).toBe("refused");
		if (result.type === "refused") {
			expect(result.reason.code).toBe("invalid-event");
			expect(result.reason.field).toBe("provenance");
		}
	});
});

describe("gsdToLoopTransition UAT verdict", () => {
	test("a verify-pass verdict maps to verify to ship with the UAT report as evidence", () => {
		const result = gsdToLoopTransition(
			appliedRecord({ provenance: "hook", phase: "verify", outcome: "verify-pass", uatReportPath: "uat/report-42.json" }),
			5,
		);
		if (result.type !== "emitted") throw new Error("expected emitted");
		expect(result.event.phase).toBe("verify");
		expect(result.event.from_state).toBe("LOADING");
		expect(result.event.to_state).toBe("ship");
		expect(result.event.evidence_refs).toContain("uat/report-42.json");
		expect(result.event.seq).toBe(5);
		expect(result.event.wall_ts).toBe("2026-11-20T02:42:00.000Z");
	});

	test("a verify-fail verdict maps to verify to execute with evidence", () => {
		const result = gsdToLoopTransition(
			appliedRecord({ provenance: "verify-verdict", phase: "verify", outcome: "verify-fail", uatReportId: "uat-7" }),
			6,
		);
		if (result.type !== "emitted") throw new Error("expected emitted");
		expect(result.event.phase).toBe("verify");
		expect(result.event.to_state).toBe("execute");
		expect(result.event.evidence_refs).toContain("uat-7");
	});

	test("a verdict carried on the alias field maps the same way", () => {
		const result = gsdToLoopTransition(
			appliedRecord({ provenance: "hook", phase: "verify", verifyVerdict: "pass", uatReportId: "uat-9" }),
			1,
		);
		if (result.type !== "emitted") throw new Error("expected emitted");
		expect(result.event.to_state).toBe("ship");
		expect(result.event.evidence_refs).toContain("uat-9");
	});
});

describe("gsdToLoopTransition missing plan fields", () => {
	test("an emitted record without a plan phase is refused typed naming phase", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "hook", phase: undefined }), 1);
		expect(result.type).toBe("refused");
		if (result.type === "refused") {
			expect(result.reason.code).toBe("invalid-event");
			expect(result.reason.field).toBe("phase");
		}
	});

	test("an emitted record without a plan step is refused typed naming node_id", () => {
		const result = gsdToLoopTransition(appliedRecord({ provenance: "hook", stepId: undefined }), 1);
		expect(result.type).toBe("refused");
		if (result.type === "refused") {
			expect(result.reason.code).toBe("invalid-event");
			expect(result.reason.field).toBe("node_id");
		}
	});

	test("an inferred record still falls back to phaseId for the node", () => {
		const result = gsdToLoopTransition(appliedRecord({ stepId: undefined }), 1);
		if (result.type !== "inferred") throw new Error("expected inferred");
		expect(result.event.node_id).toBe("54");
	});
});
