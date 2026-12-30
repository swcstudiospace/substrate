/**
 * The authoritative event plane (GAP-002, ENH-009…ENH-014): pure judgements over the NATS/JetStream
 * fabric surface (SHAPE-017) and the event schema registry (SHAPE-002). Every function here fails
 * closed in the same direction: an unmeasured or unknown input reads `unknown` / stays `shadow`,
 * never `ok` / `authoritative` by default. Nothing here flips a mode — promotion is the operator's
 * env change; this module only reports whether the gate's checks pass and names the ones that do not.
 */

export type PlaneModeLabel = "authoritative" | "shadow";

/** One promotion check. `ok: null` means the check could not be measured — which is not a pass. */
export interface PromotionCheck {
	name: string;
	ok: boolean | null;
}

export interface PromotionGateVerdict {
	/** `authoritative` only when every check measured `ok: true`. */
	mode: PlaneModeLabel;
	/** The checks that did not pass: failed and unmeasured alike, named. */
	failing_checks: string[];
}

/**
 * ENH-009 (GAP-002): the authoritative-plane promotion gate for NATS/JetStream. `fabric_status`
 * reports the plane authoritative only after every promotion check passes; any failed — or
 * unmeasurable — check keeps the mode `shadow` and is named in `failing_checks`.
 */
export function promotionGate(configuredMode: string, checks: readonly PromotionCheck[]): PromotionGateVerdict {
	const failing = checks.filter((check) => check.ok !== true).map((check) => check.name);
	if (configuredMode !== "enforce" && configuredMode !== "authoritative") return { mode: "shadow", failing_checks: failing };
	return { mode: failing.length === 0 && checks.length > 0 ? "authoritative" : "shadow", failing_checks: failing };
}

/**
 * ENH-010 (GAP-002): label event data with the plane it was served from. A read served from the
 * shadow plane carries the shadow label in the response itself, so no consumer can pass shadow
 * data off as authoritative; the label is added by construction, never left to the caller.
 */
export function labelPlaneRead<T extends Record<string, unknown>>(read: T, mode: PlaneModeLabel): T & { source_plane: PlaneModeLabel; shadow: boolean } {
	return { ...read, source_plane: mode, shadow: mode === "shadow" };
}

/** One stream/subject reading for the event plane. A null measurement is unknown, never ok. */
export interface StreamReading {
	stream: string;
	subject: string | null;
	breaker: "closed" | "open" | "half-open" | null;
	lag_ms: number | null;
}

export interface StreamStatus {
	stream: string;
	subject: string | null;
	state: "ok" | "degraded" | "unknown";
	breaker: "closed" | "open" | "half-open" | null;
	lag_ms: number | null;
}

/**
 * ENH-012 (GAP-002): breaker state and lag per stream/subject, not only a single NATS aggregate.
 * A stream whose breaker or lag cannot be measured reports `unknown`, never ok-by-default; a
 * stream past its lag budget or with a non-closed breaker reports `degraded`.
 */
export function perStreamStatus(readings: readonly StreamReading[], lagBudgetMs: number): StreamStatus[] {
	return readings.map((reading) => {
		if (reading.breaker === null || reading.lag_ms === null) return { stream: reading.stream, subject: reading.subject, state: "unknown", breaker: reading.breaker, lag_ms: reading.lag_ms };
		if (reading.breaker !== "closed" || reading.lag_ms > lagBudgetMs) return { stream: reading.stream, subject: reading.subject, state: "degraded", breaker: reading.breaker, lag_ms: reading.lag_ms };
		return { stream: reading.stream, subject: reading.subject, state: "ok", breaker: reading.breaker, lag_ms: reading.lag_ms };
	});
}

export interface StreamGap {
	/** Inclusive ledger sequence range the stream never delivered. */
	from_seq: number;
	to_seq: number;
	/** True when the ledger still holds the range, so replay can repair it. */
	repairable: boolean;
}

export interface StreamGapReport {
	gaps: StreamGap[];
	/** True only when every gap is repairable; an unrepairable gap stays open and labelled. */
	complete_after_repair: boolean;
}

/**
 * ENH-013 (GAP-002): ledger-to-stream gap detection with a repair path. Compares the ledger's
 * sequence set against what the stream delivered: each missing run is listed as a range, and is
 * repairable exactly when the ledger still holds it. `ledgerSeqs` is the set the ledger still
 * holds — a pruned sequence is absent from it and so is never counted missing; `prunedThrough`
 * additionally marks a delivered-side watermark: a missing sequence at or below it is labelled
 * unrepairable (the repair path will not re-deliver it) and the report says the stream stays
 * incomplete after repair.
 */
export function detectStreamGaps(ledgerSeqs: readonly number[], deliveredSeqs: readonly number[], prunedThrough = 0): StreamGapReport {
	const delivered = new Set(deliveredSeqs);
	const missing = [...new Set(ledgerSeqs)].filter((seq) => !delivered.has(seq)).sort((a, b) => a - b);
	const gaps: StreamGap[] = [];
	for (const seq of missing) {
		const last = gaps[gaps.length - 1];
		if (last !== undefined && seq === last.to_seq + 1 && last.repairable === (seq > prunedThrough)) last.to_seq = seq;
		else gaps.push({ from_seq: seq, to_seq: seq, repairable: seq > prunedThrough });
	}
	return { gaps, complete_after_repair: gaps.every((gap) => gap.repairable) };
}

/** The replay ranges a repair run must re-deliver, in ledger order. Unrepairable gaps are excluded and stay open. */
export function repairRanges(report: StreamGapReport): Array<{ from_seq: number; to_seq: number }> {
	return report.gaps.filter((gap) => gap.repairable).map((gap) => ({ from_seq: gap.from_seq, to_seq: gap.to_seq }));
}

/**
 * ENH-014 (GAP-002): per-schema mode in the event schema registry. A schema's mode is its own
 * recorded override when one exists; a schema with no recorded mode reports `unknown` — the
 * global mode is never silently inherited as that schema's mode.
 */
export function schemaModes(schemaIds: readonly string[], overrides: ReadonlyMap<string, PlaneModeLabel>): Array<{ id: string; mode: PlaneModeLabel | "unknown" }> {
	return schemaIds.map((id) => ({ id, mode: overrides.get(id) ?? "unknown" }));
}

export interface TransitionEvent {
	seq: number;
	subject: string;
	payload: unknown;
}

export interface TransitionPoll {
	/** Events after the cursor, in ledger order. */
	events: TransitionEvent[];
	/** The sequence to poll from next: the last delivered event's seq, or the cursor when none. */
	next_cursor: number;
	/**
	 * Set when the cursor fell behind the oldest retained event: the missed range is signalled,
	 * never silently skipped (ENH-011 failure behaviour).
	 */
	gap: { from_seq: number; to_seq: number } | null;
}

/**
 * ENH-011 (GAP-002): the subscription surface for dataplane transition events, as a cursor poll a
 * steering consumer can drive as its source of truth. Events arrive in ledger order; when the
 * consumer's cursor is older than the oldest retained event, the missed range is named in `gap`
 * and the poll resumes from the oldest retained event rather than pretending continuity.
 */
export function pollTransitions(retained: readonly TransitionEvent[], cursor: number): TransitionPoll {
	const ordered = [...retained].sort((a, b) => a.seq - b.seq);
	if (ordered.length === 0) return { events: [], next_cursor: cursor, gap: null };
	const oldest = ordered[0] as TransitionEvent;
	let gap = cursor < oldest.seq - 1 ? { from_seq: cursor + 1, to_seq: oldest.seq - 1 } : null;
	const events = ordered.filter((event) => event.seq > cursor);
	// A hole inside the retained window is a missed range too: name the first one rather than
	// delivering around it as if the stream were continuous.
	if (gap === null) {
		for (let index = 1; index < events.length; index += 1) {
			const prior = events[index - 1] as TransitionEvent;
			const current = events[index] as TransitionEvent;
			if (current.seq > prior.seq + 1) {
				gap = { from_seq: prior.seq + 1, to_seq: current.seq - 1 };
				break;
			}
		}
	}
	return { events, next_cursor: events.length > 0 ? (events[events.length - 1] as TransitionEvent).seq : cursor, gap };
}

/** The `event_plane` section of a `fabric_status` answer, assembled from the gate and the streams. */
export interface EventPlaneStatus {
	promotion: PromotionGateVerdict;
	streams: StreamStatus[];
}

export function eventPlaneStatus(configuredMode: string, checks: readonly PromotionCheck[], readings: readonly StreamReading[], lagBudgetMs: number): EventPlaneStatus {
	return { promotion: promotionGate(configuredMode, checks), streams: perStreamStatus(readings, lagBudgetMs) };
}
