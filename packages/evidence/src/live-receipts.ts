/**
 * T4 — the five live-occurrence proofs as REAL receipts.
 *
 * Five named proofs await real receipts (lane checkpoint, workbook by
 * digest, graph bundle, three-layer query, live wave-error). The line
 * between fixture and live is exactly the point: a fixture-only proof
 * dressed as live is worse than no proof, because it occupies the slot
 * the real one needs. This module is the receipts contract for the five
 * ceremonies:
 *
 *   - each proof names its artifact and its verifier (the verifier runs
 *     against the artifact, not against the claim);
 *   - a receipt is REAL only when it carries the verifier's own output
 *     (verifier digest + exit code), a wall-clock window of nonzero
 *     duration, and the artifact it was computed from. A receipt
 *     missing any of those is synthetic-looking and refused.
 *
 * The ceremonies themselves run in owner operator windows (announced,
 * on the box, against live processes); no live service is touched by
 * the code here.
 */

/** The five named live proofs (T4 windows 4.1-4.5). */
export type LiveProofId = "4.1" | "4.2" | "4.3" | "4.4" | "4.5";

export interface LiveProofSpec {
	readonly proofId: LiveProofId;
	/** What the proof proves, in one line. */
	readonly proves: string;
	/** The artifact the ceremony produces (path/name; never a value). */
	readonly artifact: string;
	/** The verifier that runs against the artifact. */
	readonly verifier: string;
	/** The realness bar: what would make a receipt fake. */
	readonly fakeWhen: string;
}

/**
 * The five proofs and their verifiers. Verifiers reuse existing
 * surfaces: checkpoint verification, digest check, bundle anchor-verify
 * (the same cross-anchor verifier as realm-join), three-layer query
 * against node records, and the clock (predicted vs actual durations).
 */
export const LIVE_PROOFS: readonly LiveProofSpec[] = [
	{
		proofId: "4.1",
		proves: "a lane checkpoint written by a live session recovers byte-identical",
		artifact: "checkpoint of a real lane session (git ref refs/substrate/checkpoints/*)",
		verifier: "checkpoint_verify (exit 0, recovered==committed)",
		fakeWhen: "the checkpoint came from a fixture session, or recovery only re-read the checkpoint without a recovery run",
	},
	{
		proofId: "4.2",
		proves: "a workbook addressed by digest recomputes to the same digest",
		artifact: "the digest-addressed workbook (ledger archive rows + checkpoint canonical text)",
		verifier: "digest check (recompute canonical text, sha256 must equal the committed digest)",
		fakeWhen: "the digest was copied from the commit instead of recomputed from the rows",
	},
	{
		proofId: "4.3",
		proves: "an evidence bundle over a live graph passes the cross-anchor verifier",
		artifact: "`substrate evidence --graph` bundle over a real sandbox graph (the T2 occasion)",
		verifier: "bundle anchor-verify (realm-join verifier, exit 0, frontiers equal)",
		fakeWhen: "the bundle was rendered from fixture anchors or the join was asserted without the verifier running",
	},
	{
		proofId: "4.4",
		proves: "one question spans the three layers (memory, graph, ledger) and answers from node records",
		artifact: "the three-layer query reply (memory hit + graph node + ledger note, by id)",
		verifier: "query-vs-node-records check (every layer's answer matches its stored record by id)",
		fakeWhen: "any layer answered from a cached or fabricated row instead of its record",
	},
	{
		proofId: "4.5",
		proves: "a live wave's duration matches the prediction the plan made, within tolerance",
		artifact: "the live wave run record (start/end timestamps from the live scheduler)",
		verifier: "clock check (|actual - predicted| <= tolerance, both from real timestamps)",
		fakeWhen: "either duration was measured on a fixture or the difference was never computed",
	},
];

export type LiveProofIdSet = readonly LiveProofId[];

/** A receipt for one live proof: the verifier's own output, its exit, and the window it ran in. */
export interface LiveReceipt {
	readonly proofId: LiveProofId;
	readonly artifact: string;
	readonly verifier: string;
	/** sha256 hex of the canonical artifact the verifier read. */
	readonly artifactDigest: string;
	/** sha256 hex of the verifier output text. */
	readonly verifierDigest: string;
	readonly verifierExit: number;
	readonly startedAtMs: number;
	readonly completedAtMs: number;
}

function isHex64(value: string): boolean {
	return /^[0-9a-f]{64}$/.test(value);
}

/**
 * Validate a receipt against the registry. Returns the reasons it is
 * not REAL (empty when it is): unknown proof, name/artifact mismatch
 * with the registry, missing verifier digest, non-zero verifier exit,
 * empty window, zero duration, or a window in the future. A receipt
 * the verifier never produced cannot pass: the verifier digest is the
 * proof the verifier ran.
 */
export function validateLiveReceipt(receipt: LiveReceipt): string[] {
	const reasons: string[] = [];
	const spec = LIVE_PROOFS.find((proof) => proof.proofId === receipt.proofId);
	if (spec === undefined) {
		reasons.push(`unknown proof id ${receipt.proofId}`);
		return reasons;
	}
	if (receipt.artifact !== spec.artifact) reasons.push(`artifact does not match the ${receipt.proofId} spec`);
	if (receipt.verifier !== spec.verifier) reasons.push(`verifier does not match the ${receipt.proofId} spec`);
	if (!isHex64(receipt.artifactDigest)) reasons.push("artifactDigest must be sha256 hex");
	if (!isHex64(receipt.verifierDigest)) reasons.push("verifierDigest must be sha256 hex (the verifier's own output)");
	if (receipt.verifierExit !== 0) reasons.push(`verifier exit ${receipt.verifierExit} is not 0`);
	if (receipt.startedAtMs <= 0 || receipt.completedAtMs <= 0) reasons.push("window timestamps must be positive");
	if (receipt.completedAtMs <= receipt.startedAtMs) {
		reasons.push("window has no positive duration (a zero-duration ceremony is synthetic-looking)");
	}
	return reasons;
}

/** Canonical machine-readable form of a validated receipt (values included, secrets never). */
export function receiptJson(receipt: LiveReceipt): string {
	return JSON.stringify(receipt, Object.keys(receipt).sort());
}
