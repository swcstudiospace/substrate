/**
 * `loop-phase-trace`: phase span tracing. Pinned here: the trace id is
 * derived deterministically from the graph id; spans hang under their trace
 * via `parentTraceId`; retries get distinct span ids while the same event
 * repeats exactly; and error spans carry `errorType`. Pure: no I/O.
 */
import { describe, expect, test } from "bun:test";
import { phaseSpan, type PhaseSpanEvent } from "./loop-phase-trace.ts";

const EVENT: PhaseSpanEvent = {
	graphId: "graph-1",
	nodeId: "node-a",
	phase: "execute",
	attempt: 0,
	fromState: "running",
	toState: "done",
	durationMs: 120,
};

describe("phaseSpan", () => {
	test("trace id is derived deterministically from the graph id", () => {
		const first = phaseSpan(EVENT);
		expect(phaseSpan(EVENT)).toEqual(first);
		expect(phaseSpan(EVENT).traceId).toBe(first.traceId);
		// Same graph, different node/phase/attempt: same trace.
		expect(phaseSpan({ ...EVENT, nodeId: "node-b" }).traceId).toBe(first.traceId);
		expect(phaseSpan({ ...EVENT, attempt: 3 }).traceId).toBe(first.traceId);
		// Different graph: different trace.
		expect(phaseSpan({ ...EVENT, graphId: "graph-2" }).traceId).not.toBe(first.traceId);
		expect(first.traceId.length).toBeGreaterThan(0);
	});

	test("span parent linkage points at its trace", () => {
		const span = phaseSpan(EVENT);
		expect(span.parentTraceId).toBe(span.traceId);
		expect(phaseSpan({ ...EVENT, attempt: 1 }).parentTraceId).toBe(span.traceId);
		expect(phaseSpan({ ...EVENT, graphId: "graph-2" }).parentTraceId).toBe(
			phaseSpan({ ...EVENT, graphId: "graph-2" }).traceId,
		);
	});

	test("retries keep the trace but get distinct span ids", () => {
		const first = phaseSpan(EVENT);
		const retry = phaseSpan({ ...EVENT, attempt: 1 });
		expect(retry.traceId).toBe(first.traceId);
		expect(retry.spanId).not.toBe(first.spanId);
		expect(phaseSpan(EVENT).spanId).toBe(first.spanId);
	});

	test("attrs carry the transition fields", () => {
		const span = phaseSpan(EVENT);
		expect(span.attrs).toEqual({
			graphId: "graph-1",
			nodeId: "node-a",
			phase: "execute",
			attempt: 0,
			fromState: "running",
			toState: "done",
			durationMs: 120,
		});
		expect(span.errorType).toBeUndefined();
		expect(span.attrs.errorType).toBeUndefined();
	});

	test("error spans carry errorType", () => {
		const span = phaseSpan({ ...EVENT, error: "TimeoutError" });
		expect(span.errorType).toBe("TimeoutError");
		expect(span.attrs.errorType).toBe("TimeoutError");
		// Linkage is unchanged by the error.
		expect(span.parentTraceId).toBe(span.traceId);
		expect(span.traceId).toBe(phaseSpan(EVENT).traceId);
	});

	test("the event is not mutated", () => {
		const event = { ...EVENT, error: "Boom" };
		phaseSpan(event);
		expect(event).toEqual({ ...EVENT, error: "Boom" });
	});
});
