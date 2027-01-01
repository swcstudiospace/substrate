import { describe, expect, test } from "bun:test";
import { BatchInserter, ClickHousePlane, assertReadOnlyStatement, createFakeClickHousePort } from "./planes/clickhouse.ts";
import { RedpandaPlane, createFakeRedpandaPort } from "./planes/redpanda.ts";
import { ATTRIBUTION_SQL, RECALL_EVENTS_TABLE, RECALL_TELEMETRY_TOPIC, SERIES_SQL, SINK_BATCH, SINK_INSERTER, buildRecallEvent, createTelemetrySink, parseEvent, publishRecallEvent, recallAttribution, recallSeries, scopeKindOf, toRow } from "./recall-telemetry.ts";

const ev = (over: Partial<Parameters<typeof buildRecallEvent>[0]> = {}) => buildRecallEvent({ surface: "omp", query: "secret question text", scope: "repo:acme", entries: 3, derived: 2, degraded: false, latencyMs: 41.6, hybrid: "off", atMs: Date.parse("2026-12-16T10:00:00Z"), ...over });

describe("events", () => {
	test("carry a hash of the query and counts, never the text; the id is stable per surface, query and instant", () => {
		const e = ev();
		expect(JSON.stringify(e)).not.toContain("secret question");
		expect(e.queryHash).toMatch(/^[0-9a-f]{16}$/);
		expect(e).toMatchObject({ scopeKind: "repo", latencyMs: 42, entries: 3 });
		expect(ev().eventId).toBe(e.eventId);
		expect(ev({ atMs: e.at ? Date.parse(e.at) + 1 : 0 }).eventId).not.toBe(e.eventId);
		expect(scopeKindOf(undefined)).toBe("none");
		expect(scopeKindOf("weird:x")).toBe("other");
	});
	test("parse refuses a malformed value and accepts its own output; the row matches the DDL columns", () => {
		const e = ev();
		expect(parseEvent(JSON.stringify(e))).toEqual(e);
		for (const bad of ["not json", "null", "{}", JSON.stringify({ ...e, entries: -1 }), JSON.stringify({ ...e, degraded: "no" })]) expect(parseEvent(bad)).toBeNull();
		expect(Object.keys(toRow(e))).toEqual(["event_id", "at", "surface", "query_hash", "scope_kind", "entries", "derived", "degraded", "latency_ms", "hybrid"]);
		expect(toRow(e).at).toBe("2026-12-16 10:00:00.000");
	});
	test("the attribution and series statements pass the read-only guard", () => {
		expect(() => assertReadOnlyStatement(ATTRIBUTION_SQL)).not.toThrow();
		expect(() => assertReadOnlyStatement(SERIES_SQL)).not.toThrow();
	});
});

describe("publish and sink (NF22)", () => {
	const rig = (chMode: "shadow" | "off" = "shadow") => {
		const rp = createFakeRedpandaPort();
		const redpanda = new RedpandaPlane({ mode: "shadow", port: rp, deadlineMs: 50, breaker: { failureThreshold: 99, openMs: 1000 } });
		const ch = createFakeClickHousePort();
		const clickhouse = new ClickHousePlane({ mode: chMode, port: ch, deadlineMs: 50, breaker: { failureThreshold: 99, openMs: 1000 } });
		const inserter = new BatchInserter({ plane: clickhouse, ...SINK_INSERTER });
		return { rp, redpanda, ch, clickhouse, inserter, sink: createTelemetrySink({ redpanda, inserter }) };
	};
	test("a published event lands as one row; a redelivery inserts nothing new", async () => {
		const r = rig();
		expect(await publishRecallEvent(r.redpanda, ev())).toBe("published");
		expect(await r.sink.runOnce()).toBe("committed");
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1);
		await publishRecallEvent(r.redpanda, ev());
		await r.sink.runOnce();
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1);
		expect(r.sink.tally).toMatchObject({ inserted: 1 });
	});
	test("a full 1000-record round fits the production sink buffer", async () => {
		const r = rig();
		const base = Date.parse("2026-12-16T10:00:00Z");
		for (let i = 0; i < 1000; i++) await publishRecallEvent(r.redpanda, ev({ atMs: base + i }));
		expect(await r.sink.runOnce()).toBe("committed");
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1000);
		expect(r.sink.tally).toMatchObject({ inserted: 1000, failedRounds: 0 });
	});
	test("the production sink buffer holds a 2 * SINK_BATCH backlog without dropping rows", async () => {
		const ch = createFakeClickHousePort();
		const clickhouse = new ClickHousePlane({ mode: "shadow", port: ch, deadlineMs: 50 });
		const inserter = new BatchInserter({ plane: clickhouse, ...SINK_INSERTER });
		for (let i = 0; i < SINK_BATCH * 2; i++) await inserter.add(RECALL_EVENTS_TABLE, { event_id: String(i) });
		// maxRows (4 * SINK_BATCH) is above the whole backlog, so nothing flushed mid-round and nothing was dropped.
		expect(ch.tables.get(RECALL_EVENTS_TABLE) ?? []).toHaveLength(0);
		expect(inserter.buffered).toBe(SINK_BATCH * 2);
		await inserter.flush();
		expect(ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(SINK_BATCH * 2);
		expect(inserter.dropped).toBe(0);
	});
	test("ClickHouse down: nothing is committed and the batch is delivered again once it is back", async () => {
		const r = rig();
		await publishRecallEvent(r.redpanda, ev());
		r.ch.failNext(1);
		expect(await r.sink.runOnce()).toBe("handler-failed");
		expect(r.sink.tally.failedRounds).toBe(1);
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)?.length ?? 0).toBe(0);
		expect(r.rp.committed.size).toBe(0);
		expect(await r.sink.runOnce()).toBe("committed");
		expect(r.ch.tables.get(RECALL_EVENTS_TABLE)).toHaveLength(1);
	});
	test("a malformed record is counted and skipped without blocking the batch", async () => {
		const r = rig();
		await r.redpanda.publish(RECALL_TELEMETRY_TOPIC, { key: "omp", value: "garbage", dedupeKey: "bad-1" });
		await publishRecallEvent(r.redpanda, ev());
		expect(await r.sink.runOnce()).toBe("committed");
		expect(r.sink.tally).toMatchObject({ malformed: 1, inserted: 1 });
	});
	test("publish never throws: a down plane is `failed`, an off plane `skipped`", async () => {
		const r = rig();
		r.rp.failNext();
		expect(await publishRecallEvent(r.redpanda, ev())).toBe("failed");
		const off = new RedpandaPlane({ mode: "off", port: createFakeRedpandaPort() });
		expect(await publishRecallEvent(off, ev())).toBe("skipped");
	});
});

describe("attribution (NF23) and series", () => {
	test("rows are shaped from the query result and an empty window is an empty list, not zeros", async () => {
		const port = createFakeClickHousePort();
		const plane = new ClickHousePlane({ mode: "shadow", port, deadlineMs: 50 });
		const window = { since: new Date("2026-12-16T00:00:00Z"), until: new Date("2026-12-17T00:00:00Z") };
		expect(await recallAttribution(plane, window)).toEqual({ ok: true, rows: [] });
		port.queryResult = [{ surface: "omp", recalls: "12", p50_ms: 30, p95_ms: 120.5, avg_entries: 2.5, avg_derived: 1, degraded_rate: 0.25 }];
		expect(await recallAttribution(plane, window)).toEqual({ ok: true, rows: [{ surface: "omp", recalls: 12, p50Ms: 30, p95Ms: 120.5, avgEntries: 2.5, avgDerived: 1, degradedRate: 0.25 }] });
		expect(port.lastQuery?.params).toEqual({ since: "2026-12-16T00:00:00.000Z", until: "2026-12-17T00:00:00.000Z" });
		port.queryResult = [{ bucket: "2026-12-16 10:05:00", n: 10, bad: "2" }];
		expect(await recallSeries(plane, window)).toEqual({ ok: true, points: [{ atMs: Date.parse("2026-12-16T10:05:00Z"), total: 10, bad: 2 }] });
	});
	test("an off or failing plane is unavailable, never zeros", async () => {
		const off = new ClickHousePlane({ mode: "off", port: createFakeClickHousePort() });
		const window = { since: new Date(0), until: new Date(1) };
		expect(await recallAttribution(off, window)).toEqual({ ok: false, reason: "unavailable" });
		expect(await recallSeries(off, window)).toEqual({ ok: false, reason: "unavailable" });
	});
});
