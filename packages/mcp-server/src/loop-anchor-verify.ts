/**
 * GSPL loop anchor verification (Phase 5, unit U2): prove-in/prove-out of one
 * leaf against an anchored gate batch, the one-line ship citation, and the
 * reset-aware chain-verdict mapping.
 *
 * Pure: no network, no clock, no environment. The batch is only ids, hashes
 * and counts (leaves are 64-hex event hashes, `rootHex` is the 64-hex
 * anchored root); no content is recorded, logged or returned.
 *
 * The Merkle work is the ledger's own (`@substrate/ledger`): the proof for a
 * leaf is `merkleProofHex` and it is checked with
 * `verifyMerkleProofAgainstCommitment`, which binds the proof size to the
 * batch count. The root alone does not authenticate the tree size (see
 * `packages/ledger/src/merkle-proof.ts`), so the count binding is what makes
 * the proof's `size` trustworthy here.
 *
 * Chain verdicts come from `packages/ledger/src/devnet-reset.ts`
 * (`CHAIN_VERDICTS`). In the loop a non-`ok` verdict is never tampering and
 * never an error: `reset-suspected` goes to the re-anchor runbook and both
 * `chain-unreachable` and `signature-missing` stay in the backlog (see
 * `docs/runbooks/loop-reanchor.md`).
 */
import {
	type ChainVerdict,
	type MerkleProofHex,
	merkleProofHex,
	verifyMerkleProofAgainstCommitment,
} from "@substrate/ledger";

/** One anchored gate batch: the 64-hex leaves in ingest order and the anchored root. Counts only. */
export interface AnchorBatch {
	/** The 64-hex event hashes in ingest order. Never empty for an anchored batch. */
	leaves: readonly string[];
	/** The 64-hex anchored Merkle root. */
	rootHex: string;
}

/** The result of `proveInBatch`: whether the leaf proved in, and the proof (null when the leaf is not in the batch). */
export interface ProveInResult {
	/** Whether `proof` proves the leaf is inside the batch's tree. */
	inBatch: boolean;
	/** The inclusion proof when the leaf is in the batch, null when it is absent. */
	proof: MerkleProofHex | null;
}

/** The result of `proveOutBatch`: the same as prove-in, plus why the leaf is not in when it proved out. */
export interface ProveOutResult {
	/** Whether the leaf is in the batch. False is the proved-out outcome. */
	inBatch: boolean;
	/** The inclusion proof when the leaf is in the batch, null when it is absent. */
	proof: MerkleProofHex | null;
	/** Why the leaf is not in the batch; null when it proved in. */
	reason: string | null;
}

function prove(leaf: string, batch: AnchorBatch): { index: number; proof: MerkleProofHex | null; inBatch: boolean } {
	const index = batch.leaves.indexOf(leaf);
	if (index === -1) return { index, proof: null, inBatch: false };
	const proof = merkleProofHex(batch.leaves, index);
	const inBatch = verifyMerkleProofAgainstCommitment(leaf, proof, {
		rootHex: batch.rootHex,
		count: batch.leaves.length,
	});
	return { index, proof, inBatch };
}

/**
 * Prove that `leaf` (one 64-hex event hash) is inside `batch`: generate the
 * inclusion proof and verify it against the batch's anchored root and count.
 * A leaf absent from the batch returns `{ inBatch: false, proof: null }`, and
 * a leaf whose proof does not verify returns `inBatch: false` with the proof
 * it failed on. Never throws for an absent leaf.
 */
export function proveInBatch(leaf: string, batch: AnchorBatch): ProveInResult {
	const { proof, inBatch } = prove(leaf, batch);
	return { inBatch, proof };
}

/**
 * Prove that `leaf` is outside `batch`. When the leaf is absent from the
 * batch this returns `inBatch: false` with a reason; when it is present and
 * verifies it returns `inBatch: true` with no reason. Never throws for an
 * absent leaf.
 */
export function proveOutBatch(leaf: string, batch: AnchorBatch): ProveOutResult {
	const { proof, inBatch } = prove(leaf, batch);
	if (inBatch) return { inBatch, proof, reason: null };
	if (proof === null) return { inBatch: false, proof: null, reason: "leaf not in batch" };
	return { inBatch: false, proof, reason: "proof does not verify against the anchored root" };
}

/** The inputs of one ship citation: ids and hashes only, no content. */
export interface ShipCitationInput {
	/** The graph the batch belongs to. Accepted, but not part of the citation text. */
	graphId: string;
	/** The gate the batch was anchored at. */
	gate: string;
	/** The anchor signature. */
	signature: string;
	/** The chain verdict. */
	verdict: string;
}

/** The one-line ship citation: `anchor <signature> gate <gate> verdict <verdict>`. */
export interface ShipCitation {
	/** The citation text, a single line. */
	text: string;
}

/**
 * The brief one-line ship citation for an anchored batch:
 * `anchor <signature> gate <gate> verdict <verdict>`. The `graphId` is
 * accepted for context and is not part of the text.
 */
export function shipCitation(input: ShipCitationInput): ShipCitation {
	return { text: `anchor ${input.signature} gate ${input.gate} verdict ${input.verdict}` };
}

/** What the loop does with one chain verdict. Never `error`, never tampering. */
export type ChainVerdictAction = "ok" | "reanchor-runbook" | "backlog";

/** The loop action for one chain verdict, with the verdict names from `CHAIN_VERDICTS`. */
export interface ChainVerdictMapping {
	/** What the loop does with this verdict. */
	action: ChainVerdictAction;
}

/**
 * Map one `ChainVerdict` onto the loop's action: `ok` is `ok`,
 * `reset-suspected` goes to the re-anchor runbook, and `chain-unreachable`
 * and `signature-missing` both stay in the backlog. A non-`ok` verdict is
 * unverified, never tampering and never an error.
 */
export function mapChainVerdict(verdict: ChainVerdict): ChainVerdictMapping {
	switch (verdict) {
		case "ok":
			return { action: "ok" };
		case "reset-suspected":
			return { action: "reanchor-runbook" };
		case "chain-unreachable":
			return { action: "backlog" };
		case "signature-missing":
			return { action: "backlog" };
	}
	return { action: "backlog" };
}
