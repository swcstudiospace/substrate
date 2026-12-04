/**
 * GSD-Core feed (Phase 1, enhance unit 1): map GSD planning transition
 * records (`planning/telemetry.ts`) onto GSPL loop transition events
 * (`loop-event.ts`).
 *
 * Planning-derived transitions are projection diffs: a planning view diff
 * inferred the move, no loop FSM emitted it, so they stay `inferred: true`.
 * A record carrying hook provenance (a phase-close checkpoint or a verify
 * verdict recorded by the hook) is an FSM emission: it maps with
 * `"emitted"` and stays labelled as such. Provenance is declared on the
 * record (`source` / `provenance`); absent means inferred (default).
 *
 * Mapping:
 *   - `graph_id` = the record's planning session / checkout key
 *     (`planningSessionId`, falling back to `checkout`);
 *   - `node_id` = the step id when carried, else the record's `phaseId`;
 *   - `phase` = the record's GSD phase, which must be one of the loop
 *     phases (`discuss`, `plan`, `execute`, `verify`, `ship`). An unmapped
 *     phase is refused, never defaulted;
 *   - `from_state` / `to_state` = the record's `from` / `to`; a `refused`
 *     outcome maps to `to_state: "refused"`, a verify-pass verdict to
 *     `to_state: "ship"` and a verify-fail verdict to `to_state: "execute"`
 *     (a verify→ship move, or a verify→execute loop-back; the phase is
 *     `verify` and the UAT report path/id rides in `evidence_refs`);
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
	type LoopTransitionSource,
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
export type GsdTransitionRecord = Omit<TransitionRecord, "outcome"> & {
	/** The outcome; a hook verify/UAT verdict rides here as `verify-pass`
	 * or `verify-fail` (see `verifyVerdict` below for the alias fields). */
	outcome: TransitionRecord["outcome"] | "verify-pass" | "verify-fail";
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
	/** Declared provenance, parser vocabulary: `emitted` or `inferred`.
	 * `provenance` below is the alias; absent (both) means inferred. */
	source?: string;
	/** Declared provenance, feed vocabulary: a hook marker (`hook`,
	 * `checkpoint`, `phase-close`, `verify-verdict`, `emitted`) means the
	 * record is emitted; a planning marker (`inferred`, `planning`,
	 * `projection`, …) means inferred. Anything else is refused typed. */
	provenance?: string;
	/** Verify/UAT verdict aliases: `verify-pass` / `verify-fail` (or
	 * `pass` / `fail`) map to a verify→ship move or a verify→execute
	 * loop-back, with the phase set to `verify`. */
	verifyVerdict?: string;
	uatVerdict?: string;
	verdict?: string;
	/** UAT report reference, carried through as an `evidence_refs` entry. */
	uatReportId?: string;
	uatReportPath?: string;
	uat_report_id?: string;
	uat_report_path?: string;
	/** Explicit evidence references, carried through verbatim. */
	evidenceRef?: string;
	evidence_ref?: string;
	evidenceRefs?: string[];
	evidence_refs?: string[];
};

/**
 * What {@link gsdToLoopTransition} returns: the event (kept with
 * `inferred: true` or `false` on the event, so the marker survives wherever
 * the result is stored), or a typed refusal. Planning-derived records are
 * `inferred`; hook records are `emitted`.
 */
export type GsdToLoopTransitionResult =
	| { type: "inferred"; event: LoopTransitionEvent & { inferred: true } }
	| { type: "emitted"; event: LoopTransitionEvent & { inferred: false } }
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

/** Provenance markers that mean the hook emitted the record (never inferred). */
const EMITTED_PROVENANCE: Record<string, true> = {
	emitted: true,
	hook: true,
	"gsd-hook": true,
	gsd_hook: true,
	checkpoint: true,
	"phase-close": true,
	phase_close: true,
	"phase-close-checkpoint": true,
	phase_close_checkpoint: true,
	"verify-verdict": true,
	verify_verdict: true,
	fsm: true,
	"fsm-emitted": true,
};

/** Provenance markers that mean a planning projection diff inferred the record. */
const INFERRED_PROVENANCE: Record<string, true> = {
	inferred: true,
	planning: true,
	"planning-diff": true,
	planning_diff: true,
	projection: true,
	"projection-diff": true,
	projection_diff: true,
	diff: true,
};

/**
 * The provenance a record declares: `"emitted"` for hook records,
 * `"inferred"` for planning diffs (the default when no marker is carried),
 * `undefined` for a marker this feed does not know — refused, never guessed.
 */
function provenanceOf(record: GsdTransitionRecord): LoopTransitionSource | undefined {
	const raw = firstPresent(record.source, record.provenance);
	if (raw === undefined) return "inferred";
	const marker = raw.trim().toLowerCase();
	if (Object.hasOwn(EMITTED_PROVENANCE, marker)) return "emitted";
	if (Object.hasOwn(INFERRED_PROVENANCE, marker)) return "inferred";
	return undefined;
}

/** Verify/UAT verdict spellings that map to a verify→ship move. */
const VERIFY_PASS: Record<string, true> = {
	"verify-pass": true,
	verify_pass: true,
	"verify-passed": true,
	verify_passed: true,
	pass: true,
	passed: true,
	"uat-pass": true,
	uat_pass: true,
};

/** Verify/UAT verdict spellings that map to a verify→execute loop-back. */
const VERIFY_FAIL: Record<string, true> = {
	"verify-fail": true,
	verify_fail: true,
	"verify-failed": true,
	verify_failed: true,
	fail: true,
	failed: true,
	"uat-fail": true,
	uat_fail: true,
};

/** The verify/UAT verdict a record carries, or undefined when it carries none. */
function verdictOf(record: GsdTransitionRecord): "pass" | "fail" | undefined {
	const candidates = [record.outcome, record.verifyVerdict, record.uatVerdict, record.verdict];
	for (const candidate of candidates) {
		if (typeof candidate !== "string") continue;
		const marker = candidate.trim().toLowerCase();
		if (Object.hasOwn(VERIFY_PASS, marker)) return "pass";
		if (Object.hasOwn(VERIFY_FAIL, marker)) return "fail";
	}
	return undefined;
}

/** The evidence references to carry: explicit refs verbatim, then the UAT report path/id. Deduped, order kept. */
function evidenceRefsFor(record: GsdTransitionRecord): string[] {
	const refs: string[] = [];
	const add = (value: string | undefined): void => {
		if (value !== undefined && value.trim() !== "" && !refs.includes(value)) refs.push(value);
	};
	for (const ref of record.evidenceRefs ?? []) add(ref);
	for (const ref of record.evidence_refs ?? []) add(ref);
	add(firstPresent(record.evidenceRef, record.evidence_ref));
	add(firstPresent(record.uatReportPath, record.uat_report_path));
	add(firstPresent(record.uatReportId, record.uat_report_id));
	return refs;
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
 * Map one GSD transition record onto a loop transition event. `seq` is the
 * caller's per-graph counter for the event's graph. The record's declared
 * provenance decides the parse: hook records are `emitted`, everything
 * else is `inferred` (planning diffs, the default).
 *
 * A record with no graph key, an unknown provenance, no mappable phase, or
 * a bad `seq` is refused here; an emitted (hook) record with no plan step
 * is refused too — its node is never invented from the phase id the way an
 * inferred projection diff allows. Everything else is validated by
 * {@link parseLoopTransition}, whose refusal (if any) is returned unchanged.
 */
export function gsdToLoopTransition(record: GsdTransitionRecord, seq: number): GsdToLoopTransitionResult {
	const graphId = firstPresent(record.planningSessionId, record.planning_session_id, record.checkout, record.checkoutKey, record.checkout_key);
	if (graphId === undefined) {
		return refused("graph_id", "gsd transition record carries no planning session or checkout key");
	}

	const provenance = provenanceOf(record);
	if (provenance === undefined) {
		return refused("provenance", `gsd provenance ${JSON.stringify(firstPresent(record.source, record.provenance) ?? null)} is not a known provenance`);
	}

	const verdict = verdictOf(record);
	const phase = verdict !== undefined ? "verify" : mapPhase(record);
	if (phase === undefined) {
		return refused("phase", `gsd phase ${JSON.stringify(firstPresent(record.phase, record.gsdPhase, record.loopPhase) ?? null)} is not a loop phase`);
	}

	if (!Number.isInteger(seq) || seq < 0) {
		return refused("seq", "seq must be a non-negative integer");
	}

	if (provenance === "emitted" && firstPresent(record.stepId, record.step_id) === undefined) {
		return refused("node_id", "gsd hook record carries no plan step id");
	}

	const raw = {
		graph_id: graphId,
		node_id: firstPresent(record.stepId, record.step_id) ?? record.phaseId,
		phase,
		from_state: record.from,
		to_state: verdict === "pass" ? "ship" : verdict === "fail" ? "execute" : record.outcome === "refused" ? "refused" : record.to,
		correlation_id: correlationIdFor(record),
		actor: firstPresent(record.actor) ?? GSD_FEED_ACTOR,
		evidence_refs: evidenceRefsFor(record),
		idempotency_key: idempotencyKeyFor(record),
		wall_ts: record.ts,
		seq,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
	};

	// The record's declared provenance is handed to the parser: an emitted
	// (hook) record parses as emitted, an inferred (planning diff) record
	// as inferred, and the marker is never guessed by the parser.
	const parsed = parseLoopTransition(raw, provenance);
	if (parsed.type !== "refused" && parsed.type !== provenance) {
		return refused(undefined, `gsd feed asked the parser for a ${provenance} event and got a ${parsed.type} one`);
	}
	return parsed;
}
