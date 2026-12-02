/**
 * GSPL loop metrics batching (live-wiring unit 7): buffer loop firehose
 * metric samples and flush them in batches, instead of one `send` call per
 * record. Built on the existing single-call seam — `loop-firehose.ts`
 * `ingestFirehose` hands metric rows to `recordMetricSamples` once — and
 * sized by the same batch-size thinking as `loop-anchor-batch.ts`
 * `recommendBatchSize`, but this writer never picks a size itself: the
 * caller passes `batchSize` in, so the two modules cannot drift.
 *
 * Explicit only: there is no background timer. Rows move only when
 * {@link BatchingMetricWriter.enqueue} auto-flushes a full batch or the
 * caller calls {@link BatchingMetricWriter.flush}. Nothing sends while the
 * writer sits idle, so a caller that never flushes never writes.
 *
 * Failure rule (documented, proved by the tests): a flush detaches the
 * whole buffer before the first `send` and sends the detached rows in
 * chunks of at most `batchSize`, one `send` call per chunk, in enqueue
 * order. If a `send` throws, the error is rethrown to the caller of
 * `flush` (or of the `enqueue` that auto-flushed) and the detached rows —
 * the failed chunk and every chunk after it — are dropped, not requeued:
 * the buffer is left empty, so a later `flush` sends nothing and a retry
 * can never duplicate a chunk the sink may already have stored. Drops the
 * sink reports are never hidden: every `send` result is returned, in chunk
 * order, from `flush`, so a `MetricWriteResult.drops` count reaches the
 * caller verbatim.
 */

import type { MetricSampleRow } from "./metrics-history.ts";

/** Sends one chunk of metric rows to the sink. Drops are reported through the resolved value, never thrown away. */
export type MetricSampleSender = (rows: MetricSampleRow[]) => Promise<unknown>;

/** What {@link BatchingMetricWriter} is built from: the sink and the batch size. */
export interface BatchingMetricWriterOptions {
	send: MetricSampleSender;
	/** Rows per `send` call at most. Floored; must be at least 1. */
	batchSize: number;
}

/**
 * Buffers metric rows and flushes them in chunks of at most `batchSize`.
 *
 * `enqueue` buffers one row and auto-flushes when the buffer reaches
 * `batchSize`, awaiting that send so a failure surfaces from the `enqueue`
 * that triggered it. `flush` sends whatever is buffered — nothing, one
 * partial chunk, or several chunks — and returns every `send` result in
 * chunk order. `pending` is the buffered row count, for callers that
 * report backlog instead of guessing.
 */
export class BatchingMetricWriter {
	readonly send: MetricSampleSender;
	readonly batchSize: number;
	private readonly buffer: MetricSampleRow[] = [];

	constructor(options: BatchingMetricWriterOptions);
	constructor(send: MetricSampleSender, batchSize: number);
	constructor(sendOrOptions: BatchingMetricWriterOptions | MetricSampleSender, batchSize?: number) {
		const send = typeof sendOrOptions === "function" ? sendOrOptions : sendOrOptions.send;
		const rawBatchSize = typeof sendOrOptions === "function" ? batchSize : sendOrOptions.batchSize;
		if (typeof send !== "function") throw new TypeError("BatchingMetricWriter requires a send function");
		const size = Math.floor(rawBatchSize ?? Number.NaN);
		if (!Number.isFinite(size) || size < 1) throw new RangeError("BatchingMetricWriter batchSize must be a finite number >= 1");
		this.send = send;
		this.batchSize = size;
	}

	/** Rows currently buffered, not yet sent. */
	get pending(): number {
		return this.buffer.length;
	}

	/**
	 * Buffer one row; auto-flush once the buffer reaches `batchSize`. The
	 * returned promise settles when the row is buffered and, if that filled
	 * the batch, when the auto-flush `send` settles — a throwing `send`
	 * rejects here, per the failure rule above.
	 */
	async enqueue(row: MetricSampleRow): Promise<void> {
		this.buffer.push(row);
		if (this.buffer.length >= this.batchSize) await this.flush();
	}

	/**
	 * Send every buffered row in chunks of at most `batchSize`, one `send`
	 * call per chunk, in enqueue order, and return the `send` results in
	 * chunk order. An empty buffer sends nothing and returns `[]`. A
	 * throwing `send` rejects with that error after the buffer is cleared.
	 */
	async flush(): Promise<unknown[]> {
		if (this.buffer.length === 0) return [];
		const rows = this.buffer.splice(0, this.buffer.length);
		const results: unknown[] = [];
		for (let from = 0; from < rows.length; from += this.batchSize) {
			results.push(await this.send(rows.slice(from, from + this.batchSize)));
		}
		return results;
	}
}
