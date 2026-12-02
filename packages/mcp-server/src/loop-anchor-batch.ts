/**
 * GSPL loop anchor batch sizing (Phase 5, unit U3): recommend the next anchor
 * batch size from measured lag, and split pending batches into anchor-now
 * versus wait under the backlog alarm rule.
 *
 * Pure: no network, no clock, no environment. Lag inputs come from
 * `anchorLag` in `loop-anchor-economics.ts`; the alarm threshold reuses
 * `ANCHOR_BACKLOG_LIMIT` so the two modules cannot drift apart.
 *
 * Sizing rule: a lag over 30 minutes halves the pending count toward
 * `minBatch` (drain carefully while anchoring is slow); a lag under 5 minutes
 * doubles it toward `maxBatch` (press while anchoring is fast); otherwise the
 * pending count is suggested as-is. Every outcome is clamped to
 * [`minBatch`, `maxBatch`].
 */

import { ANCHOR_BACKLOG_LIMIT } from "./loop-anchor-economics.ts";

/** Lag below which batch size grows: 5 minutes, in milliseconds. */
export const BATCH_GROW_LAG_MS = 300_000;

/** Lag above which batch size shrinks: 30 minutes, in milliseconds. */
export const BATCH_SHRINK_LAG_MS = 1_800_000;

export interface BatchSizeInput {
	/** Pending batches (the current batch-size signal), as a count. */
	pending: number;
	/** Measured average anchor lag, in milliseconds. */
	avgLagMs: number;
	/** Smallest batch size to recommend. */
	minBatch: number;
	/** Largest batch size to recommend. */
	maxBatch: number;
}

/**
 * Recommend the next batch size. High lag (> 30 min) halves `pending`
 * (floored) toward `minBatch`; low lag (< 5 min) doubles it toward
 * `maxBatch`; any other lag suggests `pending` itself. The result is always
 * clamped to [`minBatch`, `maxBatch`]; inverted bounds are ordered, and a
 * non-finite `pending` falls back to the lower bound, so the result is a
 * finite whole number for finite bounds.
 */
export function recommendBatchSize(input: BatchSizeInput): number {
	const lo = Math.min(input.minBatch, input.maxBatch);
	const hi = Math.max(input.minBatch, input.maxBatch);
	const baseline = Number.isFinite(input.pending) ? Math.floor(input.pending) : lo;
	let suggested: number;
	if (input.avgLagMs > BATCH_SHRINK_LAG_MS) {
		suggested = Math.floor(baseline / 2);
	} else if (input.avgLagMs < BATCH_GROW_LAG_MS) {
		suggested = baseline * 2;
	} else {
		suggested = baseline;
	}
	return Math.min(hi, Math.max(lo, suggested));
}

export interface AnchorBatchPlan {
	/** Batches to anchor now (up to the backlog limit). */
	toAnchor: number;
	/** Batches left waiting: the surplus over the backlog limit. */
	wait: number;
}

/**
 * Split `batches` — a pending-batch count or the pending batches themselves —
 * into anchor-now versus wait. Up to `ANCHOR_BACKLOG_LIMIT` (10) anchor now
 * and the surplus waits, so `wait > 0` exactly when the backlog alarms
 * (`anchorBacklogAlarm`). `toAnchor + wait` always equals the batch count.
 */
export function anchorBatchPlan(batches: number | readonly unknown[]): AnchorBatchPlan {
	const count = Array.isArray(batches) ? batches.length : Number.isFinite(batches as number) ? Math.max(0, Math.floor(batches as number)) : 0;
	const toAnchor = Math.min(count, ANCHOR_BACKLOG_LIMIT);
	return { toAnchor, wait: count - toAnchor };
}
