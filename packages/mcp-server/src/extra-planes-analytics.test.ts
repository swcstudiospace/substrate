import { describe, expect, test } from "bun:test";
import { loadAnalyticsSettings } from "./analytics-settings.ts";
import { Analytics } from "./extra-planes-analytics.ts";
import { ClickHousePlane, createFakeClickHousePort } from "./planes/clickhouse.ts";
import { RedpandaPlane, createFakeRedpandaPort } from "./planes/redpanda.ts";
import { RECALL_EVENTS_TABLE, buildRecallEvent } from "./recall-telemetry.ts";
import { TOOL_EVENTS_TABLE } from "./tool-telemetry.ts";

const event = (n = 0) => buildRecallEvent({ surface: "omp", query: `q${n}`, scope: undefined, entries: 1, derived: 0, degraded: false, latencyMs: 5, hybrid: "off", atMs: 1_000_000 + n });
const settle = () => new Promise((r) => setTimeout(r, 5));

function rig(env: Record<string, string>, opts: { redpanda?: boolean; clickhouse?: boolean } = {}) {
	const rp = createFakeRedpandaPort();
	const ch = createFakeClickHousePort();
	const redpanda = opts.redpanda === false ? null : new RedpandaPlane({ mode: "shadow", port: rp, deadlineMs: 50, breaker: { failureThreshold: 99, openMs: 1000 } });
	const clickhouse = opts.clickhouse === false ? null : new ClickHousePlane({ mode: "shadow", port: ch, deadlineMs: 50, breaker: { failureThreshold: 99, openMs: 1000 } });
	const alerts: unknown[] = [];
	return { rp, ch, alerts, a: new Analytics(loadAnalyticsSettings(env), redpanda, clickhouse, (s) => alerts.push(s)) };
}

describe("settings", () => {
	test("all off by default, toggles are case-insensitive", () => {
		expect(loadAnalyticsSettings({})).toEqual({ recallTelemetry: false, toolTelemetry: false, telemetrySink: false, embeddingDrift: false });
		expect(loadAnalyticsSettings({ SUBSTRATE_RECALL_TELEMETRY: " ON " }).recallTelemetry).toBe(true);
	});
});

describe("Analytics", () => {
	test("telemetry off publishes nothing; on publishes without waiting and counts the outcome", async () => {
		const off = rig({});
		off.a.record(event());
		await settle();
		expect(off.rp.calls).toBe(0);
		expect(off.a.stats().telemetry).toEqual({ enabled: false, published: 0, failed: 0, skipped: 0 });
		const on = rig({ SUBSTRATE_RECALL_TELEMETRY: "on" });
		on.a.record(event());
		await settle();
		expect(on.a.stats().telemetry).toMatchObject({ enabled: true, published: 1 });
		on.rp.failNext();
		on.a.record(event(1));
		await settle();
		expect(on.a.stats().telemetry.failed).toBe(1);
		const noPlane = rig({ SUBSTRATE_RECALL_TELEMETRY: "on" }, { redpanda: false });
		noPlane.a.record(event());
		expect(noPlane.a.stats().telemetry.skipped).toBe(1);
	});
	test("the sink moves published events into ClickHouse once the loop runs", async () => {
		const r = rig({ SUBSTRATE_RECALL_TELEMETRY: "on", SUBSTRATE_TELEMETRY_SINK: "on" });
		r.a.record(event());
		await settle();
		r.a.startSink(5);
		await new Promise((resolve) => setTimeout(resolve, 60));
		await r.a.stop();
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1);
		expect(r.a.stats().sink).toMatchObject({ enabled: true, inserted: 1 });
	});
	test("tool calls publish only under their own flag, and the sink then writes them", async () => {
		const report = { surface: "omp", tool: "graph_claim", outcome: "denied", latencyMs: 0 } as const;
		const off = rig({ SUBSTRATE_RECALL_TELEMETRY: "on" });
		off.a.recordTool(report);
		await settle();
		expect(off.rp.calls).toBe(0);
		const on = rig({ SUBSTRATE_TOOL_TELEMETRY: "on", SUBSTRATE_TELEMETRY_SINK: "on" });
		on.a.recordTool(report);
		await settle();
		on.a.startSink(5);
		await new Promise((resolve) => setTimeout(resolve, 60));
		await on.a.stop();
		expect(on.ch.tables.get(TOOL_EVENTS_TABLE)).toMatchObject([{ tool: "graph_claim", outcome: "denied" }]);
		expect(on.a.stats().tools).toMatchObject({ enabled: true, published: 1 });
	});
	test("the sink does not exist without both planes", () => {
		expect(rig({ SUBSTRATE_TELEMETRY_SINK: "on" }, { clickhouse: false }).a.stats().sink.enabled).toBe(false);
		expect(rig({ SUBSTRATE_TELEMETRY_SINK: "on" }, { redpanda: false }).a.stats().sink.enabled).toBe(false);
	});
	test("drift: off ignores vectors; on alerts once for a shifted bank and reports its state", () => {
		const off = rig({});
		off.a.onEmbedded("fact", [[1, 0]]);
		expect(off.a.stats().drift).toEqual({ enabled: false, alerts: 0, banks: [] });
		const on = rig({ SUBSTRATE_EMBEDDING_DRIFT: "on" });
		const batch = (x: number, y: number) => Array.from({ length: 100 }, () => [x, y]);
		on.a.onEmbedded("fact", batch(1, 0));
		on.a.onEmbedded("fact", batch(1, 0));
		for (let i = 0; i < 6; i++) on.a.onEmbedded("fact", batch(0, 1));
		expect(on.alerts).toHaveLength(1);
		expect(on.a.stats().drift).toMatchObject({ enabled: true, alerts: 1 });
		expect(on.a.stats().drift.banks[0]).toMatchObject({ bank: "fact", phase: "drifting" });
	});
});
