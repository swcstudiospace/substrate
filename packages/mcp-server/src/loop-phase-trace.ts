/**
 * Loop phase span tracing (FSM enhancements C5): one span per phase
 * transition, linked into the graph's trace without any I/O.
 *
 * `phaseSpan(event)` maps a phase transition — `{ graphId, nodeId, phase,
 * attempt, fromState, toState, durationMs, error? }` — to a span object:
 *
 * - `traceId` is derived deterministically from `graphId` alone (FNV-1a over
 *   the id), so every span of one graph shares a trace. Pure and stable: the
 *   same graph always yields the same trace id, a different graph never
 *   intentionally does.
 * - `parentTraceId` is the span's parent linkage: the trace it hangs under,
 *   i.e. its own `traceId` (the graph trace is the parent).
 * - `spanId` is derived from `graphId`, `nodeId`, `phase` and `attempt`, so
 *   retries of one node's phase stay distinct while repeat calls are equal.
 * - `attrs` carries the domain fields (`graphId`, `nodeId`, `phase`,
 *   `attempt`, `fromState`, `toState`, `durationMs`).
 *
 * An event carrying `error` produces an error span: `errorType` (and
 * `attrs.errorType`) carries the error name, so error spans are filterable by
 * type. Pure: no I/O, no timers, no randomness, no mutation of the event.
 */

/** One phase transition as fed to {@link phaseSpan}. */
export interface PhaseSpanEvent {
	graphId: string;
	nodeId: string;
	phase: string;
	attempt: number;
	fromState: string;
	toState: string;
	durationMs: number;
	/** Error name for a failed phase; absent means the span succeeded. */
	error?: string;
}

/** The domain attributes of one phase span. */
export interface PhaseSpanAttrs {
	graphId: string;
	nodeId: string;
	phase: string;
	attempt: number;
	fromState: string;
	toState: string;
	durationMs: number;
	/** Present only on error spans. */
	errorType?: string;
}

/** One phase span, linked to its graph trace. */
export interface PhaseSpan {
	traceId: string;
	parentTraceId: string;
	spanId: string;
	attrs: PhaseSpanAttrs;
	/** Present only on error spans; mirrors `attrs.errorType`. */
	errorType?: string;
}

/**
 * FNV-1a (32-bit) over the UTF-16 code units of `value`, as hex. Two offsets
 * are combined for a 16-hex-digit id so ids are not limited to 32 bits of
 * hash. Deterministic across runs and processes (no `Math.random`, no seed
 * from the environment).
 */
function hashHex(value: string, offset: number): string {
	let hash = offset;
	for (let i = 0; i < value.length; i++) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

/** Deterministic 16-hex-digit id for `value`. */
function idHex(value: string): string {
	return hashHex(value, 0x811c9dc5) + hashHex(value, 0x01000193);
}

/**
 * Build the span for one phase transition. Pure: the same event always
 * yields an equal span, and the event is never mutated.
 */
export function phaseSpan(event: PhaseSpanEvent): PhaseSpan {
	const traceId = idHex(`trace:${event.graphId}`);
	const spanId = idHex(`span:${event.graphId}|${event.nodeId}|${event.phase}|${event.attempt}`);
	const attrs: PhaseSpanAttrs = {
		graphId: event.graphId,
		nodeId: event.nodeId,
		phase: event.phase,
		attempt: event.attempt,
		fromState: event.fromState,
		toState: event.toState,
		durationMs: event.durationMs,
	};
	const errorType = typeof event.error === "string" && event.error !== "" ? event.error : undefined;
	if (errorType !== undefined) {
		attrs.errorType = errorType;
		return { traceId, parentTraceId: traceId, spanId, attrs, errorType };
	}
	return { traceId, parentTraceId: traceId, spanId, attrs };
}
