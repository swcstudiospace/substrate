/**
 * Ack policy, bounded retry and dead-letter subjects for fabric consumers (v1.19 phase 129, XFD-03).
 *
 * A pull consumer on FABRIC runs with explicit acks and a bounded `max_deliver` (`fabricConsumerConfig`). Each delivery
 * goes through `handleDelivery`:
 * - the handler resolves: the delivery is acked;
 * - the handler throws (or the payload is not JSON) and deliveries remain: the delivery is nak'd with a backoff, so it
 *   comes back later without wedging the consumer behind it;
 * - the handler throws on the last allowed delivery: one dead letter is published to `fabric.dlq.<rest of subject>`
 *   carrying a reason enum, the delivery count and the subject's registry family, never the payload or the error text,
 *   and the original delivery is terminated so the broker stops redelivering it.
 *
 * A delivery already on a `fabric.dlq.*` subject is terminated at the DLQ instead of dead-lettered again, so a failing
 * DLQ handler cannot loop successor dead letters indefinitely.
 *
 * If the dead-letter publish itself fails, the delivery is nak'd rather than terminated: a message is never dropped
 * because the dead-letter path was down. The dead letter's dedupe key derives from the subject, payload and a
 * per-message identity (message id or stream sequence), so a repeated attempt for the same message publishes it
 * once while distinct messages with identical payloads each keep their own dead letter. A port modelling neither
 * identity falls back to a payload hash, so one dead letter still lands (identical no-identity payloads share it)
 * instead of the message being terminated with none. The
 * effective limit comes from `resolveMaxDeliver` — `consumerConfig.max_deliver` when supplied, else `maxDeliver`,
 * else the shared default — and a delivery with no modelled count is treated as the last allowed delivery.
 *
 * Pure apart from the injected handler and publish.
 */
import { createHash } from "node:crypto";
import { AckPolicy, type ConsumerConfig } from "@nats-io/jetstream";
import type { NatsDelivery } from "../planes/nats.ts";
import { subjectFamily } from "./subjects.ts";

export const DLQ_SUBJECT_PREFIX = "fabric.dlq.";

/** Deliveries a fabric consumer gets before its message is dead-lettered. */
export const DEFAULT_MAX_DELIVER = 5;
/** Redelivery delays after the first, second, … failure. The last value repeats. */
export const DEFAULT_BACKOFF_MS: readonly number[] = [1_000, 5_000, 30_000, 120_000];
/** How long the broker waits for an ack before redelivering on its own. */
export const DEFAULT_ACK_WAIT_MS = 30_000;

export type DlqReason = "handler-error" | "decode-error";

/** The dead letter's body. Counts and enums only. */
export interface DeadLetterEnvelope {
	reason: DlqReason;
	deliveries: number;
	family: string;
}

export type DeliveryOutcome = "acked" | "retrying" | "dead-lettered" | "dlq-unavailable";

/** Publishes the dead letter. Resolving means it landed only under the fail-closed rule in `landedOk`; rejecting means it did not. */
export type DlqPublish = (subject: string, envelope: DeadLetterEnvelope, dedupeKey: string) => Promise<unknown>;

export interface HandleDeliveryOptions {
	maxDeliver?: number;
	/** The consumer config the leg runs under (from `fabricConsumerConfig`). Its `max_deliver` is the broker limit and wins over `maxDeliver`, so handler and broker share one limit. */
	consumerConfig?: Partial<ConsumerConfig>;
	backoffMs?: readonly number[];
	publishDlq: DlqPublish;
}

/** The one delivery limit both the consumer config and the handler derive from. */
export function resolveMaxDeliver(value?: number): number {
	const maxDeliver = value ?? DEFAULT_MAX_DELIVER;
	if (!Number.isInteger(maxDeliver) || maxDeliver < 1) throw new RangeError("max deliveries must be a positive integer");
	return maxDeliver;
}

/** A millisecond duration JetStream will accept as nanoseconds: a whole, finite number in range. */
function resolveDurationMs(value: number | undefined, fallback: number, name: string, allowZero: boolean): number {
	const ms = value ?? fallback;
	if (!Number.isSafeInteger(ms) || ms < (allowZero ? 0 : 1)) throw new RangeError(`${name} must be a ${allowZero ? "non-negative" : "positive"} integer number of milliseconds`);
	return ms;
}

/** The consumer config every durable fabric consumer is created with. Durations in nanoseconds, as JetStream takes them. */
export function fabricConsumerConfig(
	durable: string,
	options: { filterSubject?: string; maxDeliver?: number; ackWaitMs?: number; backoffMs?: readonly number[] } = {},
): Partial<ConsumerConfig> {
	if (durable === "" || /[\s.*>]/.test(durable)) throw new TypeError("fabric consumer name must be a non-empty token without dots, spaces or wildcards");
	const maxDeliver = resolveMaxDeliver(options.maxDeliver);
	const ackWaitMs = resolveDurationMs(options.ackWaitMs, DEFAULT_ACK_WAIT_MS, "ack wait", false);
	for (const ms of options.backoffMs ?? DEFAULT_BACKOFF_MS) resolveDurationMs(ms, 0, "backoff", true);
	const backoff = (options.backoffMs ?? DEFAULT_BACKOFF_MS).slice(0, maxDeliver - 1);
	return {
		durable_name: durable,
		ack_policy: AckPolicy.Explicit,
		max_deliver: maxDeliver,
		ack_wait: ackWaitMs * 1_000_000,
		...(backoff.length > 0 ? { backoff: backoff.map((ms) => ms * 1_000_000) } : {}),
		...(options.filterSubject !== undefined ? { filter_subject: options.filterSubject } : {}),
	};
}

/** The dead-letter subject for a fabric subject. A subject already under the dead-letter prefix is not nested again. */
export function dlqSubjectFor(subject: string): string {
	if (subject.startsWith(DLQ_SUBJECT_PREFIX)) return subject;
	if (!subject.startsWith("fabric.")) throw new TypeError("dead-letter source must be a fabric subject");
	return `${DLQ_SUBJECT_PREFIX}${subject.slice("fabric.".length)}`;
}

/**
 * Per-message identity for the dedupe key: the publish message id or stream sequence when the port carries either.
 * A port modelling neither falls back to a payload hash: stable across redeliveries of the same payload, so at
 * least one dead letter lands instead of the delivery being terminated with none (identical no-identity payloads
 * share that one letter).
 */
function dedupeKeyFor(subject: string, payload: string, delivery: NatsDelivery): string {
	const identity = delivery.messageId ?? (delivery.streamSequence !== undefined ? `stream:${delivery.streamSequence}` : undefined);
	const identityKey = identity !== undefined && identity !== "" ? identity : `payload:${createHash("sha256").update(payload).digest("hex")}`;
	return `dlq:${createHash("sha256").update(subject).update("\n").update(payload).update("\n").update(identityKey).digest("hex")}`;
}

function backoffFor(deliveries: number, backoff: readonly number[]): number {
	if (backoff.length === 0) return 0;
	return backoff[Math.min(deliveries - 1, backoff.length - 1)] as number;
}

/**
 * Fail-closed landing check (F-4): a resolved result counts as landed only when it unambiguously succeeded —
 * `undefined` (a void publish), `true`, an object with `ok === true`, or a PubAck-shaped receipt
 * (`stream`/`seq`, as the live JetStream publish resolves). Anything else is not landed: bare numbers or
 * strings (0, 7, "receipt-1" — an unrelated numeric/string result is not a receipt), `{outcome: "published"}`,
 * `{status: "ok"}`, `{published: true}`, `ok: 0`, `ok: "true"`, `false`, `""`, `{error}`, `{}` — so the
 * original is nak'd instead of terminated without a dead letter.
 */
function landedOk(result: unknown): boolean {
	if (result === undefined || result === true) return true;
	if (typeof result !== "object" || result === null || Array.isArray(result)) return false;
	if ("error" in result && result.error != null) return false;
	if ("ok" in result) return result.ok === true;
	if ("stream" in result && "seq" in result) {
		return typeof result.stream === "string" && result.stream !== "" && typeof result.seq === "number" && Number.isSafeInteger(result.seq) && result.seq >= 0;
	}
	return false;
}

/**
 * Runs one delivery through `handler` under the retry policy. Never rejects: broker calls that fail are absorbed, since the
 * broker redelivers an unacked message after `ack_wait` anyway.
 */
export async function handleDelivery(
	delivery: NatsDelivery,
	handler: (subject: string, payload: unknown) => Promise<void>,
	options: HandleDeliveryOptions,
): Promise<DeliveryOutcome> {
	// Never reject on a bad partial config: fall back to maxDeliver, then the default, so the
	// delivery still gets an outcome (acked / retrying / dead-lettered) instead of a rejection.
	let maxDeliver: number;
	try {
		maxDeliver = resolveMaxDeliver(options.consumerConfig?.max_deliver ?? options.maxDeliver);
	} catch {
		try {
			maxDeliver = resolveMaxDeliver(options.maxDeliver);
		} catch {
			maxDeliver = DEFAULT_MAX_DELIVER;
		}
	}
	// A port that does not model deliveryCount cannot bound retries: treat the delivery as the last allowed one,
	// so a failing handler dead-letters instead of retrying forever.
	const deliveries = delivery.deliveryCount !== undefined && Number.isInteger(delivery.deliveryCount) && delivery.deliveryCount >= 1 ? delivery.deliveryCount : maxDeliver;
	let reason: DlqReason;
	let payload: unknown;
	let decoded = true;
	try {
		payload = JSON.parse(delivery.payload);
	} catch {
		decoded = false;
	}
	if (!decoded) {
		reason = "decode-error";
	} else {
		try {
			await handler(delivery.subject, payload);
			await delivery.ack().catch(() => {});
			return "acked";
		} catch {
			reason = "handler-error";
		}
	}
	// A payload that cannot be decoded will never decode on a retry: it goes straight to the dead-letter subject.
	if (reason === "handler-error" && deliveries < maxDeliver) {
		await delivery.nak?.(backoffFor(deliveries, options.backoffMs ?? DEFAULT_BACKOFF_MS)).catch(() => {});
		return "retrying";
	}
	// Already on a dead-letter subject: terminate here instead of publishing a successor dead letter to the same
	// subject, which would repeat indefinitely if the DLQ handler itself keeps failing.
	if (delivery.subject.startsWith(DLQ_SUBJECT_PREFIX)) {
		if (delivery.term !== undefined) await delivery.term().catch(() => {});
		else await delivery.ack().catch(() => {});
		return "dead-lettered";
	}
	const envelope: DeadLetterEnvelope = { reason, deliveries, family: subjectFamily(delivery.subject) };
	const dedupeKey = dedupeKeyFor(delivery.subject, delivery.payload, delivery);
	let landed: boolean;
	try {
		const result = await options.publishDlq(dlqSubjectFor(delivery.subject), envelope, dedupeKey);
		landed = landedOk(result);
	} catch {
		landed = false;
	}
	if (!landed) {
		await delivery.nak?.(backoffFor(deliveries, options.backoffMs ?? DEFAULT_BACKOFF_MS)).catch(() => {});
		return "dlq-unavailable";
	}
	if (delivery.term !== undefined) await delivery.term().catch(() => {});
	else await delivery.ack().catch(() => {});
	return "dead-lettered";
}
