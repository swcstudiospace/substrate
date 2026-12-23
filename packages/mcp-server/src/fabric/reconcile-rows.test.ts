import { describe, expect, test } from "bun:test";
import { EXIT, combineExit, runPlanesTick } from "../cross-layer-reconcile-run.ts";
import { ClickHousePlane, createFakeClickHousePort } from "../planes/clickhouse.ts";
import { createDatabendClient } from "../planes/databend.ts";
import { planeReaders } from "./consistency-live.ts";
import { type PlaneReaders, REPORT_PLANES, planeReport, renderPlaneReport } from "./reconcile-rows.ts";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");
const reads = (count: number | null, dlqDepth: number | null, oldestAtMs: number | null) => async () => ({ count, dlqDepth, oldestAtMs });

const readers = (over: Partial<PlaneReaders> = {}): PlaneReaders => ({
	ledger: reads(1000, null, null),
	index: reads(200, null, null),
	outbox: reads(3, 2, NOW - 45_000),
	databend: reads(990, 5, NOW - 600_000),
	redpanda: null,
	qdrant: reads(198, null, null),
	clickhouse: null,
	...over,
});

describe("cross-layer reconcile plane rows (XFD-34)", () => {
	test("the report carries every plane's count, dead-letter depth and oldest lag", async () => {
		const report = await planeReport(readers(), NOW);
		expect(report.rows.map((row) => row.plane)).toEqual([...REPORT_PLANES]);
		expect(report.rows.map((row) => [row.state, row.count, row.dlqDepth, row.oldestLagS])).toEqual([
			["read", 1000, null, null],
			["read", 200, null, null],
			["read", 3, 2, 45],
			["read", 990, 5, 600],
			["off", null, null, null],
			["read", 198, null, null],
			["off", null, null, null],
		]);
		expect([report.dlqDepth, report.oldestLagS]).toEqual([7, 600]);
		expect(report.events).toEqual([]);
		expect(renderPlaneReport(report)).toContain("plane databend: read, count=990 dlq=5 oldest=600s\n");
		expect(renderPlaneReport(report)).toContain("plane redpanda: off, count=n/a dlq=n/a oldest=n/a\n");
	});

	test("a plane that throws or hangs is a failed row and an event, never a silent skip, and leaks no error text", async () => {
		const report = await planeReport(readers({ databend: () => Promise.reject(new Error("https://root:pw@host refused")), qdrant: () => new Promise<never>(() => {}) }), NOW, 10);
		expect(report.rows.filter((row) => row.state === "failed").map((row) => [row.plane, row.reason])).toEqual([["databend", "failed"], ["qdrant", "timeout"]]);
		expect(report.events.map((event) => [event.kind, event.payload.plane, event.payload.code])).toEqual([["warning", "databend", "failed"], ["warning", "qdrant", "failed"]]);
		expect(JSON.stringify(report)).not.toContain("pw@host");
	});

	test("an oldest stamp from the future is degraded-skew and an event, not a lag of zero", async () => {
		const report = await planeReport(readers({ outbox: reads(1, 0, NOW + 3_600_000) }), NOW);
		expect(report.rows.find((row) => row.plane === "outbox")).toMatchObject({ clock: "degraded-skew", oldestLagS: null });
		expect(report.events.map((event) => event.payload.code)).toEqual(["skew"]);
	});

	test("the reconcile tick prints the rows, says each failure as an event and is not clean; a stored event carries no error text", async () => {
		const stored: unknown[] = [];
		const writer = { emit: async (input: unknown) => { stored.push(input); return { stored: true, event: { id: "evt_x" } }; } };
		const broken = readers({ databend: () => Promise.reject(new Error("https://root:pw@host refused")) });
		const tick = await runPlanesTick(broken, writer, { nowMs: NOW, json: false });
		expect(tick.code).toBe(EXIT.failed);
		expect(tick.stdout).toContain("plane databend: failed (failed)");
		expect(tick.stdout).toContain('event {"action":"consistency.finding","check":"reconcile","plane":"databend","code":"failed","count":1}');
		expect(tick.stderr).toBe("[cross-layer-reconcile] planes not read: databend\n");
		expect(stored).toHaveLength(1);
		expect(JSON.stringify([tick, stored])).not.toContain("pw@host");
		const clean = await runPlanesTick(readers(), null, { nowMs: NOW, json: true });
		expect(JSON.parse(clean.stdout).planes.rows).toHaveLength(REPORT_PLANES.length);
		const forget = { code: EXIT.clean, stdout: "", stderr: "" };
		expect([combineExit(forget, null, clean), combineExit(forget, null, tick), combineExit({ ...forget, code: EXIT.mismatch }, null, tick)]).toEqual([EXIT.clean, EXIT.failed, EXIT.mismatch]);
	});

	test("the ClickHouse count passes the plane's own read-only guard, and a refused read is a failed row", async () => {
		const port = createFakeClickHousePort();
		port.queryResult = [{ n: "7" }];
		const live = planeReaders({ greptime: null, sql: null, databend: createDatabendClient(null), planes: { qdrant: null, redpanda: null, clickhouse: new ClickHousePlane({ mode: "enforce", port }) }, cdcRelay: false });
		const row = async () => (await planeReport(live, NOW)).rows.find((entry) => entry.plane === "clickhouse");
		expect(await row()).toMatchObject({ state: "read", count: 7 });
		port.failNext(5);
		expect(await row()).toMatchObject({ state: "failed", count: null });
	});

	test("a degraded-skew stamp alone makes the planes tick not clean (XFD-37)", async () => {
		const tick = await runPlanesTick(readers({ outbox: reads(1, 0, NOW + 3_600_000) }), null, { nowMs: NOW, json: true });
		expect(tick.code).toBe(EXIT.failed);
	});

	test("an event the ledger does not take is an error of the run", async () => {
		const refusing = { emit: () => Promise.reject(new Error("ledger down")) };
		const tick = await runPlanesTick(readers({ outbox: reads(1, 0, NOW + 3_600_000) }), refusing, { nowMs: NOW, json: true });
		expect(tick).toMatchObject({ code: EXIT.failed, stderr: "[consistency] 1 of 1 events were not stored in the ledger\n" });
	});
});
