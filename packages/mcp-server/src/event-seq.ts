/**
 * Per-aggregate sequence numbers (Substrate "Guaranteeing the telling" G5): the delta over the session hash chain.
 *
 * The chain already proves that no event was removed from the middle of a session: the next event's `prev` would not match. What it cannot
 * show a consumer is how far the head is, or that the last event it saw is the last one: a truncated tail still verifies. Each event of a
 * session therefore carries its own position in that session's chain, `payload._seq`, counted from 0, so a consumer holding the last number
 * it consumed can compute its lag and prove a gap by subtraction, without reading the chain.
 *
 * `_seq` is a reserved payload key like `_ik`: while the flag is on a caller can never set it (it is overwritten), and the hash covers it,
 * so a stored number cannot change without breaking the chain. A session that began before the flag has an unnumbered tip; its first numbered
 * event is 0 and starts a new run. Pure: the numbering rule and the verifier test without a ledger.
 */
import { envFlag } from "./env-flag.ts";

export const EVENT_SEQ_KEY = "_seq";

/** `SUBSTRATE_EVENT_SEQ`: off unless 1, true, yes or on. */
export function eventSeqFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

/** The payload with its own position stamped, whatever the caller sent under that key. A scalar or array payload is kept under `_payload`, as `_ik` does. */
export function withSeq(payload: Record<string, unknown>, seq: number): Record<string, unknown> {
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return { _payload: payload, [EVENT_SEQ_KEY]: seq };
	return { ...payload, [EVENT_SEQ_KEY]: seq };
}

/** The number stored on an event, or null when it has none (a legacy event, or one written with the flag off). */
export function seqOf(event: { payload: unknown }): number | null {
	const payload = event.payload;
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
	const value = (payload as Record<string, unknown>)[EVENT_SEQ_KEY];
	return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : null;
}

/** The number the next event of a session must carry, given the tip event's own: one more, or 0 for an empty session or an unnumbered tip. */
export function nextSeq(tipSeq: number | null): number {
	return tipSeq === null ? 0 : tipSeq + 1;
}

export interface SeqGap {
	/** The number the walk expected next, or 0 where a run should have begun. */
	expected: number;
	got: number;
	event_id: string;
}

export interface SeqReport {
	/** Events carrying a number. */
	numbered: number;
	first: number | null;
	/** The highest number seen: the head, for a consumer comparing it with its checkpoint. */
	last: number | null;
	/** Runs of numbering seen: more than one means the flag was off for a while, or a legacy tip was adopted. */
	runs: number;
	gaps: SeqGap[];
}

/**
 * Walks one session's events in chain order. A run starts at an event numbered 0; every later numbered event must be exactly one more than the
 * one before it, and an unnumbered event ends the run. A numbered event that is neither a run start nor the expected next one is a gap: events
 * the consumer would otherwise never know it missed.
 */
export function seqReport(events: ReadonlyArray<{ id: string; payload: unknown }>): SeqReport {
	const report: SeqReport = { numbered: 0, first: null, last: null, runs: 0, gaps: [] };
	let expected: number | null = null;
	for (const event of events) {
		const seq = seqOf(event);
		if (seq === null) {
			expected = null;
			continue;
		}
		report.numbered += 1;
		if (report.first === null) report.first = seq;
		if (report.last === null || seq > report.last) report.last = seq;
		if (seq === 0) {
			report.runs += 1;
			expected = 1;
			continue;
		}
		if (expected === null || seq !== expected) report.gaps.push({ expected: expected ?? 0, got: seq, event_id: event.id });
		expected = seq + 1;
	}
	return report;
}
