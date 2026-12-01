/**
 * `loop-firehose`: the GSPL firehose mapping from a loop transition event to
 * span/metric/log records, and its ingest through the Greptime client's
 * existing `recordMetricSamples` method.
 *
 * Proved here: a transition maps to one span and one metric with the
 * correlation id threaded; a missing correlation id refuses every record
 * and is counted, never fabricated; labels carry ids and counts only —
 * a secret-shaped telemetry string is stripped; every record carries the
 * short raw TTL hint; and ingest hands metric records to the client once,
 * counts span/log as unsupported, and reports client drops.
 */
import { describe, expect, test } from "bun:test";
import {
	FIREHOSE_TTL_HINT,
	firehoseRecords,
	firehoseRefusedCount,
	ingestFirehose,
	type GreptimeClientLike,
} from "./loop-firehose.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import type { MetricWriteResult } from "./greptime.ts";
import type { MetricSampleRow } from "./metrics-history.ts";

function transition(overrides: Partial<LoopTransitionEvent> = {}): LoopTransitionEvent {
	return {
		graph_id: "graph-1",
		node_id: "node-1",
		phase: "plan",
		from_state: "ready",
		to_state: "running",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: ["evidence-1"],
		idempotency_key: "loop:node-1:1",
		wall_ts: "2026-12-01T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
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

describe("firehoseRecords", () => {
	test("a transition maps to one span and one metric with the correlation id threaded", () => {
		const records = firehoseRecords(transition());
		expect(records.map((record) => record.kind)).toEqual(["span", "metric"]);
		for (const record of records) {
			expect(record.correlationId).toBe("run-1");
			expect(record.graphId).toBe("graph-1");
			expect(record.nodeId).toBe("node-1");
			expect(record.ts).toBe(Date.parse("2026-12-01T00:00:00.000Z"));
			expect(record.ttlHint).toBe(FIREHOSE_TTL_HINT);
			expect(record.labels["correlation_id"]).toBe("run-1");
			expect(record.labels["graph_id"]).toBe("graph-1");
			expect(record.labels["node_id"]).toBe("node-1");
			expect(record.labels["seq"]).toBe("1");
		}
		expect(FIREHOSE_TTL_HINT).toBe("1d");
	});

	test("telemetry carries span name and duration, metric name and value, and the log level", () => {
		const records = firehoseRecords(transition(), {
			span: { name: "loop.node.execute", durationMs: 42 },
			metric: { name: "loop.node.cost", value: 7 },
			log: { level: "warn" },
		});
		expect(records.map((record) => record.kind)).toEqual(["span", "metric", "log"]);
		expect(records[0]?.name).toBe("loop.node.execute");
		expect(records[0]?.labels["duration_ms"]).toBe("42");
		expect(records[1]?.name).toBe("loop.node.cost");
		expect(records[1]?.labels["value"]).toBe("7");
		expect(records[2]?.labels["level"]).toBe("warn");
	});

	test("a missing correlation id refuses every record and is counted", () => {
		const event = transition({ correlation_id: "" });
		expect(firehoseRecords(event)).toEqual([]);
		expect(firehoseRefusedCount(event)).toBe(2);
		expect(firehoseRefusedCount(event, { log: { level: "error" } })).toBe(3);
		expect(firehoseRefusedCount(transition())).toBe(0);
	});

	test("a secret-shaped telemetry string is stripped, never stored in a label or name", () => {
		const secret = "ghp_0123456789AbCdEfGhIjKlMnOpQrStUvWxYz";
		const records = firehoseRecords(transition(), {
			span: { name: secret },
			metric: { name: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9" },
		});
		const all = JSON.stringify(records);
		expect(all).not.toContain(secret);
		expect(all).not.toContain("eyJ");
		expect(records.find((record) => record.kind === "span")?.name).toBe("loop.transition.span");
		expect(records.find((record) => record.kind === "metric")?.name).toBe("loop.transition.metric");
	});

	test("an unknown log level is refused to the closed set", () => {
		const records = firehoseRecords(transition(), { log: { level: "verbose" } });
		expect(records.find((record) => record.kind === "log")?.labels["level"]).toBe("info");
	});
});

describe("ingestFirehose", () => {
	test("metric records reach the client once with the TTL hint; spans and logs are counted unsupported", async () => {
		const client = new FakeClient({ stored: 1, drops: {} });
		const records = firehoseRecords(transition(), {
			span: { name: "loop.node.execute", durationMs: 42 },
			metric: { name: "loop.node.cost", value: 7 },
			log: { level: "warn" },
		});
		const result = await ingestFirehose(client, records);
		expect(result).toEqual({ ingested: 1, refused: 0, dropped: 0, unsupported: 2 });
		expect(client.calls).toHaveLength(1);
		expect(client.calls[0]?.ttl).toBe(FIREHOSE_TTL_HINT);
		expect(client.calls[0]?.rows).toEqual([
			{
				tsMs: Date.parse("2026-12-01T00:00:00.000Z"),
				series: "loop.node.cost",
				labels: expect.objectContaining({ correlation_id: "run-1", graph_id: "graph-1", value: "7" }),
				value: 7,
				count: 1,
			},
		]);
	});

	test("records without a correlation id are refused and counted, and never reach the client", async () => {
		const client = new FakeClient({ stored: 0, drops: {} });
		const base = firehoseRecords(transition())[0];
		if (base === undefined) throw new Error("expected a firehose record");
		const refused = { ...base, correlationId: "" };
		const result = await ingestFirehose(client, [refused]);
		expect(result).toEqual({ ingested: 0, refused: 1, dropped: 0, unsupported: 0 });
		expect(client.calls).toHaveLength(0);
	});

	test("rows the client drops are reported, not hidden", async () => {
		const client = new FakeClient({ stored: 0, drops: { invalid: 1 } });
		const records = firehoseRecords(transition());
		const result = await ingestFirehose(client, records);
		expect(result).toEqual({ ingested: 0, refused: 1, dropped: 1, unsupported: 1 });
	});
});
