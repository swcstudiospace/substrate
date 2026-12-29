/**
 * Recall utility feedback (v117 phase 113, MF6).
 *
 * A reader of a recall says what it did with one recalled item: `used`, `ignored`, `helpful` or `contradicted`. The verdict is
 * stored once per `(recall_id, item_key)`, and it is the input the source bandit learns from (`recall-bandit.ts`).
 *
 * A recall id names one recall answer: sha256 over the query, the writer it answered, the minute it was answered and the item
 * keys it returned (`recallIdFor`). The fan-out records every id it issues, to the writer it answered, in `recall_issued`. A
 * verdict for an id not issued to the same writer is refused `unknown-recall`, so a verdict can only name a recall that happened.
 *
 * The store writes one verdict in one transaction. When the fabric outbox is wired it also enqueues `fabric.recall.feedback`
 * with dedupe key `feedback:<recall_id>:<item_key>`, and only for a row that was newly inserted, so a repeat is never announced.
 */
import { createHash } from "node:crypto";
import type { RecallIntent, RecallSourceName } from "./brief-recall-intent.ts";
import type { OutboxMessage } from "./fabric-outbox.ts";
import { allowedForWriter, DEFAULT_GRANTS, type MemoryGrant } from "./memory-policy.ts";

export const RECALL_FEEDBACK_OUTCOMES = ["used", "ignored", "helpful", "contradicted"] as const;
export type RecallFeedbackOutcome = (typeof RECALL_FEEDBACK_OUTCOMES)[number];

/** The bus subject a newly stored verdict is announced on. */
export const RECALL_FEEDBACK_SUBJECT = "fabric.recall.feedback";

/** The id of one recall answer: sha256 over the query, the writer, the minute bucket and the sorted item keys. */
export function recallIdFor(input: { query: string; caller: string; atMs: number; itemKeys: readonly string[] }): string {
	const minute = Math.floor(input.atMs / 60_000);
	return createHash("sha256").update(JSON.stringify([input.query, input.caller, minute, [...input.itemKeys].sort()])).digest("hex");
}

/** A stored verdict as the store hands it back. Text fields are strings because the database holds text. */
export interface RecallFeedbackRow {
	recallId: string;
	itemKey: string;
	source: string;
	intent: string;
	outcome: string;
	createdAt: string;
}

export interface RecallIssuedWrite {
	recallId: string;
	/** The writer the recall answered: the surface its caller authenticated as, or `unknown`. */
	caller: string;
	atMs: number;
}

export interface RecallFeedbackWrite {
	recallId: string;
	itemKey: string;
	source: RecallSourceName;
	intent: RecallIntent;
	outcome: RecallFeedbackOutcome;
	/** The writer the verdict comes from; it must match the writer the recall was issued to. */
	caller: string;
	atMs: number;
}

export type RecallFeedbackWriteResult = { status: "unknown-recall" } | { status: "stored" | "repeated"; row: RecallFeedbackRow };

/**
 * The storage port, implemented by the index. A rejection is a store failure: the caller refuses the write, and a recall
 * that cannot record its id is answered without one.
 */
export interface RecallFeedbackStore {
	recordRecallIssued(write: RecallIssuedWrite): Promise<void>;
	recordRecallFeedback(write: RecallFeedbackWrite, announce: (row: RecallFeedbackRow) => OutboxMessage): Promise<RecallFeedbackWriteResult>;
}

/** The announcement of a newly stored verdict. The dedupe key is the pair, so a relay or consumer applies it once. */
export function feedbackMessage(row: RecallFeedbackRow): OutboxMessage {
	return { dedupeKey: `feedback:${row.recallId}:${row.itemKey}`, subject: RECALL_FEEDBACK_SUBJECT, payload: row };
}

export type IssuedRecall = { recallId: string; recorded: true } | { recallId: string; recorded: false; reason: "store-unavailable" };

/**
 * Computes the id of a recall answer and records it as issued to `caller`. The fan-out calls it when SUBSTRATE_RECALL_FEEDBACK is
 * on. A failing store never fails the recall: the answer is returned with `recorded: false`, and a verdict for that id is then
 * refused `unknown-recall`.
 */
export async function recordIssuedRecall(
	store: Pick<RecallFeedbackStore, "recordRecallIssued"> | null,
	input: { query: string; caller: string; atMs: number; itemKeys: readonly string[] },
): Promise<IssuedRecall> {
	const recallId = recallIdFor(input);
	if (store === null) return { recallId, recorded: false, reason: "store-unavailable" };
	try {
		await store.recordRecallIssued({ recallId, caller: input.caller, atMs: input.atMs });
		return { recallId, recorded: true };
	} catch {
		return { recallId, recorded: false, reason: "store-unavailable" };
	}
}

export interface RecallFeedbackRequest {
	recallId: string;
	itemKey: string;
	source: RecallSourceName;
	intent: RecallIntent;
	outcome: RecallFeedbackOutcome;
	/** The writer the tool was called as: the surface the caller's token names, or `unknown`. */
	writer: string;
	atMs: number;
}

export interface RecallFeedbackPolicy {
	/** `SUBSTRATE_RECALL_FEEDBACK`. Off refuses before anything is read or written. */
	enabled: boolean;
	/** The operator grants (`SUBSTRATE_MEMORY_GRANTS`), appended to the defaults exactly as a memory write appends them. */
	grants: readonly MemoryGrant[];
}

export type RecallFeedbackRefusal = "feedback-disabled" | "not-granted" | "unknown-recall" | "store-unavailable" | "verdict-refused";

export type RecallFeedbackReply = { ok: true; stored: boolean; feedback: RecallFeedbackRow } | { ok: false; reason: RecallFeedbackRefusal; problem?: string };

/**
 * The `memory_feedback` write. It refuses in this order: flag off (nothing is read or written), writer with no memory write grant
 * (the grants the memory writes use), store unavailable, and an id not issued to the writer. A refusal writes nothing. `stored` is
 * false for a repeat, which returns the row already held.
 */
export async function writeRecallFeedback(store: RecallFeedbackStore | null, policy: RecallFeedbackPolicy, request: RecallFeedbackRequest): Promise<RecallFeedbackReply> {
	if (!policy.enabled) return { ok: false, reason: "feedback-disabled" };
	if (allowedForWriter(request.writer, [...DEFAULT_GRANTS, ...policy.grants]).length === 0) return { ok: false, reason: "not-granted" };
	if (store === null) return { ok: false, reason: "store-unavailable" };
	let result: RecallFeedbackWriteResult;
	try {
		result = await store.recordRecallFeedback(
			{
				recallId: request.recallId,
				itemKey: request.itemKey,
				source: request.source,
				intent: request.intent,
				outcome: request.outcome,
				caller: request.writer,
				atMs: request.atMs,
			},
			feedbackMessage,
		);
	} catch {
		return { ok: false, reason: "store-unavailable" };
	}
	if (result.status === "unknown-recall") return { ok: false, reason: "unknown-recall" };
	return { ok: true, stored: result.status === "stored", feedback: result.row };
}
