import { describe, expect, test } from "bun:test";
import { BatchInserter, ClickHousePlane, createFakeClickHousePort } from "./planes/clickhouse.ts";
import { RedpandaPlane, createFakeRedpandaPort } from "./planes/redpanda.ts";
import { RECALL_EVENTS_TABLE, SINK_BATCH, SINK_INSERTER, buildRecallEvent, createTelemetrySink, publishRecallEvent } from "./recall-telemetry.ts";
import { TOOL_EVENTS_TABLE, TOOL_SINK_FEED, TOOL_TELEMETRY_TOPIC, buildToolEvent, parseToolEvent, publishToolEvent, toToolRow } from "./tool-telemetry.ts";

const at = Date.parse("2026-12-29T10:00:00Z");
const report = { surface: "omp", tool: "graph_claim", outcome: "ok", latencyMs: 12.4 } as const;

describe("tool events", () => {
	test("calls sharing a surface, tool and instant get their own ids", () => {
		expect(buildToolEvent(report, at).eventId).not.toBe(buildToolEvent(report, at).eventId);
	});
	test("never copies sessionId into the event or the row", () => {
		const secret = "secret-session";
		const event = buildToolEvent({ ...report, sessionId: secret }, at, "e1");
		const row = toToolRow(event);
		expect(event).toEqual({ eventId: "e1", at: "2026-12-29T10:00:00.000Z", surface: "omp", tool: "graph_claim", outcome: "ok", latencyMs: 12 });
		expect(row).toEqual({ event_id: "e1", at: "2026-12-29 10:00:00.000", surface: "omp", tool: "graph_claim", outcome: "ok", latency_ms: 12 });
		expect("sessionId" in event).toBe(false);
		for (const serialized of [JSON.stringify(event), JSON.stringify(row)]) {
			expect(serialized).not.toContain("sessionId");
			expect(serialized).not.toContain("session_id");
			expect(serialized).not.toContain(secret);
		}
	});
	test("parse accepts its own output, drops undeclared fields and refuses a malformed value", () => {
		const event = buildToolEvent(report, at, "e1");
		expect(parseToolEvent(JSON.stringify({ ...event, args: { secret: 1 } }))).toEqual(event);
		for (const bad of ["not json", "null", "{}", JSON.stringify({ ...event, outcome: "maybe" }), JSON.stringify({ ...event, latencyMs: -1 }), JSON.stringify({ ...event, tool: "" })]) expect(parseToolEvent(bad)).toBeNull();
		expect(toToolRow(event)).toEqual({ event_id: "e1", at: "2026-12-29 10:00:00.000", surface: "omp", tool: "graph_claim", outcome: "ok", latency_ms: 12 });
	});
});

describe("one sink, two topics", () => {
	test("each topic lands in its own table, and a bad record on one does not block the other", async () => {
		const redpanda = new RedpandaPlane({ mode: "shadow", port: createFakeRedpandaPort(), deadlineMs: 50 });
		const port = createFakeClickHousePort();
		const inserter = new BatchInserter({ plane: new ClickHousePlane({ mode: "shadow", port, deadlineMs: 50 }) });
		const sink = createTelemetrySink({ redpanda, inserter, feeds: [TOOL_SINK_FEED] });
		await redpanda.publish(TOOL_TELEMETRY_TOPIC, { key: "omp", value: "garbage", dedupeKey: "bad" });
		await publishToolEvent(redpanda, buildToolEvent(report, at));
		await publishRecallEvent(redpanda, buildRecallEvent({ surface: "omp", query: "q", scope: undefined, entries: 1, derived: 0, degraded: false, latencyMs: 5, hybrid: "off", atMs: at }));
		expect(await sink.runOnce()).toBe("committed");
		expect(port.tables.get(TOOL_EVENTS_TABLE)).toHaveLength(1);
		expect(port.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1);
		expect(sink.tally).toMatchObject({ inserted: 2, malformed: 1 });
	});
	test("a maximum single sink round split across both feeds lands every row in the production sink buffer", async () => {
		const redpanda = new RedpandaPlane({ mode: "shadow", port: createFakeRedpandaPort(), deadlineMs: 50 });
		const port = createFakeClickHousePort();
		const inserter = new BatchInserter({ plane: new ClickHousePlane({ mode: "shadow", port, deadlineMs: 50 }), ...SINK_INSERTER });
		const sink = createTelemetrySink({ redpanda, inserter, feeds: [TOOL_SINK_FEED] });
		for (let i = 0; i < SINK_BATCH / 2; i++) await publishToolEvent(redpanda, buildToolEvent(report, at + i));
		for (let i = 0; i < SINK_BATCH / 2; i++) await publishRecallEvent(redpanda, buildRecallEvent({ surface: "omp", query: "q", scope: undefined, entries: 1, derived: 0, degraded: false, latencyMs: 5, hybrid: "off", atMs: at + i }));
		expect(await sink.runOnce()).toBe("committed");
		expect(port.tables.get(TOOL_EVENTS_TABLE)).toHaveLength(SINK_BATCH / 2);
		expect(port.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(SINK_BATCH / 2);
		expect(sink.tally).toMatchObject({ inserted: SINK_BATCH, malformed: 0, failedRounds: 0 });
	});
});
