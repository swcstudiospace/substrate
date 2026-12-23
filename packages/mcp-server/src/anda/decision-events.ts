/**
 * The fabric envelope of one ledgered Nexus decision (XFD-69). A threshold-passing decision that `decideAndLedger` settled becomes
 * `fabric.anda.decision.ledgered` only after its transaction was read back from devnet and carries the decision's own memo, signed
 * by the configured key. Everything else that tried to reach the chain becomes `fabric.anda.decision.failed` with a closed reason.
 *
 * Nothing here submits: a failed, unknown or unconfirmed send is reported and never sent again. No URL, memo or error text is in
 * an envelope.
 */
import { MEMO_PROGRAM_IDS, type TransactionMemo } from "@substrate/ledger";
import type { DecisionOutcome } from "./ledger-decision.ts";

export const DECISION_LEDGERED_SUBJECT = "fabric.anda.decision.ledgered";
export const DECISION_FAILED_SUBJECT = "fabric.anda.decision.failed";

/**
 * Why a decision was not confirmed on devnet: the gate refused it (a non-devnet URL, bad input), the prior-link lookup failed, the
 * send failed, the send timed out and may still land, or the read-back did not answer or did not match.
 */
export const DECISION_FAILURE_REASONS = ["refused", "lookup-failed", "send-failed", "outcome-unknown", "read-back-unreadable", "read-back-mismatch"] as const;
export type DecisionFailureReason = (typeof DECISION_FAILURE_REASONS)[number];

export interface DecisionEnvelope {
	subject: typeof DECISION_LEDGERED_SUBJECT | typeof DECISION_FAILED_SUBJECT;
	payload: { decision_id: string; tx_sig: string | null; reason?: DecisionFailureReason };
	dedupeKey: string;
}

export interface DecisionReadBack {
	/** One devnet read of the transaction's memo; null when the node does not know the signature. May throw. */
	transactionMemo(signature: string): Promise<TransactionMemo | null>;
	/** The key that must have signed. */
	signer: string | null;
}

async function readBackFailure(outcome: DecisionOutcome, readBack: DecisionReadBack): Promise<DecisionFailureReason | null> {
	if (outcome.txRef === null) return "read-back-unreadable";
	let found: TransactionMemo | null;
	try {
		found = await readBack.transactionMemo(outcome.txRef);
	} catch {
		return "read-back-unreadable";
	}
	if (found === null) return "read-back-unreadable";
	const raw = found as unknown as Record<string, unknown>;
	const slotOk = typeof raw.slot === "number" && Number.isFinite(raw.slot) && raw.slot > 0;
	const blockTimeOk = typeof raw.blockTime === "number" && Number.isFinite(raw.blockTime) && raw.blockTime > 0;
	// Absent fee/program proves nothing: fail closed. A real read names the memo program that carried the memo and the fee paid.
	const feeOk = typeof raw.fee === "number" && Number.isFinite(raw.fee) && raw.fee >= 0;
	const programOk = typeof raw.program === "string" && MEMO_PROGRAM_IDS.has(raw.program);
	// An application error can ride inner instructions while top-level err is null; any nested err refuses confirmation.
	const hasInnerErr = (value: unknown): boolean => {
		if (Array.isArray(value)) return value.some(hasInnerErr);
		if (value === null || typeof value !== "object") return false;
		const entries = Object.entries(value as Record<string, unknown>);
		return entries.some(([k, v]) => ((k === "err" || k === "error") && v !== null && v !== undefined) || hasInnerErr(v));
	};
	const innerErr = hasInnerErr(raw.innerInstructions) || hasInnerErr((raw.meta as Record<string, unknown> | undefined)?.innerInstructions) || hasInnerErr(raw.innerErr);
	const matches = found.memo === outcome.memo && outcome.memo !== null && found.err === null && !innerErr && found.payerSigned && readBack.signer !== null && found.payer === readBack.signer && slotOk && blockTimeOk && feeOk && programOk;
	return matches ? null : "read-back-mismatch";
}

/** The envelope for one settled decision, or null when it never tried to reach the chain (below threshold, or a replay). Never rejects. */
export async function decisionEnvelope(outcome: DecisionOutcome, readBack: DecisionReadBack): Promise<DecisionEnvelope | null> {
	let reason: DecisionFailureReason | null;
	switch (outcome.state) {
		case "below-threshold":
		case "replayed":
			return null;
		case "ledgered":
			reason = await readBackFailure(outcome, readBack);
			break;
		case "ledger-failed":
			reason = "send-failed";
			break;
		case "ledger-unknown":
			// A send that may have landed is judged by the same read-back when its signature is known, never submitted again.
			reason = outcome.txRef !== null ? await readBackFailure(outcome, readBack) : "outcome-unknown";
			break;
		case "error":
			if (outcome.reason?.startsWith("seen_failed") === true) reason = "lookup-failed";
			// A link failure after a transaction landed (txRef set) still tried the chain: judge it by read-back like a ledgered decision, never drop it silently. Prefix checks only, matching seen_failed above; a reason merely containing the name falls through to refused.
			else if (outcome.reason?.startsWith("link_persist_failed") === true && outcome.txRef !== null) reason = await readBackFailure(outcome, readBack);
			// A store/internal failure is not a refusal; publish nothing for it.
			else if (outcome.reason === undefined || outcome.reason.startsWith("link_persist_failed") || outcome.reason === "decision-failed" || outcome.reason === "missing-observe-receipt") return null;
			else reason = "refused";
			break;
	}
	const id = outcome.idempotencyKey;
	if (reason === null) return { subject: DECISION_LEDGERED_SUBJECT, payload: { decision_id: id, tx_sig: outcome.txRef }, dedupeKey: `decision:${id}` };
	return { subject: DECISION_FAILED_SUBJECT, payload: { decision_id: id, tx_sig: outcome.txRef, reason }, dedupeKey: `decision-failed:${id}` };
}
