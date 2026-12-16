/**
 * MF21 read-only receipt verifier (v1.17 phase 115): the `memory_receipt_verify` tool.
 *
 * A receipt (`memory-receipts.ts`) names the bank, the dedupe key and the event hash of one accepted write. This module answers
 * whether that receipt still holds: the memory entry it names must exist, its ledger write (`memory_writes`) must point at it,
 * the bank must be the one the writer's memories live in (`receiptBankFor`, the function the writer uses), and the entry's content
 * must still recompute to the receipt's event hash. Nothing is written. The anchor inclusion of the event is not re-checked here:
 * that is `memory_verify`'s job.
 *
 * Two input forms, one of them required:
 * - `receipt_id`: the receipt's event hash (64 lowercase hex). Two readable receipts naming one hash are ambiguous and fail closed.
 * - `memory_id`: a memory entry, resolved to the receipt recorded under its idempotency key.
 *
 * Existence: an entry the caller may not read answers `not_found`, the same answer an unknown id gets. The `memory_id` path decides
 * the grant from the entry row before it reads any receipt or ledger write.
 *
 * Residual gap (open item at closeout): an unresolved receipt, meaning a missing ledger write or a missing entry, answers `not_found`
 * for every caller. This is by design: the grant is decided from the entry's scope and repo, and an unresolved receipt has no entry to
 * decide from, so no grant input exists for it. It is not a grant rule. The tool therefore does not report that integrity failure to
 * any caller, including the writer. The `receipt_id` reads of the ledger write and entry happen before that decision.
 *
 * The answer is exactly one of `verified`, `failed` (with a `reason`), `not_found`, or `unavailable`. `unavailable` is returned
 * when no receipt store is wired (flag `SUBSTRATE_MEMORY_RECEIPTS` off, or no index); it is never a fabricated verdict.
 *
 * Pure over its injected ports: it reads the store through them and writes nothing.
 */
import { contentOf, matchEntryHash } from "./memory-record.ts";
import { receiptBankFor, type MemoryReceipt, type MemoryReceiptStore } from "./memory-receipts.ts";
import type { MemoryReceiptLog } from "./memory-receipts-store.ts";
import type { HindsightConfig } from "./planes/hindsight.ts";
import type { MemoryEntry } from "./types.ts";

/** The ledger write under a dedupe key, as `memory_writes` holds it. `entry_id` is null while the write is still in flight. */
export interface LedgerWrite {
	entry_id: string | null;
	entry_hash: string;
}

export interface ReceiptVerifyPorts {
	/** The receipt table: a receipt under (bank, dedupe key), and the receipts naming one event hash. */
	receipts: MemoryReceiptStore & Pick<MemoryReceiptLog, "findByEventHash">;
	/** The ledger write recorded under a dedupe key, or null when there is none. */
	writeFor(dedupeKey: string): Promise<LedgerWrite | null>;
	/** The memory entry with this id, or null. */
	readEntry(id: string): Promise<MemoryEntry | null>;
	/** The hindsight config the writer's bank is derived from; null when hindsight is not configured. */
	hindsight: HindsightConfig | null;
	/** Whether the caller may read this entry. An entry it may not read answers as absent, as `memory_verify` answers it. Absent grants all. */
	canRead?(entry: MemoryEntry): boolean;
}

export type ReceiptVerifyInput = { receipt_id: string } | { memory_id: string };

/**
 * Why a receipt does not verify. `chain-broken`: no ledger write under the receipt's key, or the write names another entry.
 * `bank-mismatch`: the receipt sits under a bank the writer's memories do not live in. `hash-mismatch`: the stored hash of the
 * entry or of the ledger write differs from the receipt. `digest-mismatch`: the entry's content no longer recomputes to the
 * receipt's hash. `ambiguous-receipt`: the event hash names more than one receipt.
 */
export const RECEIPT_VERIFY_FAILURES = ["chain-broken", "bank-mismatch", "hash-mismatch", "digest-mismatch", "ambiguous-receipt"] as const;
export type ReceiptVerifyFailure = (typeof RECEIPT_VERIFY_FAILURES)[number];

export type MemoryReceiptVerifyResult =
	| { state: "verified"; event_hash: string; bank: string; dedupe_key: string; entry_id: string; anchor_period: string | null }
	| { state: "failed"; reason: ReceiptVerifyFailure }
	| { state: "not_found" }
	| { state: "unavailable"; reason: string };

export const RECEIPT_STORE_NOT_WIRED =
	"memory receipts are not available: SUBSTRATE_MEMORY_RECEIPTS is off or no memory index is configured, so no receipt store is read";

/** Whether `entry`'s content recomputes to `eventHash` under the gate's own hash (`memory-record.ts`, v1 or v2). */
export function entryDigestMatches(entry: MemoryEntry, eventHash: string): boolean {
	return matchEntryHash(contentOf(entry), entry.writer, eventHash) !== null;
}

export async function verifyMemoryReceipt(input: ReceiptVerifyInput, ports: ReceiptVerifyPorts | undefined): Promise<MemoryReceiptVerifyResult> {
	if (ports === undefined) return { state: "unavailable", reason: RECEIPT_STORE_NOT_WIRED };
	try {
		if ("memory_id" in input) return await verifyByMemory(input.memory_id, ports);
		return await verifyByReceipt(input.receipt_id, ports);
	} catch (cause) {
		return { state: "unavailable", reason: `receipt verification unavailable: ${(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}` };
	}
}

async function verifyByMemory(memoryId: string, ports: ReceiptVerifyPorts): Promise<MemoryReceiptVerifyResult> {
	const entry = await ports.readEntry(memoryId);
	const key = entry?.idempotency_key;
	if (entry === null || key === undefined || key === "" || ports.canRead?.(entry) === false) return { state: "not_found" };
	const receipt = await ports.receipts.find(receiptBankFor(ports.hindsight, entry.writer), key);
	// A ledger write under this key with no receipt is the recorded gap of an accept whose receipt never landed: it is
	// indistinguishable from "never written" only to a caller that ignores the ledger write, so name it `chain-broken`.
	if (receipt === null) return (await ports.writeFor(key)) === null ? { state: "not_found" } : { state: "failed", reason: "chain-broken" };
	return judge(receipt, entry, await ports.writeFor(key), ports);
}

/**
 * A receipt names no repository of its own: its entry, read through its ledger write, does. So each match is resolved and its grant
 * checked before any verdict is given. A match whose entry cannot be resolved, or that the caller may not read, answers `not_found`,
 * exactly as an unknown hash does, so a denied caller learns nothing about the receipt. Only the ledger reads that name the entry
 * happen before the grant decision; no verdict is computed before it.
 */
async function verifyByReceipt(eventHash: string, ports: ReceiptVerifyPorts): Promise<MemoryReceiptVerifyResult> {
	const matches = await ports.receipts.findByEventHash(eventHash);
	if (matches.length === 0) return { state: "not_found" };
	const resolved: Array<{ receipt: MemoryReceipt; entry: MemoryEntry; write: LedgerWrite }> = [];
	for (const receipt of matches) {
		const write = await ports.writeFor(receipt.dedupe_key);
		const entryId = write?.entry_id ?? null;
		const entry = entryId === null ? null : await ports.readEntry(entryId);
		// Event hashes are content-derived, so an unrelated receipt for the same content under another key must not
		// poison this lookup: only matches that resolve to a readable entry are judged; the rest are skipped.
		if (write === null || entry === null || ports.canRead?.(entry) === false) continue;
		resolved.push({ receipt, entry, write });
	}
	if (resolved.length === 0) return { state: "not_found" };
	if (resolved.length === 1) {
		const only = resolved[0];
		if (only === undefined) return { state: "not_found" };
		return judge(only.receipt, only.entry, only.write, ports);
	}
	const verdicts = resolved.map(({ receipt, entry, write }) => judge(receipt, entry, write, ports));
	const verified = verdicts.find((verdict) => verdict.state === "verified");
	if (verified !== undefined) return verified;
	if (verdicts.every((verdict) => verdict.state === "failed")) return { state: "failed", reason: "ambiguous-receipt" };
	return { state: "failed", reason: "ambiguous-receipt" };
}

/** The checks, in a fixed order; the first that fails names the reason. */
function judge(receipt: MemoryReceipt, entry: MemoryEntry, write: LedgerWrite | null, ports: ReceiptVerifyPorts): MemoryReceiptVerifyResult {
	if (write === null || write.entry_id !== entry.id) return { state: "failed", reason: "chain-broken" };
	if (receiptBankFor(ports.hindsight, entry.writer) !== receipt.bank) return { state: "failed", reason: "bank-mismatch" };
	if (write.entry_hash !== receipt.event_hash || entry.entry_hash !== receipt.event_hash) return { state: "failed", reason: "hash-mismatch" };
	if (!entryDigestMatches(entry, receipt.event_hash)) return { state: "failed", reason: "digest-mismatch" };
	return {
		state: "verified",
		event_hash: receipt.event_hash,
		bank: receipt.bank,
		dedupe_key: receipt.dedupe_key,
		entry_id: entry.id,
		anchor_period: receipt.anchor_period,
	};
}
