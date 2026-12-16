/**
 * MF17: Merkle inclusion provenance for recall items.
 *
 * An item whose event is anchored carries `provenance.anchor = {period, root, proof, tx}`: the hour
 * the event sits in, the hourly RFC 6962 root the anchor job committed to, an audit path from the
 * event's hash to that root, and the devnet transaction that carried the root. The proof is built
 * from the hour's own leaf hashes with `merkleProofHex`, and it is checked against the anchors row
 * with `verifyMerkleProofAgainstCommitment` before it is returned, so a proof that does not reproduce
 * the committed root and count is never attached. Every other case is `anchor: "pending"` with no
 * proof: the hour has no anchors row yet, the event is not among the hour's leaves, the leaves do not
 * reproduce the row, a read failed, or a read missed its deadline.
 *
 * The event's hour is `hourStart(sequence)`, where `sequence` is the event's ledger ingest instant in
 * epoch milliseconds: the key the anchor job buckets events on. Items without a valid event hash and
 * sequence are returned unchanged.
 *
 * An hour whose row exists and whose stored leaves do not reproduce the committed root is `failed`, not `pending`: the
 * store disagrees with the anchor, so the event is not vouched for, and the reason is visible.
 *
 * Pure over two injected ports (the anchors row and the hour's leaf hashes). Nothing here sends a
 * transaction or reads the environment. A lookup that throws or misses its deadline is `pending`,
 * never an error: recall stays fail-open. {@link anchorPortsOver} adapts the existing Greptime reads to these ports.
 *
 * What "anchored" means here: the anchors row exists and its root and count are reproduced by the
 * event's own leaves. The transaction is the row's `tx_sig`; it is not re-read from the cluster here.
 */
import { hourIso, hourStart, merkleProofHex, merkleRootHex, parseMemo, verifyMerkleProofAgainstCommitment, type MerkleProofHex } from "@substrate/ledger";
import type { AnchorRow, GreptimeClient } from "./greptime.ts";
import { DEFAULT_MAX_LEAVES } from "./checkpoint-verify.ts";

/** Longest one hour's anchor lookup (its row read and its leaf read together) may take before the item is `pending`. */
export const ANCHOR_LOOKUP_DEADLINE_MS = 2_000;

const HASH_RE = /^[0-9a-f]{64}$/;
const SIGNATURE_RE = /^[1-9A-HJ-NP-Za-km-z]{32,100}$/;

/** A verified anchored proof: the hour, its root, the inclusion path and the transaction that carried the root. */
export interface AnchorProof {
	/** ISO start of the anchored hour (the anchors row's `period_start`). */
	period: string;
	/** The hour's RFC 6962 root, 64 lowercase hex. */
	root: string;
	/** Inclusion proof of the event's hash against `root`, bound to the hour's event count. */
	proof: MerkleProofHex;
	/** The devnet transaction signature the anchors row names. */
	tx: string;
}

/**
 * Recall provenance. `anchor` is `pending` for an event not (yet) anchored, `failed` when the hour's stored leaves do not reproduce
 * the committed root, and absent when the event is unknown.
 */
export interface RecallProvenance {
	anchor?: AnchorProof | "pending" | "failed";
}

/** The fields an item needs for an anchor lookup. `sequence` is the event's ingest instant in epoch milliseconds. */
export interface AnchorableItem {
	eventHash?: string;
	sequence?: number;
	provenance?: RecallProvenance;
}

/** The two reads a lookup makes, both injected: the anchors row of an hour, and the hour's leaf hashes. */
export interface AnchorProvenancePorts {
	/** The anchors row for the hour starting at `periodStartMs`, or null when the hour has none. */
	readAnchorRow(periodStartMs: number): Promise<AnchorRow | null>;
	/** The event hashes of the hour starting at `periodStartMs`, in ingest order, at most `limit`. */
	listHourLeafHashes(periodStartMs: number, limit: number): Promise<readonly string[]>;
	/** The devnet memo for the hour's anchor transaction, or null when unreadable. Optional: absent skips the memo check. */
	readMemo?(txSig: string): Promise<string | null>;
}

export interface AttachAnchorProvenanceDeps extends AnchorProvenancePorts {
	/** Bound on one hour's lookup; defaults to {@link ANCHOR_LOOKUP_DEADLINE_MS}. */
	deadlineMs?: number;
}

/**
 * An hour whose anchors row checks out and whose leaves are read. Null means the hour is `pending` for every item in it. `reproduces`
 * is false when the leaves do not hash to the row's root and count; every item in such an hour is `failed`.
 */
interface AnchoredHour {
	period: string;
	root: string;
	tx: string;
	leaves: readonly string[];
	reproduces: boolean;
}

/** The two reads the existing Greptime store offers an anchor lookup: an hour's anchors row and its leaves. */
export type AnchorLedgerReads = Pick<GreptimeClient, "anchorForPeriod" | "hourLeaves">;

/** The anchor ports over the existing Greptime reads: the row (`anchorForPeriod`) and the first `limit` leaves of the hour (`hourLeaves`). */
export function anchorPortsOver(ledger: AnchorLedgerReads, readMemo?: (txSig: string) => Promise<string | null>): AnchorProvenancePorts {
	return {
		readAnchorRow: (periodStartMs) => ledger.anchorForPeriod(periodStartMs),
		listHourLeafHashes: async (periodStartMs, limit) => (await ledger.hourLeaves(periodStartMs)).slice(0, limit).map((leaf) => leaf.hash),
		...(readMemo === undefined ? {} : { readMemo }),
	};
}

/** Rejects when `work` has not settled inside `ms`; the timer is cleared on every exit. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
	const expired = Promise.withResolvers<never>();
	const timer = setTimeout(() => expired.reject(new Error(`anchor lookup deadline of ${ms} ms exceeded`)), ms);
	return Promise.race([work, expired.promise]).finally(() => clearTimeout(timer));
}

function isKnown(item: AnchorableItem): item is AnchorableItem & { eventHash: string; sequence: number } {
	return typeof item.eventHash === "string" && HASH_RE.test(item.eventHash) && typeof item.sequence === "number" && Number.isSafeInteger(item.sequence) && item.sequence >= 0;
}

/** Reads the hour's row and, only when the row exists and is well-formed, its leaves. Never throws. */
async function loadHour(ports: AnchorProvenancePorts, periodStartMs: number): Promise<AnchoredHour | null> {
	try {
		const row = await ports.readAnchorRow(periodStartMs);
		if (row === null) return null;
		if (Date.parse(row.period_start) !== periodStartMs) return null;
		if (!Number.isSafeInteger(row.event_count) || row.event_count < 1 || row.event_count > DEFAULT_MAX_LEAVES) return null;
		if (!SIGNATURE_RE.test(row.tx_sig)) return null;
		const leaves = await ports.listHourLeafHashes(periodStartMs, row.event_count);
		if (leaves.length !== row.event_count) return null;
		// The Greptime leaves alone do not vouch for an hour: a rewritten row+leaves for an old hour would verify. Also check the devnet memo when a memo port is wired.
		const leavesOk = rootReproduced(leaves, row.root, row.event_count);
		if (!leavesOk) return { period: hourIso(periodStartMs), root: row.root, tx: row.tx_sig, leaves, reproduces: false };
		if (ports.readMemo !== undefined) {
			const memo = await ports.readMemo(row.tx_sig);
			const parsed = memo === null ? null : parseMemo(memo);
			if (parsed === null || parsed.rootHex !== row.root || parsed.periodStartMs !== periodStartMs) {
				return { period: hourIso(periodStartMs), root: row.root, tx: row.tx_sig, leaves, reproduces: false };
			}
		}
		return { period: hourIso(periodStartMs), root: row.root, tx: row.tx_sig, leaves, reproduces: true };
	} catch {
		return null;
	}
}

/** Whether the full leaf set folds to `root` over `count` leaves. */
function rootReproduced(leaves: readonly string[], root: string, count: number): boolean {
	if (leaves.length !== count) return false;
	try {
		return merkleRootHex(leaves) === root;
	} catch {
		return false;
	}
}

/** The anchor for one item: `pending` when it is not in the hour, `failed` when the hour's leaves do not reproduce its root. */
function anchorFor(hour: AnchoredHour | null, eventHash: string): AnchorProof | "pending" | "failed" {
	if (hour === null) return "pending";
	if (!hour.reproduces) return "failed";
	const index = hour.leaves.indexOf(eventHash);
	if (index === -1) return "pending";
	try {
		const proof = merkleProofHex(hour.leaves, index);
		const count = hour.leaves.length;
		if (!verifyMerkleProofAgainstCommitment(eventHash, proof, { rootHex: hour.root, count })) return "failed";
		return { period: hour.period, root: hour.root, proof, tx: hour.tx };
	} catch {
		return "failed";
	}
}

/**
 * Attaches `provenance.anchor` to every item whose event hash and sequence are known. Each hour is
 * read once per call, however many items it holds, and each read is bounded by `deadlineMs`.
 *
 * Returns the same array when `items` is empty. Otherwise returns a new array; an item with a known
 * event is copied with its provenance set, and any other item is returned as it was given.
 */
export async function attachAnchorProvenance<T extends AnchorableItem>(items: readonly T[], deps: AttachAnchorProvenanceDeps): Promise<readonly T[]> {
	if (items.length === 0) return items;
	const deadlineMs = deps.deadlineMs ?? ANCHOR_LOOKUP_DEADLINE_MS;
	const hours = new Map<number, Promise<AnchoredHour | null>>();
	const hourFor = (periodStartMs: number): Promise<AnchoredHour | null> => {
		let pending = hours.get(periodStartMs);
		if (pending === undefined) {
			pending = within(loadHour(deps, periodStartMs), deadlineMs).catch(() => null);
			hours.set(periodStartMs, pending);
		}
		return pending;
	};

	const out: T[] = [];
	for (const item of items) {
		if (!isKnown(item)) {
			out.push(item);
			continue;
		}
		const hour = await hourFor(hourStart(item.sequence));
		const anchor = anchorFor(hour, item.eventHash);
		out.push({ ...item, provenance: { ...item.provenance, anchor } });
	}
	return out;
}
