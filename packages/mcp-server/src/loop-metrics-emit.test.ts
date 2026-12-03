/**
 * `loop-metrics-emit`: fixed loop counters become metric samples on the
 * `BatchingMetricWriter` seam.
 *
 * Proved here: every fixed counter name is enqueued as a `loop.<name>`
 * row carrying the counter value, in fixed order; unknown counter names
 * are skipped without reaching the writer; a throwing writer fails open
 * to `{ emitted: false }` and never throws; an empty or unknown-only
 * counter map enqueues nothing and reports `{ emitted: false }`; and the
 * real `BatchingMetricWriter` accepts the rows through the seam.
 */
import { describe, expect, test } from "bun:test";
import { BatchingMetricWriter } from "./loop-metrics-batch.ts";
import { LOOP_COUNTER_SERIES, emitLoopCounters } from "./loop-metrics-emit.ts";
import type { LoopCounterWriter } from "./loop-metrics-emit.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

/** Records every row it receives, or throws a canned error. */
class FakeWriter implements LoopCounterWriter {
	rows: MetricSampleRow[] = [];
	constructor(private readonly error?: unknown) {}
	async enqueue(row: MetricSampleRow): Promise<void> {
		if (this.error !== undefined) throw this.error;
		this.rows.push(row);
	}
}

const ALL_COUNTERS = { fanout: 3, cache_hit: 5, cache_miss: 2, dlq: 1, anchor: 4 };

describe("emitLoopCounters", () => {
	test("emits one row per fixed counter, in fixed order, with the counter value", async () => {
		const writer = new FakeWriter();
		const result = await emitLoopCounters(writer, ALL_COUNTERS);
		expect(result).toEqual({ emitted: true });
		expect(writer.rows).toHaveLength(5);
		expect(writer.rows.map((row) => row.series)).toEqual(["loop.fanout", "loop.cache_hit", "loop.cache_miss", "loop.dlq", "loop.anchor"]);
		expect(writer.rows.map((row) => row.value)).toEqual([3, 5, 2, 1, 4]);
		for (const row of writer.rows) {
			expect(row.labels).toEqual({});
			expect(row.count).toBe(1);
			expect(Number.isFinite(row.tsMs)).toBe(true);
		}
		expect(LOOP_COUNTER_SERIES.fanout).toBe("loop.fanout");
	});

	test("unknown counter names are skipped and never reach the writer", async () => {
		const writer = new FakeWriter();
		const result = await emitLoopCounters(writer, { fanout: 2, mystery: 9, other: 1 });
		expect(result).toEqual({ emitted: true });
		expect(writer.rows.map((row) => row.series)).toEqual(["loop.fanout"]);
	});

	test("fails open: a throwing writer reports not emitted and never throws", async () => {
		const writer = new FakeWriter(new Error("sink unavailable"));
		const result = await emitLoopCounters(writer, ALL_COUNTERS);
		expect(result).toEqual({ emitted: false });
		expect(writer.rows).toEqual([]);
	});

	test("no known counters enqueues nothing and reports not emitted", async () => {
		const writer = new FakeWriter();
		expect(await emitLoopCounters(writer, {})).toEqual({ emitted: false });
		expect(await emitLoopCounters(writer, { mystery: 7 })).toEqual({ emitted: false });
		expect(await emitLoopCounters(writer, null)).toEqual({ emitted: false });
		expect(await emitLoopCounters(writer, undefined)).toEqual({ emitted: false });
		expect(writer.rows).toEqual([]);
	});

	test("the real BatchingMetricWriter accepts the rows through the seam", async () => {
		const sent: MetricSampleRow[][] = [];
		const writer = new BatchingMetricWriter({
			send: (rows) => {
				sent.push(rows);
				return Promise.resolve({ stored: rows.length, drops: {} });
			},
			batchSize: 10,
		});
		const result = await emitLoopCounters(writer, { cache_hit: 5, dlq: 1 });
		expect(result).toEqual({ emitted: true });
		expect(writer.pending).toBe(2);
		await writer.flush();
		expect(sent).toHaveLength(1);
		expect(sent[0]?.map((row) => row.series)).toEqual(["loop.cache_hit", "loop.dlq"]);
	});
});
