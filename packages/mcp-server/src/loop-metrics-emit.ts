/**
 * GSPL loop metrics emit: turn fixed loop counters into metric samples on
 * the `BatchingMetricWriter` seam (`loop-metrics-batch.ts`).
 *
 * `emitLoopCounters` maps the fixed counter names in
 * `LOOP_COUNTER_NAMES` — `fanout`, `cache_hit`, `cache_miss`, `dlq`,
 * `anchor` — onto `MetricSampleRow` samples whose series is
 * `loop.<name>` (the loop series the firehose already uses, e.g.
 * `loop.transition.metric`), and hands one row per known counter to the
 * injected writer's `enqueue`. Unknown counter names are skipped: only
 * the fixed names ever reach the writer, so a caller passing a wide
 * counter map cannot mint metric series it does not know. The rows are
 * buffered by the writer; flushing stays with the caller, which owns the
 * batch size and the sink.
 *
 * Failure rule (documented, proved by the tests): the function never
 * throws. Any throw from the writer (an auto-flush whose `send` fails)
 * — or from reading the counters — fails open to `{ emitted: false }`,
 * so metrics can never break the loop path that reports them. A call
 * that enqueued at least one row returns `{ emitted: true }`; a call
 * that enqueued nothing (no known counters) returns `{ emitted: false }`
 * without touching the writer.
 */
import type { MetricSampleRow } from "./metrics-history.ts";

/** Counter names this module emits, in emit order. */
export const LOOP_COUNTER_NAMES = ["fanout", "cache_hit", "cache_miss", "dlq", "anchor"] as const;
export type LoopCounterName = (typeof LOOP_COUNTER_NAMES)[number];

/** The metric series a counter name maps to: `loop.<name>`. */
export const LOOP_COUNTER_SERIES: Readonly<Record<LoopCounterName, string>> = {
	fanout: "loop.fanout",
	cache_hit: "loop.cache_hit",
	cache_miss: "loop.cache_miss",
	dlq: "loop.dlq",
	anchor: "loop.anchor",
};

/**
 * The writer seam `emitLoopCounters` needs: `enqueue` only, so both the
 * real `BatchingMetricWriter` and a recording fake satisfy it. `flush`
 * is deliberately not part of the seam — when rows move stays with the
 * caller that owns the writer.
 */
export interface LoopCounterWriter {
	enqueue(row: MetricSampleRow): Promise<void>;
}

/** What {@link emitLoopCounters} did, as one flag. */
export interface EmitLoopCountersResult {
	/** True when at least one row was enqueued; false when nothing was enqueued or the writer threw. */
	emitted: boolean;
}

/**
 * Emit one metric sample per known counter in `counters` through
 * `writer`, in `LOOP_COUNTER_NAMES` order. Unknown names are skipped.
 * Never throws: a throwing writer fails open to `{ emitted: false }`.
 */
export async function emitLoopCounters(
	writer: LoopCounterWriter,
	counters: Readonly<Record<string, number>> | null | undefined,
): Promise<EmitLoopCountersResult> {
	try {
		if (counters === null || counters === undefined) return { emitted: false };
		const tsMs = Date.now();
		let emitted = false;
		for (const name of LOOP_COUNTER_NAMES) {
			const value = counters[name];
			if (typeof value !== "number" || !Number.isFinite(value)) continue;
			await writer.enqueue({ tsMs, series: LOOP_COUNTER_SERIES[name], labels: {}, value, count: 1 });
			emitted = true;
		}
		return { emitted };
	} catch {
		return { emitted: false };
	}
}
