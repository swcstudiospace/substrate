/**
 * GSPL loop anchor economics (Phase 5, unit U3): anchor lag and the backlog
 * alarm, plus the devnet cost echo.
 *
 * Pure: no network, no clock of its own (`nowMs` is a parameter), no
 * environment. The verdict names this module reasons about come from
 * `packages/ledger/src/devnet-reset.ts`: `reset-suspected` means the cluster
 * that answered is not the expected one, and `chain-unreachable` means the
 * question could not be asked at all. Neither is an error and neither is
 * tampering; both leave the batch in the backlog (see
 * `docs/runbooks/loop-reanchor.md`).
 *
 * The defaults are the q3 ones: a lag SLO of 1 hour and an alarm over 10
 * unanchored batches.
 */

/** Default lag SLO: one hour, in milliseconds. */
export const ANCHOR_LAG_SLO_MS = 3_600_000;

/** Default backlog alarm limit: over 10 unanchored batches, in batches. */
export const ANCHOR_BACKLOG_LIMIT = 10;

export interface AnchorLagInput {
	/** When the batch was gated and became ready to anchor, epoch ms. */
	gateAtMs: number;
	/** When the batch was anchored, epoch ms. */
	anchoredAtMs: number;
}

/**
 * How long anchoring took for one batch: `anchoredAtMs - gateAtMs`, in
 * milliseconds. Exact arithmetic; a batch anchored before it was gated has a
 * negative lag, which the caller reads as clock skew, not as zero.
 */
export function anchorLag(input: AnchorLagInput): number {
	return input.anchoredAtMs - input.gateAtMs;
}

export interface PendingBatch {
	/** When the batch was enqueued for anchoring, epoch ms. */
	enqueuedAtMs: number;
}

export interface AnchorBacklog {
	/** How many batches are pending. */
	count: number;
	/** Age of the oldest pending batch at `nowMs`, in milliseconds; 0 when none are pending. */
	oldestAgeMs: number;
	/** Whether the backlog breached the SLO or the batch limit. */
	alarmed: boolean;
}

/**
 * Tot up the pending batches at `nowMs` and say whether the backlog alarmed.
 * Alarmed when the oldest batch is older than `sloMs` (default 1 hour) OR
 * there are more than `batchLimit` pending batches (default 10). An empty
 * backlog is quiet: count 0, oldest age 0, not alarmed.
 */
export function anchorBacklogAlarm(
	pending: readonly PendingBatch[],
	nowMs: number,
	sloMs: number = ANCHOR_LAG_SLO_MS,
	batchLimit: number = ANCHOR_BACKLOG_LIMIT,
): AnchorBacklog {
	const count = pending.length;
	let oldestAgeMs = 0;
	for (const batch of pending) {
		const ageMs = nowMs - batch.enqueuedAtMs;
		if (ageMs > oldestAgeMs) oldestAgeMs = ageMs;
	}
	return { count, oldestAgeMs, alarmed: oldestAgeMs > sloMs || count > batchLimit };
}

export interface AnchorCostInput {
	/** Observed anchor latency, in milliseconds. */
	latencyMs: number;
	/** Whether the anchor attempt was rate limited. */
	rateLimited: boolean;
}

export interface AnchorCost {
	latencyMs: number;
	rateLimited: boolean;
}

/**
 * The devnet cost of one anchor attempt, echoed back: devnet cost is the
 * latency plus the rate limits. A fresh object, so callers may annotate the
 * result without mutating the input.
 */
export function anchorCost(input: AnchorCostInput): AnchorCost {
	return { latencyMs: input.latencyMs, rateLimited: input.rateLimited };
}
