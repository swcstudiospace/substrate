/**
 * `loop-event`: the versioned GSPL transition-event schema and parser.
 *
 * Proved here: a valid emitted event parses as emitted; a valid inferred event
 * keeps the `inferred: true` marker (and an undeclared source is inferred —
 * emitted is only ever returned when explicitly declared); an unknown
 * schema_version major is refused with a typed code; every required field is
 * required; and a bad phase is refused.
 */
import { describe, expect, test } from "bun:test";
import { LOOP_PHASES, LOOP_TRANSITION_ACTION, parseLoopTransition } from "./loop-event.ts";

function validEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		graph_id: "graph-1",
		node_id: "node-1",
		phase: "plan",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: ["evidence-1"],
		idempotency_key: "loop:node-1:1",
		wall_ts: "2026-12-01T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
		...overrides,
	};
}

describe("parseLoopTransition emitted", () => {
	test("a valid emitted event parses and carries inferred: false", () => {
		const result = parseLoopTransition(validEvent(), "emitted");
		expect(result.type).toBe("emitted");
		if (result.type !== "emitted") return;
		expect(result.event).toEqual({
			graph_id: "graph-1",
			node_id: "node-1",
			phase: "plan",
			from_state: "ready",
			to_state: "running",
			correlation_id: "run-1",
			actor: "agent-1",
			evidence_refs: ["evidence-1"],
			idempotency_key: "loop:node-1:1",
			wall_ts: "2026-12-01T00:00:00.000Z",
			seq: 1,
			schema_version: "1",
			inferred: false,
		});
		expect(result.event.inferred).toBe(false);
	});

	test("source may be declared on the raw event too", () => {
		const result = parseLoopTransition(validEvent({ source: "emitted" }));
		expect(result.type).toBe("emitted");
	});

	test("every phase parses", () => {
		for (const phase of LOOP_PHASES) {
			expect(parseLoopTransition(validEvent({ phase }), "emitted").type).toBe("emitted");
		}
	});

	test("evidence_refs defaults to empty when omitted", () => {
		const raw = validEvent();
		delete raw["evidence_refs"];
		const result = parseLoopTransition(raw, "emitted");
		expect(result.type).toBe("emitted");
		if (result.type !== "emitted") return;
		expect(result.event.evidence_refs).toEqual([]);
	});
});

describe("parseLoopTransition inferred", () => {
	test("a valid inferred event keeps the inferred: true marker", () => {
		const result = parseLoopTransition(validEvent(), "inferred");
		expect(result.type).toBe("inferred");
		if (result.type !== "inferred") return;
		expect(result.event.inferred).toBe(true);
		expect(result.event.graph_id).toBe("graph-1");
		expect(result.event.phase).toBe("plan");
	});

	test("raw.source inferred is honoured", () => {
		const result = parseLoopTransition(validEvent({ source: "inferred" }));
		expect(result.type).toBe("inferred");
		if (result.type !== "inferred") return;
		expect(result.event.inferred).toBe(true);
	});

	test("an undeclared source is inferred, never emitted by default", () => {
		const result = parseLoopTransition(validEvent());
		expect(result.type).toBe("inferred");
		if (result.type !== "inferred") return;
		expect(result.event.inferred).toBe(true);
	});

	test("an explicit argument wins over raw.source", () => {
		const result = parseLoopTransition(validEvent({ source: "inferred" }), "emitted");
		expect(result.type).toBe("emitted");
	});
});

describe("parseLoopTransition schema version", () => {
	test("an unknown schema_version major is refused with a typed code", () => {
		for (const schema_version of ["2", "2.0", "99"]) {
			const result = parseLoopTransition(validEvent({ schema_version }), "emitted");
			expect(result.type).toBe("refused");
			if (result.type !== "refused") continue;
			expect(result.reason.code).toBe("unknown-schema-version");
			expect(result.reason.field).toBe("schema_version");
		}
	});

	test("the current major with a minor still parses", () => {
		expect(parseLoopTransition(validEvent({ schema_version: "1.0" }), "emitted").type).toBe("emitted");
	});
});

describe("parseLoopTransition required fields", () => {
	const REQUIRED = [
		"graph_id",
		"node_id",
		"phase",
		"from_state",
		"to_state",
		"correlation_id",
		"actor",
		"idempotency_key",
		"wall_ts",
		"seq",
		"schema_version",
	] as const;

	for (const field of REQUIRED) {
		test(`missing ${field} is refused`, () => {
			const raw = validEvent();
			delete raw[field];
			const result = parseLoopTransition(raw, "emitted");
			expect(result.type).toBe("refused");
			if (result.type !== "refused") return;
			expect(result.reason.code).toBe("invalid-event");
			expect(result.reason.field).toBe(field);
		});
	}
});

describe("parseLoopTransition phase", () => {
	test("a bad phase enum is refused", () => {
		const result = parseLoopTransition(validEvent({ phase: "deploy" }), "emitted");
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("invalid-event");
		expect(result.reason.field).toBe("phase");
	});
});

describe("parseLoopTransition other refusals", () => {
	test("a different action names another event and is refused", () => {
		const result = parseLoopTransition(validEvent({ action: "session.checkpoint" }), "emitted");
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.field).toBe("action");
	});

	test("the matching action parses and is stripped from the event", () => {
		const result = parseLoopTransition(validEvent({ action: LOOP_TRANSITION_ACTION }), "emitted");
		expect(result.type).toBe("emitted");
		if (result.type !== "emitted") return;
		expect(result.event).not.toHaveProperty("action");
	});

	test("a short idempotency key is refused", () => {
		const result = parseLoopTransition(validEvent({ idempotency_key: "short" }), "emitted");
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.field).toBe("idempotency_key");
	});

	test("a negative seq is refused", () => {
		const result = parseLoopTransition(validEvent({ seq: -1 }), "emitted");
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.field).toBe("seq");
	});

	test("an invalid source is refused rather than guessed", () => {
		const result = parseLoopTransition(validEvent({ source: "projected" }), "emitted");
		// Explicit argument wins over raw.source, so this parses as emitted.
		expect(result.type).toBe("emitted");
		const viaRaw = parseLoopTransition(validEvent({ source: "projected" }));
		expect(viaRaw.type).toBe("refused");
		if (viaRaw.type !== "refused") return;
		expect(viaRaw.reason.field).toBe("source");
	});

	test("a non-object is refused", () => {
		expect(parseLoopTransition(null).type).toBe("refused");
		expect(parseLoopTransition("loop").type).toBe("refused");
	});
});
