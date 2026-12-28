/**
 * The ledger's announcement outbox (Substrate "Guaranteeing the telling" G1, G2 and G3): publishing an event can no longer be forgotten by a writer who remembered the write.
 *
 * The event ledger is GreptimeDB, so a ledger write cannot share a Postgres transaction with an outbox row. What it can have is the dataplane's existing transactional outbox
 * (`fabric_outbox`, drained by the relay to NATS and the CDC sink) fed from the one place every stored event passes, plus a sweep that closes the window the feed cannot:
 * a process that stored an event and died before enqueueing it. The sweep walks the ledger's own ingest order, asks the outbox which of those events it holds, and announces
 * the ones it lacks. An event that bypassed the feed by any path shows up as a missing announcement and is repaired, and the count is the detector.
 *
 * The announcement names the event and nothing else (G3): subject `fabric.ledger.event.<kind>`, so a consumer subscribes by kind, payload `{v, id, kind, ts}`, and fetches the body
 * through `events_query`. The dedupe key is `evt:<id>`: enqueued twice is queued once.
 *
 * Pure: the switches, the subject and message, and the plan of a sweep test without a service.
 */
import { envFlag } from "./env-flag.ts";
import type { SubstrateEvent } from "./types.ts";

export const EVENT_SUBJECT_PREFIX = "fabric.ledger.event.";
export const EVENT_OUTBOX_SWEEP_DEFAULT_S = 300;
export const EVENT_OUTBOX_LOOKBACK_MS = 3_600_000;
/** Events one sweep examines. */
export const SWEEP_BATCH = 500;

export interface EventOutboxSettings {
	enabled: boolean;
	/** Seconds between sweeps; 0 turns the sweep off. */
	sweepS: number;
}

export function eventOutboxFromEnv(env: Record<string, string | undefined> = process.env): EventOutboxSettings {
	const raw = Number(env.SUBSTRATE_EVENT_OUTBOX_SWEEP_S?.trim());
	const sweepS = env.SUBSTRATE_EVENT_OUTBOX_SWEEP_S === undefined || env.SUBSTRATE_EVENT_OUTBOX_SWEEP_S.trim() === "" || !Number.isFinite(raw) || raw < 0 ? EVENT_OUTBOX_SWEEP_DEFAULT_S : raw === 0 ? 0 : Math.min(86_400, Math.max(30, Math.floor(raw)));
	return { enabled: envFlag(env.SUBSTRATE_EVENT_OUTBOX), sweepS };
}

export function eventDedupeKey(eventId: string): string {
	return `evt:${eventId}`;
}

export function eventSubject(kind: string): string {
	return `${EVENT_SUBJECT_PREFIX}${kind}`;
}

export interface Announcement {
	dedupeKey: string;
	subject: string;
	payload: { v: 1; id: string; kind: string; ts: string };
}

export function announcement(event: Pick<SubstrateEvent, "id" | "kind" | "ts">): Announcement {
	return { dedupeKey: eventDedupeKey(event.id), subject: eventSubject(event.kind), payload: { v: 1, id: event.id, kind: event.kind, ts: event.ts } };
}

export interface SweepPlan {
	examined: number;
	/** Event ids with no outbox row. */
	missing: string[];
}

/** Which of the examined ids the outbox does not hold. `present` is the set of dedupe keys it does. */
export function planSweep(ids: readonly string[], present: ReadonlySet<string>): SweepPlan {
	return { examined: ids.length, missing: ids.filter((id) => !present.has(eventDedupeKey(id))) };
}

export interface AnnounceStats {
	enqueued: number;
	duplicate: number;
	failed: number;
	last_error: string | null;
}

export function newStats(): AnnounceStats {
	return { enqueued: 0, duplicate: 0, failed: 0, last_error: null };
}
