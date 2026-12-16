/**
 * MF21 memory receipts: each accepted memory write leaves a receipt
 * `{event_hash, bank, dedupe_key, anchor_period}` that a verifier can check
 * later, offline, against the chain and, once anchored, the Merkle root.
 *
 * Off by default (`SUBSTRATE_MEMORY_RECEIPTS`, read by the wiring and passed in
 * as `enabled`). With the flag off the write path makes no store call at all.
 *
 * The table is migration step 66 in `MIGRATION_STEPS` (opt-in `memory-receipts`), created only while the flag is on.
 *
 * The receipt store is fail-closed at acceptance: a write whose receipt did
 * not land is answered denied (`receipt.failed`), never silently accepted,
 * because a write with no receipt would leave no record for `memory_receipt_verify` to find, and the gap would go unseen.
 * Every store call runs under a deadline, so a hung store is a
 * recorded `failed`, not a stalled write. A receipt is written at acceptance,
 * before the anchor hour that will cover it closes, so `anchor_period` is null
 * on a new receipt. Anchoring fills it in later.
 *
 * Pure but for the two injected ports; no environment, no clock beyond the deadline timer.
 */
import { verifyMerkleProofAgainstCommitment, type MerkleProofHex } from "@substrate/ledger";
import { bankForSurface, type HindsightConfig } from "./planes/hindsight.ts";
import type { MemoryWriteResult } from "./types.ts";

export interface MemoryReceipt {
	/** The entry hash the gate wrote, the identity the chain holds for this write. */
	event_hash: string;
	/** The Hindsight bank the writer's memories live in. */
	bank: string;
	/** The idempotency key the write was recorded under. */
	dedupe_key: string;
	/** The anchor period (hourly) that covers `event_hash`, or null while unanchored. */
	anchor_period: string | null;
}

/** Where receipts are kept. `insert` leaves an existing row under (bank, dedupe_key) untouched, so a racing repeat writes nothing. */
export interface MemoryReceiptStore {
	find(bank: string, dedupeKey: string): Promise<MemoryReceipt | null>;
	insert(receipt: MemoryReceipt): Promise<void>;
	/** Compensation for a write whose receipt insert missed its deadline yet later landed: delete the row so the log holds no orphan whose left-join yields entry_id null. */
	delete?(bank: string, dedupeKey: string): Promise<void>;
}

/** The receipt wiring the governance gate is handed. Absent or `enabled: false` means no store call. */
export interface MemoryReceiptWiring {
	/** `SUBSTRATE_MEMORY_RECEIPTS`, already parsed. */
	enabled: boolean;
	store: MemoryReceiptStore;
	/** The bank a writer's memories live in (`bankForSurface` in planes/hindsight.ts). */
	bankFor(writer: string): string;
	/** Cap on each store call. Default `DEFAULT_RECEIPT_DEADLINE_MS`. */
	deadlineMs?: number;
}

export const DEFAULT_RECEIPT_DEADLINE_MS = 2_000;

/**
 * The bank a writer's receipts are keyed under: its hindsight bank when hindsight is configured, else the writer's name. The
 * writer (`MemoryReceiptWiring.bankFor`) and the verifier both call this, so a receipt and its check name the same bank.
 */
export function receiptBankFor(hindsight: HindsightConfig | null, writer: string): string {
	return hindsight === null ? writer : bankForSurface(hindsight, writer);
}

/**
 * What {@link recordAcceptedReceipt} did. `off` is the flag, `skipped` is a write that is not accepted and verified,
 * `failed` is a store error or deadline; the gate fails closed on it, answering the write denied (`receipt.failed`).
 */
export type RecordReceiptOutcome = "off" | "skipped" | "recorded" | "already-recorded" | "failed";

/**
 * Record the receipt of one accepted, verified write. Never throws: a store error or a missed deadline is `failed`,
 * and the gate then answers the write denied. A repeat of a recorded (bank, dedupe_key) is `already-recorded` and inserts nothing.
 */
export async function recordAcceptedReceipt(
	wiring: MemoryReceiptWiring | undefined,
	result: MemoryWriteResult,
): Promise<RecordReceiptOutcome> {
	if (wiring === undefined || !wiring.enabled) return "off";
	if (result.outcome !== "accepted" || !result.verified_persisted || result.entry === undefined) return "skipped";
	const receipt: MemoryReceipt = {
		event_hash: result.entry.entry_hash,
		bank: wiring.bankFor(result.writer),
		dedupe_key: result.idempotency_key,
		anchor_period: null,
	};
	const deadlineMs = wiring.deadlineMs ?? DEFAULT_RECEIPT_DEADLINE_MS;
	let insertPromise: Promise<void> | null = null;
	let insertSettled = false;
	let insertOk = false;
	try {
		const existing = await within(deadlineMs, wiring.store.find(receipt.bank, receipt.dedupe_key));
		if (existing !== null) return "already-recorded";
		insertPromise = wiring.store.insert(receipt);
		insertPromise.then(
			() => {
				insertOk = true;
				insertSettled = true;
			},
			() => {
				insertSettled = true;
			},
		);
		await within(deadlineMs, insertPromise);
		return "recorded";
	} catch {
		if (insertPromise !== null) {
			await within(deadlineMs, insertPromise.catch(() => undefined)).catch(() => undefined);
			// Delete only a known-settled insert whose row still names our hash: a
			// still-pending insert would land after the delete (orphan), an errored
			// insert wrote nothing, and a concurrent good receipt must survive.
			if (insertSettled && insertOk && wiring.store.delete !== undefined) {
				try {
					const row = await within(deadlineMs, wiring.store.find(receipt.bank, receipt.dedupe_key));
					if (row !== null && row.event_hash === receipt.event_hash) {
						await within(deadlineMs, wiring.store.delete(receipt.bank, receipt.dedupe_key).catch(() => undefined)).catch(() => undefined);
					}
				} catch {
					// Best-effort compensation: the outcome is already `failed`.
				}
			}
		}
		return "failed";
	}
}

/** The chain's record of one write, as the verifier reads it: the hash it holds and the period that anchors it, if any. */
export interface ReceiptChainEntry {
	event_hash: string;
	anchor_period: string | null;
}

/** The chain side of verification. Null means the chain holds no write under (bank, dedupe_key). */
export interface ReceiptChain {
	entryFor(bank: string, dedupeKey: string): Promise<ReceiptChainEntry | null>;
}

/** One event's anchor commitment: the hourly root, the event count it commits to, and the inclusion proof. Null when none exists. */
export interface ReceiptCommitment {
	rootHex: string;
	count: number;
	proof: MerkleProofHex;
}

export interface ReceiptAnchors {
	commitmentFor(eventHash: string, period: string): Promise<ReceiptCommitment | null>;
}

export interface VerifyReceiptDeps {
	chain: ReceiptChain;
	anchors: ReceiptAnchors;
	/** Cap on each dependency call. Default `DEFAULT_RECEIPT_DEADLINE_MS`. A timeout throws: the caller reports the receipt unverified. */
	deadlineMs?: number;
}

/**
 * Why a receipt does not verify. `chain-broken`: the chain holds no write under the receipt's bank and key.
 * `hash-mismatch`: the chain holds that write under a different hash. `proof-invalid`: the anchor claim does not hold,
 * either because the anchor period differs from the chain's, or the Merkle inclusion proof does not verify.
 */
export const RECEIPT_FAILURES = ["hash-mismatch", "chain-broken", "proof-invalid"] as const;
export type ReceiptFailure = (typeof RECEIPT_FAILURES)[number];

export type ReceiptVerdict = { ok: true } | { ok: false; reason: ReceiptFailure };

/**
 * Check a receipt against the chain, then, if it is anchored, against the Merkle root. Checks run in a fixed order:
 * the chain's write under (bank, dedupe_key), then its hash, then its anchor period, then the inclusion proof. Every
 * receipt field is compared, so altering any one of them yields a named failure.
 */
export async function verifyReceipt(receipt: MemoryReceipt, deps: VerifyReceiptDeps): Promise<ReceiptVerdict> {
	const deadlineMs = deps.deadlineMs ?? DEFAULT_RECEIPT_DEADLINE_MS;
	const stored = await within(deadlineMs, deps.chain.entryFor(receipt.bank, receipt.dedupe_key));
	if (stored === null) return { ok: false, reason: "chain-broken" };
	if (stored.event_hash !== receipt.event_hash) return { ok: false, reason: "hash-mismatch" };
	if (stored.anchor_period !== receipt.anchor_period) return { ok: false, reason: "proof-invalid" };
	if (receipt.anchor_period === null) return { ok: true };
	const commitment = await within(deadlineMs, deps.anchors.commitmentFor(receipt.event_hash, receipt.anchor_period));
	if (commitment === null) return { ok: false, reason: "proof-invalid" };
	try {
		const included = verifyMerkleProofAgainstCommitment(receipt.event_hash, commitment.proof, {
			rootHex: commitment.rootHex,
			count: commitment.count,
		});
		return included ? { ok: true } : { ok: false, reason: "proof-invalid" };
	} catch {
		// A malformed commitment (non-hex root, impossible count) is a proof that does not verify, not a fault in the verifier.
		return { ok: false, reason: "proof-invalid" };
	}
}

/** Reject if `work` has not settled within `ms`. The timer is cleared on settle, so a fast store leaves nothing pending. */
function within<T>(ms: number, work: Promise<T>): Promise<T> {
	const { promise, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(() => reject(new Error(`memory receipts: a dependency did not answer within ${ms} ms`)), ms);
	return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}
