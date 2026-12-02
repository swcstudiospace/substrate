/**
 * `loop-firehose-ingest`: span/log ingest through the Greptime client's
 * existing `recordMetricSamples` method.
 *
 * Proved here: a span record becomes one metric sample tagged `kind: "span"`
 * with its duration; a log record one tagged `kind: "log"` with its level;
 * every write carries the TTL hint; with the flag off the client is never
 * touched and the result says so; and rows the client drops are reported,
 * never hidden.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { FIREHOSE_TTL_HINT, type GreptimeClientLike, type LoopFirehoseRecord } from "./loop-firehose.ts";
import { ingestSpanLog, loopFirehoseEnabled } from "./loop-firehose-ingest.ts";
import type { MetricWriteResult } from "./greptime.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

const TS_MS = Date.parse("2026-12-01T00:00:00.000Z");

function record(overrides: Partial<LoopFirehoseRecord> = {}): LoopFirehoseRecord {
	return {
		correlationId: "run-1",
		graphId: "graph-1",
		nodeId: "node-1",
		kind: "span",
		name: "loop.node.execute",
		labels: { correlation_id: "run-1", graph_id: "graph-1", duration_ms: "42" },
		ts: TS_MS,
		ttlHint: FIREHOSE_TTL_HINT,
		...overrides,
	};
}

/** A fake client: records the rows and ttl, answers a canned {@link MetricWriteResult}. */
class FakeClient implements GreptimeClientLike {
	calls: Array<{ rows: readonly MetricSampleRow[]; ttl: string | undefined }> = [];
	constructor(private readonly result: MetricWriteResult) {}
	async recordMetricSamples(rows: readonly MetricSampleRow[], ttl?: string): Promise<MetricWriteResult> {
		this.calls.push({ rows, ttl });
		return this.result;
	}
}

const savedFlag = process.env.SUBSTRATE_LOOP_FIREHOSE;
afterEach(() => {
	if (savedFlag === undefined) delete process.env.SUBSTRATE_LOOP_FIREHOSE;
	else process.env.SUBSTRATE_LOOP_FIREHOSE = savedFlag;
});

describe("ingestSpanLog", () => {
	test("a span record becomes one metric sample tagged span, with its duration as the value", async () => {
		const client = new FakeClient({ stored: 1, drops: {} });
		const result = await ingestSpanLog(client, [record()], { enabled: true });
		expect(result).toEqual({ applied: true, ingested: 1, refused: 0, dropped: 0, unsupported: 0 });
		expect(client.calls).toHaveLength(1);
		expect(client.calls[0]?.ttl).toBe(FIREHOSE_TTL_HINT);
		expect(client.calls[0]?.rows).toEqual([
			{
				tsMs: TS_MS,
				series: "loop.node.execute",
				labels: expect.objectContaining({ kind: "span", correlation_id: "run-1", duration_ms: "42" }),
				value: 42,
				count: 1,
			},
		]);
	});

	test("a span without a duration carries value 1", async () => {
		const client = new FakeClient({ stored: 1, drops: {} });
		const labels = { correlation_id: "run-1" };
		const result = await ingestSpanLog(client, [record({ labels })], { enabled: true });
		expect(result.ingested).toBe(1);
		expect(client.calls[0]?.rows[0]?.value).toBe(1);
		expect(client.calls[0]?.rows[0]?.labels["kind"]).toBe("span");
	});

	test("a log record becomes one metric sample tagged log with its level label", async () => {
		const client = new FakeClient({ stored: 1, drops: {} });
		const log = record({ kind: "log", name: "loop.transition.log", labels: { correlation_id: "run-1", level: "warn" } });
		const result = await ingestSpanLog(client, [log], { enabled: true });
		expect(result).toEqual({ applied: true, ingested: 1, refused: 0, dropped: 0, unsupported: 0 });
		expect(client.calls[0]?.rows).toEqual([
			{
				tsMs: TS_MS,
				series: "loop.transition.log",
				labels: expect.objectContaining({ kind: "log", level: "warn" }),
				value: 1,
				count: 1,
			},
		]);
	});

	test("with the flag off the client is untouched and the result says so", async () => {
		const client = new FakeClient({ stored: 1, drops: {} });
		delete process.env.SUBSTRATE_LOOP_FIREHOSE;
		const result = await ingestSpanLog(client, [record()]);
		expect(result).toEqual({ applied: false, ingested: 0, refused: 0, dropped: 0, unsupported: 0 });
		expect(client.calls).toHaveLength(0);
	});

	test("the env flag reads on exactly, and on means the write happens", async () => {
		expect(loopFirehoseEnabled({ SUBSTRATE_LOOP_FIREHOSE: "on" })).toBe(true);
		expect(loopFirehoseEnabled({ SUBSTRATE_LOOP_FIREHOSE: " On " })).toBe(true);
		expect(loopFirehoseEnabled({ SUBSTRATE_LOOP_FIREHOSE: "off" })).toBe(false);
		expect(loopFirehoseEnabled({})).toBe(false);

		const client = new FakeClient({ stored: 1, drops: {} });
		process.env.SUBSTRATE_LOOP_FIREHOSE = "on";
		const result = await ingestSpanLog(client, [record()]);
		expect(result.applied).toBe(true);
		expect(client.calls).toHaveLength(1);
	});

	test("rows the client drops are reported, not hidden", async () => {
		const client = new FakeClient({ stored: 0, drops: { invalid: 1 } });
		const result = await ingestSpanLog(client, [record()], { enabled: true });
		expect(result).toEqual({ applied: true, ingested: 0, refused: 1, dropped: 1, unsupported: 0 });
	});

	test("records without a correlation id are refused and never reach the client", async () => {
		const client = new FakeClient({ stored: 0, drops: {} });
		const result = await ingestSpanLog(client, [record({ correlationId: "" })], { enabled: true });
		expect(result).toEqual({ applied: true, ingested: 0, refused: 1, dropped: 0, unsupported: 0 });
		expect(client.calls).toHaveLength(0);
	});

	test("metric records are unsupported here and never reach the client", async () => {
		const client = new FakeClient({ stored: 0, drops: {} });
		const result = await ingestSpanLog(client, [record({ kind: "metric" })], { enabled: true });
		expect(result).toEqual({ applied: true, ingested: 0, refused: 0, dropped: 0, unsupported: 1 });
		expect(client.calls).toHaveLength(0);
	});
});
