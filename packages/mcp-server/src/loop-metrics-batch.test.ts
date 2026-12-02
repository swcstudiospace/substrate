/**
 * `loop-metrics-batch`: batched metric writes over the firehose single-call
 * seam.
 *
 * Proved here: 7 rows at batchSize 3 flush as 3 sends sized (3, 3, 1) in
 * enqueue order; a full batch auto-flushes without an explicit flush and a
 * partial batch waits for one; flushing an empty buffer sends nothing; a
 * throwing send surfaces on the flush (or the enqueue that auto-flushed) and
 * clears the buffer, so a retry sends nothing and duplicates nothing; and
 * the send results — the drops the sink reports — come back verbatim from
 * flush.
 */
import { describe, expect, test } from "bun:test";
import { BatchingMetricWriter } from "./loop-metrics-batch.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

function row(value: number): MetricSampleRow {
	return { tsMs: 1_000 + value, series: "loop.transition.metric", labels: {}, value, count: 1 };
}

/** Records every chunk it receives and answers a canned result, or throws a canned error. */
class FakeSend {
	calls: MetricSampleRow[][] = [];
	constructor(
		private readonly result: unknown = { stored: 0, drops: {} },
		private readonly error?: unknown,
	) {}
	async send(rows: MetricSampleRow[]): Promise<unknown> {
		this.calls.push(rows);
		if (this.error !== undefined) throw this.error;
		return this.result;
	}
}

describe("BatchingMetricWriter", () => {
	test("7 rows at batchSize 3 flush as 3 sends sized (3, 3, 1), in enqueue order", async () => {
		const fake = new FakeSend();
		const writer = new BatchingMetricWriter({ send: (rows) => fake.send(rows), batchSize: 3 });
		expect(writer.batchSize).toBe(3);
		for (let value = 1; value <= 7; value++) await writer.enqueue(row(value));
		const results = await writer.flush();
		expect(fake.calls.map((chunk) => chunk.length)).toEqual([3, 3, 1]);
		expect(fake.calls.flat().map((sent) => sent.value)).toEqual([1, 2, 3, 4, 5, 6, 7]);
		// The explicit flush sent only the last partial chunk, with its result returned.
		expect(results).toHaveLength(1);
		expect(writer.pending).toBe(0);
	});

	test("a full batch auto-flushes on enqueue, without an explicit flush", async () => {
		const fake = new FakeSend();
		const writer = new BatchingMetricWriter(fake.send.bind(fake), 3);
		await writer.enqueue(row(1));
		await writer.enqueue(row(2));
		expect(fake.calls).toHaveLength(0);
		expect(writer.pending).toBe(2);
		await writer.enqueue(row(3));
		expect(fake.calls.map((chunk) => chunk.length)).toEqual([3]);
		expect(writer.pending).toBe(0);
	});

	test("flush on an empty buffer sends nothing and returns no results", async () => {
		const fake = new FakeSend();
		const writer = new BatchingMetricWriter({ send: (rows) => fake.send(rows), batchSize: 3 });
		await expect(writer.flush()).resolves.toEqual([]);
		expect(fake.calls).toHaveLength(0);
	});

	test("a throwing send surfaces on flush and clears the buffer; a retry sends nothing", async () => {
		const failure = new Error("sink down");
		const fake = new FakeSend(undefined, failure);
		const writer = new BatchingMetricWriter({ send: (rows) => fake.send(rows), batchSize: 3 });
		await writer.enqueue(row(1));
		await writer.enqueue(row(2));
		await expect(writer.flush()).rejects.toBe(failure);
		expect(fake.calls.map((chunk) => chunk.length)).toEqual([2]);
		expect(writer.pending).toBe(0);
		await expect(writer.flush()).resolves.toEqual([]);
		expect(fake.calls).toHaveLength(1);
	});

	test("a throwing send on an auto-flush surfaces on the enqueue that filled the batch", async () => {
		const failure = new Error("sink down");
		const fake = new FakeSend(undefined, failure);
		const writer = new BatchingMetricWriter({ send: (rows) => fake.send(rows), batchSize: 2 });
		await writer.enqueue(row(1));
		await expect(writer.enqueue(row(2))).rejects.toBe(failure);
		expect(writer.pending).toBe(0);
	});

	test("send results — including the drops the sink reports — come back verbatim from flush", async () => {
		const result = { stored: 2, drops: { duplicate: 1 } };
		const fake = new FakeSend(result);
		const writer = new BatchingMetricWriter({ send: (rows) => fake.send(rows), batchSize: 5 });
		await writer.enqueue(row(1));
		await writer.enqueue(row(2));
		const results = await writer.flush();
		expect(results).toEqual([result]);
		expect(results[0]).toBe(result);
	});

	test("an invalid batchSize is refused at construction", () => {
		const send = async (): Promise<unknown> => undefined;
		expect(() => new BatchingMetricWriter({ send, batchSize: 0 })).toThrow(RangeError);
		expect(() => new BatchingMetricWriter({ send, batchSize: Number.NaN })).toThrow(RangeError);
		expect(new BatchingMetricWriter({ send, batchSize: 2.9 }).batchSize).toBe(2);
	});
});
