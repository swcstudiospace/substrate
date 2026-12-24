/**
 * The two-chain verdict (SUBSTRATE_ANCHOR_QUORUM). Pure. A `mismatch` on either chain is a readable chain contradicting the
 * ledger and dominates (the caller passes an unwitnessed chain B `mismatch` beside an `anchored` chain A as `unverified`); otherwise the verdict is `anchored` once `quorum` chains are, `pending` while enough chains may still
 * land, `unverified` while enough chains are merely unreadable, else `unanchored`.
 */
import type { CheckpointVerifyStatus } from "./checkpoint-verify.ts";

export type AnchorQuorum = 1 | 2;

export function combineAnchorVerdicts(solana: CheckpointVerifyStatus, evm: CheckpointVerifyStatus, quorum: AnchorQuorum): CheckpointVerifyStatus {
	const verdicts = [solana, evm];
	if (verdicts.includes("mismatch")) return "mismatch";
	const count = (status: CheckpointVerifyStatus): number => verdicts.filter((verdict) => verdict === status).length;
	const anchored = count("anchored");
	if (anchored >= quorum) return "anchored";
	const reachable = anchored + count("pending");
	if (reachable >= quorum) return "pending";
	return reachable + count("unverified") >= quorum ? "unverified" : "unanchored";
}
