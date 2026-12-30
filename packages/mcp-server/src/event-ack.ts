/**
 * Acknowledgement written back as events (Substrate "Guaranteeing the telling" G14).
 *
 * "Was this event acted on?" should be a query, not an excavation. A consumer that took an event says so on the ledger: applied, declined or
 * failed, with a reason. The acknowledgement is a note on the acknowledged event's own chain (`ack:<event id>`), so everything said about one event
 * is one bounded read, each note is attributed to the surface that wrote it and chained like any other event, and the acknowledged event itself is
 * never touched.
 *
 * Pure: the switch, the input check, the chain name and the fold of acknowledgements into who stands where test without a service.
 */
import { envFlag } from "./env-flag.ts";
import { redact } from "./redact.ts";

export const EVENT_ACK_ACTION = "event.ack";
export const ACK_OUTCOMES = ["applied", "declined", "failed"] as const;
export type AckOutcome = (typeof ACK_OUTCOMES)[number];
export const ACK_REASON_MAX = 240;
/** Acknowledgement notes one read folds, newest first. */
export const ACK_READ_LIMIT = 200;

const EVENT_ID_RE = /^evt_[0-9a-f]{32}$/;
const CONSUMER_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** `SUBSTRATE_EVENT_ACK`: off unless 1, true, yes or on. */
export function eventAckFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export function ackSession(eventId: string): string {
	return `ack:${eventId}`;
}

export interface AckInput {
	event_id: string;
	outcome: AckOutcome;
	reason: string;
	/** Which consumer of the surface is answering; a surface with several consumers names each. */
	consumer: string;
}

export type AckParse = { ok: true; value: AckInput } | { ok: false; problem: string };

export function parseAck(input: { event_id?: unknown; outcome?: unknown; reason?: unknown; consumer?: unknown }): AckParse {
	if (typeof input.event_id !== "string" || !EVENT_ID_RE.test(input.event_id)) return { ok: false, problem: "event_id must be an event id (evt_ and 32 hex characters)" };
	const outcome = ACK_OUTCOMES.find((candidate) => candidate === input.outcome);
	if (outcome === undefined) return { ok: false, problem: `outcome must be one of ${ACK_OUTCOMES.join(", ")}` };
	if (input.reason !== undefined && typeof input.reason !== "string") return { ok: false, problem: "reason must be a string" };
	if (outcome !== "applied" && (input.reason === undefined || input.reason.trim().length === 0)) return { ok: false, problem: `an acknowledgement of ${outcome} needs a reason` };
	const consumer = input.consumer === undefined ? "default" : input.consumer;
	if (typeof consumer !== "string" || !CONSUMER_RE.test(consumer)) return { ok: false, problem: "consumer must be a lowercase name of up to 64 characters (letters, digits, . _ -)" };
	return { ok: true, value: { event_id: input.event_id, outcome, reason: redact(input.reason ?? "").slice(0, ACK_REASON_MAX), consumer } };
}

export interface AckRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

export interface Ack {
	surface: string;
	consumer: string;
	outcome: AckOutcome;
	reason: string;
	at: string;
}

function ackOf(row: AckRow): Ack | null {
	const { action, outcome, reason, consumer } = row.payload;
	if (action !== EVENT_ACK_ACTION || !ACK_OUTCOMES.some((candidate) => candidate === outcome) || typeof consumer !== "string") return null;
	return { surface: row.surface, consumer, outcome: outcome as AckOutcome, reason: typeof reason === "string" ? reason : "", at: row.ts };
}

/**
 * Each (surface, consumer)'s latest acknowledgement, oldest first. `rows` must be oldest first in chain order (the hash chain, not the clock: two
 * notes can share a millisecond), and a later row replaces an earlier one. Malformed rows are skipped.
 */
export function foldAcks(rows: readonly AckRow[]): Ack[] {
	const latest = new Map<string, Ack>();
	for (const row of rows) {
		const ack = ackOf(row);
		if (ack === null) continue;
		const key = `${ack.surface}\u0000${ack.consumer}`;
		latest.delete(key);
		latest.set(key, ack);
	}
	return [...latest.values()];
}

export function countByOutcome(acks: readonly Ack[]): Record<AckOutcome, number> {
	const counts: Record<AckOutcome, number> = { applied: 0, declined: 0, failed: 0 };
	for (const ack of acks) counts[ack.outcome] += 1;
	return counts;
}

/** Whether `ack` repeats what `latest` already says, so writing it would add nothing. */
export function isRepeat(latest: Ack | undefined, ack: AckInput): boolean {
	return latest !== undefined && latest.outcome === ack.outcome && latest.reason === ack.reason;
}
