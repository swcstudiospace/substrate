/**
 * `loop-anchor-batch`: lag-driven batch sizing and the anchor/wait split.
 *
 * Proved here: a lag over 30 minutes halves the batch, a lag under 5 minutes
 * doubles it, a mid-range lag suggests the pending count, the min/max clamps
 * always hold (including at the thresholds and on inverted bounds), and the
 * plan anchors up to 10 batches with the surplus waiting — so `wait > 0`
 * exactly when the >10 backlog alarm fires.
 */
import { describe, expect, test } from "bun:test";
import { ANCHOR_BACKLOG_LIMIT } from "./loop-anchor-economics.ts";
import { BATCH_GROW_LAG_MS, BATCH_SHRINK_LAG_MS, anchorBatchPlan, recommendBatchSize } from "./loop-anchor-batch.ts";

const MIN = 1;
const MAX = 100;

describe("recommendBatchSize", () => {
	test("high lag (> 30 min) shrinks the batch by halving pending", () => {
		expect(recommendBatchSize({ pending: 40, avgLagMs: BATCH_SHRINK_LAG_MS + 1, minBatch: MIN, maxBatch: MAX })).toBe(20);
		expect(recommendBatchSize({ pending: 41, avgLagMs: BATCH_SHRINK_LAG_MS + 1, minBatch: MIN, maxBatch: MAX })).toBe(20);
	});

	test("a lag exactly at 30 minutes does not shrink", () => {
		expect(recommendBatchSize({ pending: 40, avgLagMs: BATCH_SHRINK_LAG_MS, minBatch: MIN, maxBatch: MAX })).toBe(40);
	});

	test("high lag clamps at minBatch", () => {
		expect(recommendBatchSize({ pending: 5, avgLagMs: BATCH_SHRINK_LAG_MS + 1, minBatch: 4, maxBatch: MAX })).toBe(4);
	});

	test("low lag (< 5 min) grows the batch by doubling pending", () => {
		expect(recommendBatchSize({ pending: 10, avgLagMs: BATCH_GROW_LAG_MS - 1, minBatch: MIN, maxBatch: MAX })).toBe(20);
		expect(recommendBatchSize({ pending: 10, avgLagMs: 0, minBatch: MIN, maxBatch: MAX })).toBe(20);
	});

	test("a lag exactly at 5 minutes does not grow", () => {
		expect(recommendBatchSize({ pending: 10, avgLagMs: BATCH_GROW_LAG_MS, minBatch: MIN, maxBatch: MAX })).toBe(10);
	});

	test("low lag clamps at maxBatch", () => {
		expect(recommendBatchSize({ pending: 60, avgLagMs: BATCH_GROW_LAG_MS - 1, minBatch: MIN, maxBatch: MAX })).toBe(MAX);
	});

	test("mid-range lag suggests pending, clamped to [minBatch, maxBatch]", () => {
		const mid = (BATCH_GROW_LAG_MS + BATCH_SHRINK_LAG_MS) / 2;
		expect(recommendBatchSize({ pending: 20, avgLagMs: mid, minBatch: MIN, maxBatch: MAX })).toBe(20);
		expect(recommendBatchSize({ pending: 500, avgLagMs: mid, minBatch: MIN, maxBatch: MAX })).toBe(MAX);
		expect(recommendBatchSize({ pending: 2, avgLagMs: mid, minBatch: 5, maxBatch: MAX })).toBe(5);
	});

	test("inverted bounds are ordered so the result still lies between them", () => {
		expect(recommendBatchSize({ pending: 20, avgLagMs: BATCH_GROW_LAG_MS, minBatch: MAX, maxBatch: MIN })).toBe(20);
	});

	test("is deterministic: the same input gives the same output", () => {
		const input = { pending: 33, avgLagMs: BATCH_SHRINK_LAG_MS + 1, minBatch: MIN, maxBatch: MAX };
		expect(recommendBatchSize(input)).toBe(recommendBatchSize(input));
	});
});

describe("anchorBatchPlan", () => {
	test("anchors up to the backlog limit and leaves the surplus waiting", () => {
		expect(anchorBatchPlan(ANCHOR_BACKLOG_LIMIT + 15)).toEqual({ toAnchor: ANCHOR_BACKLOG_LIMIT, wait: 15 });
	});

	test("wait > 0 exactly when the >10 backlog alarm fires", () => {
		expect(anchorBatchPlan(ANCHOR_BACKLOG_LIMIT + 1).wait).toBeGreaterThan(0);
		expect(anchorBatchPlan(ANCHOR_BACKLOG_LIMIT).wait).toBe(0);
		expect(anchorBatchPlan(ANCHOR_BACKLOG_LIMIT - 1).wait).toBe(0);
	});

	test("a quiet backlog anchors everything and waits nothing", () => {
		expect(anchorBatchPlan(3)).toEqual({ toAnchor: 3, wait: 0 });
		expect(anchorBatchPlan(0)).toEqual({ toAnchor: 0, wait: 0 });
	});

	test("accepts the pending batches themselves, not just their count", () => {
		const batches = Array.from({ length: ANCHOR_BACKLOG_LIMIT + 2 }, () => ({}));
		expect(anchorBatchPlan(batches)).toEqual({ toAnchor: ANCHOR_BACKLOG_LIMIT, wait: 2 });
	});

	test("toAnchor + wait always equals the batch count", () => {
		for (const count of [0, 1, 10, 11, 25, 100]) {
			const plan = anchorBatchPlan(count);
			expect(plan.toAnchor + plan.wait).toBe(count);
		}
	});
});
