/**
 * Agent-to-agent messaging with receipts (Substrate 40 F11, SPE-51524): the delta over the steering queue.
 *
 * A message is a steering directive an agent authored for another agent's live session. It rides the existing queue, so the inbox keeps
 * every rule it already has for agent authors (the principal allowlist, annotate and redirect only, the byte cap, the hazard filter, the
 * per-session rate limit). What F11 adds is addressing across owners and a receipt trail: queued, delivered (the target's directives read
 * first served it), read (the target's owner said so) and applied or declined (the existing acknowledgement). The receipt events are ledger
 * notes, so no table and no audit CHECK changes; the receipt a sender asks for is rebuilt from them plus the inbox's own record, and can be
 * signed with the coord_handoff key.
 *
 * Pure apart from the injected clock: the index of messages this process has sent, the receipt timeline and the receipt body test without
 * a service. The access decisions (the sender's own session binding, the target live in the same repository, who may read receipts) are the
 * service's.
 */
import { envFlag } from "./env-flag.ts";
import type { SteeringRecord } from "./planning/steering.ts";

export const MESSAGE_QUEUED_ACTION = "steering.message.queued";
export const MESSAGE_DELIVERED_ACTION = "steering.message.delivered";
export const MESSAGE_READ_ACTION = "steering.message.read";
export const MESSAGE_ACTIONS: readonly string[] = [MESSAGE_QUEUED_ACTION, MESSAGE_DELIVERED_ACTION, MESSAGE_READ_ACTION];
export const MESSAGE_KINDS = ["annotate", "redirect"] as const;
export type MessageKind = (typeof MESSAGE_KINDS)[number];
/** Messages the in-process index remembers; the least recently used goes first. */
export const MESSAGE_INDEX_MAX = 2000;

/** `SUBSTRATE_STEERING_MESSAGING`: off unless exactly `on`. It rides on `SUBSTRATE_PLANNING_STEERING`: with steering off there is no queue. */
export interface SteeringMessagingSettings {
	enabled: boolean;
}

export function steeringMessagingFromEnv(env: Record<string, string | undefined> = process.env): SteeringMessagingSettings {
	return { enabled: envFlag(env.SUBSTRATE_STEERING_MESSAGING) };
}

/** One message this process sent: who, to whom, and when. Carries no body. */
export interface MessageMeta {
	directive_id: string;
	from_surface: string;
	from_session: string;
	to_surface: string;
	to_session: string;
	repo: string;
	kind: MessageKind;
	queued_at: string;
}

/** The in-process index of sent messages, plus the first-delivery bookkeeping that keeps `delivered` to one note per message. */
export class MessageIndex {
	private readonly messages = new Map<string, MessageMeta>();
	private readonly delivered = new Set<string>();

	remember(meta: MessageMeta): void {
		this.messages.delete(meta.directive_id);
		this.messages.set(meta.directive_id, meta);
		while (this.messages.size > MESSAGE_INDEX_MAX) {
			const oldest = this.messages.keys().next().value;
			if (oldest === undefined) break;
			this.messages.delete(oldest);
			this.delivered.delete(oldest);
		}
	}

	get(directiveId: string): MessageMeta | undefined {
		return this.messages.get(directiveId);
	}

	/** True the first time a message is served to its target (and records that it was); false for a message this process did not send or already delivered. */
	firstDelivery(directiveId: string): boolean {
		if (!this.messages.has(directiveId) || this.delivered.has(directiveId)) return false;
		this.delivered.add(directiveId);
		return true;
	}
}

export type ReceiptKind = "queued" | "delivered" | "read" | "applied" | "declined";

export interface Receipt {
	kind: ReceiptKind;
	at: string;
}

/** A message event as read back from the ledger: its action and timestamp. */
export interface MessageEventRow {
	action: string;
	ts: string;
}

const KIND_OF_ACTION: Readonly<Record<string, ReceiptKind>> = {
	[MESSAGE_QUEUED_ACTION]: "queued",
	[MESSAGE_DELIVERED_ACTION]: "delivered",
	[MESSAGE_READ_ACTION]: "read",
};

const ORDER: Readonly<Record<ReceiptKind, number>> = { queued: 0, delivered: 1, read: 2, applied: 3, declined: 3 };

/**
 * The receipt timeline: the earliest ledger event of each kind, plus the inbox's acknowledgement as `applied` or `declined`, in the order
 * a message passes through them. A kind with no evidence is absent: a receipt is never inferred. `record` is the inbox's own record of the
 * directive, or null when this process no longer holds it.
 */
export function buildReceipts(events: readonly MessageEventRow[], record: SteeringRecord | null): Receipt[] {
	const earliest = new Map<ReceiptKind, string>();
	for (const event of events) {
		const kind = KIND_OF_ACTION[event.action];
		if (kind === undefined) continue;
		const held = earliest.get(kind);
		if (held === undefined || event.ts < held) earliest.set(kind, event.ts);
	}
	// A directive the plane closed itself (a timeout or a withdrawal) is not the session's answer.
	if (record !== null && record.state === "acknowledged" && record.reason === undefined) {
		const kind: ReceiptKind = record.outcome === "applied" ? "applied" : "declined";
		earliest.set(kind, new Date(record.acknowledgedAtMs).toISOString());
	}
	return [...earliest.entries()].map(([kind, at]) => ({ kind, at })).sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
}

/** The body a receipt request answers, and what is signed. `signature` is attached by the service (the coord_handoff signer). */
export interface MessageReceipt {
	directive_id: string;
	from_surface: string;
	from_session: string;
	to_surface: string;
	to_session: string;
	repo: string;
	kind: MessageKind;
	queued_at: string;
	receipts: Receipt[];
	as_of: string;
	signature: null;
}

export function receiptBody(meta: MessageMeta, receipts: Receipt[], asOf: string): MessageReceipt {
	return { directive_id: meta.directive_id, from_surface: meta.from_surface, from_session: meta.from_session, to_surface: meta.to_surface, to_session: meta.to_session, repo: meta.repo, kind: meta.kind, queued_at: meta.queued_at, receipts, as_of: asOf, signature: null };
}
