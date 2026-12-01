/**
 * GSD-Core feed (Phase 1, enhance unit 1): map GSD planning transition
 * records (`planning/telemetry.ts`) onto GSPL loop transition events
 * (`loop-event.ts`).
 *
 * GSD phase transitions are projection-derived: a planning view diff inferred
 * the move, no loop FSM emitted it. Every event this feed produces is
 * therefore `inferred: true` — it is never presented as emitted.
 *
 * Mapping:
 *   - `graph_id` = the record's planning session / checkout key
 *     (`planningSessionId`, falling back to `checkout`);
 *   - `node_id` = the step id when carried, else the record's `phaseId`;
 *   - `phase` = the record's GSD phase, which must be one of the loop
 *     phases (`discuss`, `plan`, `execute`, `verify`, `ship`). An unmapped
 *     phase is refused, never defaulted;
 *   - `from_state` / `to_state` = the record's `from` / `to`; a `refused`
 *     outcome maps to `to_state: "refused"`;
 *   - `correlation_id` = the record's own, or minted deterministically from
 *     the record identity when absent;
 *   - `seq` = the per-graph counter, owned by the caller (the feed keeps no
 *     counter state);
 *   - `wall_ts` = the record's `ts`;
 *   - `idempotency_key` = derived from the record identity, so the same
 *     record fed twice yields the same key.
 *
 * Unmappable records come back as a typed `refused` result (the closed
 * refusal vocabulary of `loop-event.ts`); this module never throws for a
 * bad record and never invents a phase or a graph.
 */
import {
	LOOP_PHASES,
	LOOP_TRANSITION_SCHEMA_VERSION,
	type LoopPhase,
	type LoopTransitionEvent,
	type LoopTransitionRefusal,
	parseLoopTransition,
} from "./loop-event.ts";
import type { TransitionRecord } from "./planning/telemetry.ts";

/** The actor an inferred feed event is attributed to, unless the record names one. */
export const GSD_FEED_ACTOR = "gsd-feed";

/**
 * A {@link TransitionRecord} as it arrives from the planning side. The
 * telemetry record carries only `phaseId`, `from`, `to`, `outcome` and `ts`;
 * the fields below are the feed boundary's additions. All are optional so a
 * plain telemetry record still type-checks: a record without a graph key or
 * without a mappable phase is refused at runtime, not at compile time.
 */
export interface GsdTransitionRecord extends TransitionRecord {
	/** Planning session the transition belongs to; the graph key. */
	planningSessionId?: string;
	/** snake_case spelling of `planningSessionId`. */
	planning_session_id?: string;
	/** Checkout key; the graph key when no session id is present. */
	checkout?: string;
	/** snake_case spelling of `checkout`, or its explicit key form. */
	checkoutKey?: string;
	checkout_key?: string;
	/** Step the transition belongs to; the node id when present. */
	stepId?: string;
	step_id?: string;
	/** The GSD phase, e.g. `execute`; must be a loop phase to map. */
	phase?: string;
	gsdPhase?: string;
	loopPhase?: string;
	/** The correlation id to carry, when the record has one. */
	correlationId?: string;
	correlation_id?: string;
	/** The record identity; minted ids derive from it when present. */
	id?: string;
	recordId?: string;
	record_id?: string;
	/** The actor to attribute, when the record names one. */
	actor?: string;
}

/**
 * What {@link gsdToLoopTransition} returns: the inferred event (kept with
 * `inferred: true` on the event, so the marker survives wherever the result
 * is stored), or a typed refusal. There is no emitted variant: the feed can
 * only ever infer.
 */
export type GsdToLoopTransitionResult =
	| { type: "inferred"; event: LoopTransitionEvent & { inferred: true } }
	| { type: "refused"; reason: LoopTransitionRefusal };

function refused(field: string | undefined, message: string): GsdToLoopTransitionResult {
	return { type: "refused", reason: field === undefined ? { code: "invalid-event", message } : { code: "invalid-event", field, message } };
}

/** First non-blank string among the candidates, or undefined. */
function firstPresent(...candidates: readonly (string | undefined)[]): string | undefined {
	for (const candidate of candidates) {
		if (typeof candidate === "string" && candidate.trim() !== "") return candidate;
	}
	return undefined;
}

/** Collapse a string onto the correlation-id / idempotency-key alphabet. */
function sanitize(value: string): string {
	const safe = value.replace(/[^A-Za-z0-9._:-]/g, "-");
	return safe.replace(/-+/g, "-").replace(/^[-._:]+|[-._:]+$/g, "");
}

/** FNV-1a (32-bit) hex digest, for keeping over-long minted ids inside their length caps. */
function shortHash(value: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) {
		hash ^= value.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return (hash >>> 0).toString(16).padStart(8, "0");
}

/** `base` truncated to fit `max`, keeping a hash suffix when truncated. */
function fitLength(base: string, max: number): string {
	if (base.length <= max) return base;
	const suffix = `-${shortHash(base)}`;
	return base.slice(0, max - suffix.length) + suffix;
}

/** The identity a record is known by: its own id, else its content. */
function recordIdentity(record: GsdTransitionRecord): string {
	const id = firstPresent(record.id, record.recordId, record.record_id);
	if (id !== undefined) return id;
	return `${record.phaseId}|${record.from}|${record.to}|${record.outcome}|${record.ts}`;
}

/** The loop phase the record names, or undefined when it names none of them. */
function mapPhase(record: GsdTransitionRecord): LoopPhase | undefined {
	const raw = firstPresent(record.phase, record.gsdPhase, record.loopPhase);
	if (raw === undefined) return undefined;
	return (LOOP_PHASES as readonly string[]).includes(raw) ? (raw as LoopPhase) : undefined;
}

/**
 * The `correlation_id` to carry: the record's own when it has one (an
 * invalid one is left for the parser to refuse), else a deterministic mint
 * from the record identity.
 */
function correlationIdFor(record: GsdTransitionRecord): string {
	const present = firstPresent(record.correlationId, record.correlation_id);
	if (present !== undefined) return present;
	return fitLength(`gsd:${sanitize(recordIdentity(record))}`, 200);
}

/** The `idempotency_key`: derived from the record identity alone. */
function idempotencyKeyFor(record: GsdTransitionRecord): string {
	return fitLength(`gsd-feed:${sanitize(recordIdentity(record))}`, 128);
}

/**
 * Map one GSD planning transition record onto an inferred loop transition
 * event. `seq` is the caller's per-graph counter for the event's graph.
 *
 * A record with no graph key, no mappable phase, or a bad `seq` is refused
 * here; everything else is validated by {@link parseLoopTransition}, whose
 * refusal (if any) is returned unchanged.
 */
export function gsdToLoopTransition(record: GsdTransitionRecord, seq: number): GsdToLoopTransitionResult {
	const graphId = firstPresent(record.planningSessionId, record.planning_session_id, record.checkout, record.checkoutKey, record.checkout_key);
	if (graphId === undefined) {
		return refused("graph_id", "gsd transition record carries no planning session or checkout key");
	}

	const phase = mapPhase(record);
	if (phase === undefined) {
		return refused("phase", `gsd phase ${JSON.stringify(firstPresent(record.phase, record.gsdPhase, record.loopPhase) ?? null)} is not a loop phase`);
	}

	if (!Number.isInteger(seq) || seq < 0) {
		return refused("seq", "seq must be a non-negative integer");
	}

	const raw = {
		graph_id: graphId,
		node_id: firstPresent(record.stepId, record.step_id) ?? record.phaseId,
		phase,
		from_state: record.from,
		to_state: record.outcome === "refused" ? "refused" : record.to,
		correlation_id: correlationIdFor(record),
		actor: firstPresent(record.actor) ?? GSD_FEED_ACTOR,
		evidence_refs: [],
		idempotency_key: idempotencyKeyFor(record),
		wall_ts: record.ts,
		seq,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
	};

	// Declared inferred at the call site: the feed only ever infers, so the
	// parser must never return an emitted event here.
	const parsed = parseLoopTransition(raw, "inferred");
	if (parsed.type === "emitted") {
		return refused(undefined, "gsd feed asked the parser for an inferred event and got an emitted one");
	}
	return parsed;
}
