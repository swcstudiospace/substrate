import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main, parseArgs } from "../../../scripts/iceberg-lakehouse.ts";
import { S3BlobStore } from "./blob-store-s3.ts";
import { chainEvents, archiveOf } from "./iceberg-lakehouse-support.ts";
import { exportRecallDay, ledgerPeriodsPort, restoreDrill, writePeriod } from "./iceberg-lakehouse.ts";
import { exportPeriod, manifestKey, verifyPeriod } from "./ledger-period-archive.ts";
import { ClickHousePlane, createFakeClickHousePort } from "./planes/clickhouse.ts";
import type { Row } from "./planes/iceberg-format.ts";
import { writeLedgerPeriods } from "./planes/iceberg-ledger-periods.ts";
import { type IcebergTable, LEDGER_EVENTS, LEDGER_PERIODS, RECALL_EVENTS } from "./planes/iceberg-schema.ts";
import { fakeCatalog, MemoryBucket } from "./planes/iceberg-test-support.ts";
import { Lakehouse } from "./planes/iceberg.ts";
import { ICEBERG_ATTRIBUTION_SQL, ICEBERG_RECALL_EVENTS_TABLE, recallAttribution } from "./recall-telemetry.ts";
import { defined } from "./test-support.ts";

const DAY = "2026-12-01";
const NEXT = "2026-12-02";
const COMMIT = { commit: true } as const;

async function setup(days: readonly string[] = [DAY]) {
	const bucket = new MemoryBucket();
	const server = fakeCatalog("lake");
	const lake = new Lakehouse({ catalog: server.catalog, store: bucket, bucket: "lake" });
	const events = new Map(days.map((day) => [day, chainEvents(day, 4)]));
	const archive = archiveOf(bucket, (day) => events.get(day) ?? []);
	for (const day of days) expect((await exportPeriod(archive, day)).ok).toBe(true);
	const rows = async (table: IcebergTable): Promise<Row[]> => (await Array.fromAsync(lake.batches(table))).flat();
	return { bucket, server, lake, archive, events, rows };
}

describe("ledger periods from archive manifests (XFD-13)", () => {
	test("a verified period is one snapshot per table, and its rows are the manifest's hashes and the events' hashes", async () => {
		const s = await setup();
		expect(await writePeriod(s.archive, s.lake, DAY, COMMIT)).toEqual({ ok: true, events: { state: "committed", rows: 4 }, period: { state: "committed", rows: 1 } });
		const verified = await verifyPeriod(s.archive, DAY);
		if (!verified.ok) throw new Error("the period did not verify");
		const { manifest } = verified.value;
		expect(await s.rows(LEDGER_PERIODS)).toEqual([
			{ period_start: "2026-12-01T00:00:00.000Z", period_end: "2026-12-02T00:00:00.000Z", grain: "day", root: manifest.chain_head, event_count: manifest.count, tx_sig: null, cluster: null, verdict: null, archive_sha256: manifest.sha256, archived_at: manifest.created_at },
		]);
		expect((await s.rows(LEDGER_EVENTS)).map((row) => [row.event_id, row.hash, row.prev])).toEqual(verified.value.events.map((event) => [event.id, event.hash, event.prev ?? ""]));
		for (const table of ["ledger_periods", "ledger_events"]) expect(defined(s.server.tables.get(table)).snapshots).toHaveLength(1);
		// Again: nothing new.
		expect(await writePeriod(s.archive, s.lake, DAY, COMMIT)).toMatchObject({ events: { state: "present" }, period: { state: "present" } });
		expect(defined(s.server.tables.get("ledger_periods")).snapshots).toHaveLength(1);
	});
	test("no summary, payload or actor of an event reaches a lakehouse object or the catalog", async () => {
		const s = await setup();
		const before = new Set(s.bucket.map.keys());
		await writePeriod(s.archive, s.lake, DAY, COMMIT);
		expect(Object.keys(defined((await s.rows(LEDGER_EVENTS))[0]))).toEqual(["session_id", "ts", "event_id", "hash", "prev"]);
		expect(s.server.bodies.join()).not.toContain("private summary");
		for (const [key, bytes] of s.bucket.map) if (!before.has(key)) expect(Buffer.from(bytes).includes("private summary")).toBe(false);
	});
	test("a period that does not verify writes nothing", async () => {
		const s = await setup();
		const key = manifestKey(DAY);
		s.bucket.map.set(`ledger-archive/${key}`, new TextEncoder().encode("{}"));
		expect(await writePeriod(s.archive, s.lake, DAY, COMMIT)).toMatchObject({ ok: false, refusal: { code: "manifest_invalid" } });
		expect(await writePeriod(s.archive, s.lake, NEXT, COMMIT)).toMatchObject({ ok: false, refusal: { code: "manifest_missing" } });
		expect(s.server.requests).toEqual([]);
	});
	test("a run that stopped after the events finishes on the next one", async () => {
		const s = await setup();
		const write = s.bucket.write.bind(s.bucket);
		s.bucket.write = async (key, data) => {
			if (key.includes("/ledger_periods/")) throw new Error("gone");
			return write(key, data);
		};
		await expect(writePeriod(s.archive, s.lake, DAY, COMMIT)).rejects.toMatchObject({ rule: "storage" });
		s.bucket.write = write;
		expect(await writePeriod(s.archive, s.lake, DAY, COMMIT)).toMatchObject({ events: { state: "present" }, period: { state: "committed" } });
		expect(await s.rows(LEDGER_EVENTS)).toHaveLength(4);
	});
	test("anchored hours go into the same table through the XFD-68 port", async () => {
		const s = await setup();
		const period = { periodStart: "2026-12-01T00:00:00.000Z", periodEnd: "2026-12-01T01:00:00.000Z", root: "a".repeat(64), eventCount: 4 };
		expect(await writeLedgerPeriods({ rpcUrl: "https://api.devnet.solana.com", periods: [period], anchors: [], nowMs: Date.parse("2026-12-03T00:00:00Z") }, ledgerPeriodsPort(s.lake, COMMIT))).toBe(1);
		expect(await s.rows(LEDGER_PERIODS)).toEqual([expect.objectContaining({ grain: "hour", root: period.root, event_count: 4, verdict: "unanchored", archive_sha256: null })]);
	});
});

describe("restore drill (XFD-20)", () => {
	test("from the bucket's blobs and the catalog only, the manifest index is rebuilt and every period verifies", async () => {
		const s = await setup([DAY, NEXT]);
		for (const day of [DAY, NEXT]) await writePeriod(s.archive, s.lake, day, COMMIT);
		const manifests = await Promise.all([DAY, NEXT].map(async (day) => JSON.parse(new TextDecoder().decode(defined(await s.archive.objects.read(manifestKey(day)))))));
		for (const day of [DAY, NEXT]) s.bucket.map.delete(`ledger-archive/${manifestKey(day)}`);
		s.bucket.calls.length = 0;
		const report = await restoreDrill(s.lake, s.archive.blobs);
		expect(report).toMatchObject({ periods: 2, events: 8, failures: [] });
		expect([...report.index.values()]).toEqual(manifests);
		expect(report.timings.map(({ step }) => step)).toEqual(["rebuild manifest index", "verify each period from the bucket", "compare the Iceberg events"]);
		expect(s.bucket.calls.some((call) => call.startsWith("write") || call.startsWith("delete") || call.includes("manifest.json"))).toBe(false);
	});
	test("a lost blob, and Iceberg events that are not the archive's, are named per day", async () => {
		const s = await setup([DAY, NEXT]);
		for (const day of [DAY, NEXT]) await writePeriod(s.archive, s.lake, day, COMMIT);
		const blobs = new S3BlobStore(s.bucket, { prefix: "ledger-archive/blobs/" });
		const sha = String((await s.rows(LEDGER_PERIODS))[0]?.archive_sha256);
		const kept = defined(s.bucket.map.get(`ledger-archive/blobs/${sha}`));
		s.bucket.map.delete(`ledger-archive/blobs/${sha}`);
		expect((await restoreDrill(s.lake, blobs)).failures).toEqual([`${DAY}: blob_missing`]);
		s.bucket.map.set(`ledger-archive/blobs/${sha}`, kept);
		await s.lake.append(LEDGER_EVENTS, "stray", [{ session_id: "x", ts: `${DAY}T05:00:00.000Z`, event_id: "stray", hash: "f", prev: "" }], COMMIT);
		expect((await restoreDrill(s.lake, blobs)).failures).toEqual([`${DAY}: iceberg_events_unexpected`]);
	});
	test("an empty table is a failed drill, never a pass", async () => {
		const s = await setup();
		expect((await restoreDrill(s.lake, s.archive.blobs)).failures).toEqual(["no period is in the table"]);
	});
});

describe("recall telemetry (XFD-17)", () => {
	const recall = (i: number) => ({ event_id: String(i).padStart(32, "0"), at_ms: String(Date.parse(`${DAY}T01:00:00Z`) + i), surface: "omp", query_hash: "0123456789abcdef", scope_kind: "repo", entries: 3, derived: 1, degraded: i % 2, latency_ms: 40, hybrid: "off" });
	const nowMs = Date.parse(`${NEXT}T00:00:00Z`);
	test("a closed day is read page by page and lands as one batch", async () => {
		const s = await setup();
		const port = createFakeClickHousePort();
		const rows = Array.from({ length: 5_002 }, (_, i) => recall(i));
		const cursors: unknown[] = [];
		port.query = async (_sql, params) => {
			cursors.push(params.after);
			return rows.filter((row) => row.event_id > String(params.after)).slice(0, 5_000);
		};
		const plane = new ClickHousePlane({ mode: "shadow", port });
		expect(await exportRecallDay(plane, s.lake, DAY, { ...COMMIT, nowMs })).toEqual({ state: "committed", rows: 5_002 });
		expect(cursors).toEqual(["", rows[4_999]?.event_id]);
		const stored = await s.rows(RECALL_EVENTS);
		expect(stored).toHaveLength(5_002);
		expect(stored[1]).toEqual({ event_id: rows[1]?.event_id ?? "", at: `${DAY}T01:00:00.001Z`, surface: "omp", query_hash: "0123456789abcdef", scope_kind: "repo", entries: 3, derived: 1, degraded: 1, latency_ms: 40, hybrid: "off" });
	});
	test("an open day is refused, and a page that fails writes nothing", async () => {
		const s = await setup();
		const port = createFakeClickHousePort();
		const plane = new ClickHousePlane({ mode: "shadow", port });
		await expect(exportRecallDay(plane, s.lake, NEXT, { ...COMMIT, nowMs })).rejects.toMatchObject({ rule: "batch" });
		port.failNext();
		await expect(exportRecallDay(plane, s.lake, DAY, { ...COMMIT, nowMs })).rejects.toMatchObject({ rule: "unavailable" });
		expect(s.server.requests).toEqual([]);
	});
	test("ClickHouse reads the Iceberg table through the same guard: aggregates pass, every DDL and DML is refused unsent", async () => {
		const port = createFakeClickHousePort();
		port.queryResult = [{ surface: "omp", recalls: "2", p50_ms: 1, p95_ms: 2, avg_entries: 3, avg_derived: 1, degraded_rate: 0.5 }];
		const plane = new ClickHousePlane({ mode: "shadow", port });
		const window = { since: new Date(`${DAY}T00:00:00Z`), until: new Date(`${NEXT}T00:00:00Z`) };
		expect(await recallAttribution(plane, window, ICEBERG_ATTRIBUTION_SQL)).toMatchObject({ ok: true, rows: [{ surface: "omp", recalls: 2 }] });
		expect(port.lastQuery?.sql).toContain(`FROM ${ICEBERG_RECALL_EVENTS_TABLE} WHERE`);
		const calls = port.calls;
		for (const sql of [
			`INSERT INTO ${ICEBERG_RECALL_EVENTS_TABLE} VALUES (1)`,
			`DROP TABLE ${ICEBERG_RECALL_EVENTS_TABLE}`,
			`ALTER TABLE ${ICEBERG_RECALL_EVENTS_TABLE} DELETE WHERE 1`,
			`OPTIMIZE TABLE ${ICEBERG_RECALL_EVENTS_TABLE}`,
			`TRUNCATE TABLE ${ICEBERG_RECALL_EVENTS_TABLE}`,
			"CREATE TABLE t ENGINE = IcebergS3('x')",
			"INSERT INTO FUNCTION icebergS3('x') SELECT 1",
			`SELECT 1; DROP TABLE ${ICEBERG_RECALL_EVENTS_TABLE}`,
			`WITH x AS (SELECT 1) INSERT INTO ${ICEBERG_RECALL_EVENTS_TABLE} SELECT * FROM x`,
		])
			await expect(plane.query(sql)).rejects.toThrow("ClickHouse statement must");
		expect(port.calls).toBe(calls);
	});
});

describe("the operator command", () => {
	const ENV = { SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_ICEBERG_CATALOG_URL: "https://catalog.test/base", SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" };
	test("its grammar takes one command and its own arguments only", () => {
		expect(parseArgs(["write-period", DAY])).toMatchObject({ command: "write-period", day: DAY });
		expect(parseArgs(["maintain", "--dry-run"])).toMatchObject({ apply: false });
		for (const argv of [[], ["nope"], ["maintain"], ["maintain", "--dry-run", "--apply"], ["write-period"], ["write-period", "2026-13-01"], ["chain-parity", "x'; DROP"], ["health", "x"], ["drill", "--record"]]) expect(parseArgs(argv)).toBeNull();
	});
	test("off, which is the default, opens nothing for any command", async () => {
		const bucket = new MemoryBucket();
		const server = fakeCatalog("lake");
		for (const argv of [["health"], ["write-period", DAY], ["write-hours", `${DAY}T00:00Z`, `${NEXT}T00:00Z`], ["export-recall", DAY], ["attribution", DAY], ["chain-parity", DAY], ["maintain", "--apply"], ["drill"]]) {
			expect(await main(argv, { SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" }, { catalog: server.catalog, store: bucket })).toEqual({ code: 0, stdout: "SUBSTRATE_ICEBERG is off: nothing was opened\n", stderr: "" });
		}
		expect([server.requests, bucket.calls]).toEqual([[], []]);
	});
	test("shadow reports the write and commits nothing; enforce commits; the drill records its page", async () => {
		const s = await setup();
		const deps = { catalog: s.server.catalog, store: s.bucket, now: () => Date.parse("2026-12-05T00:00:00Z") };
		const shadow = await main(["write-period", DAY], { ...ENV, SUBSTRATE_ICEBERG: "shadow" }, deps);
		expect(shadow).toMatchObject({ code: 0, stdout: "ledger_events: would commit (shadow), 4 rows\nledger_periods: would commit (shadow), 1 rows\n" });
		expect(s.server.tables.size).toBe(0);
		expect(await main(["maintain", "--apply"], { ...ENV, SUBSTRATE_ICEBERG: "shadow" }, deps)).toMatchObject({ code: 2 });
		expect(await main(["write-period", DAY], ENV, deps)).toMatchObject({ code: 0, stdout: "ledger_events: committed, 4 rows\nledger_periods: committed, 1 rows\n" });
		expect(await main(["write-period", NEXT], ENV, deps)).toMatchObject({ code: 1, stdout: "" });
		expect(await main(["health"], ENV, deps)).toMatchObject({ code: 0, stdout: "catalog: ok\nbucket: ok\n" });
		const plan = await main(["maintain", "--dry-run"], ENV, deps);
		expect(plan.stdout).toContain("DRY RUN: nothing was changed");
		expect(plan.stdout).toContain("ledger_periods: 1 snapshots, 0 to expire, 0 files to compact");
		const dir = mkdtempSync(join(tmpdir(), "iceberg-drill-"));
		try {
			const file = join(dir, "timings.md");
			expect(await main(["drill", "--record", file], ENV, deps)).toMatchObject({ code: 0 });
			expect(readFileSync(file, "utf8")).toContain("**every period verified** over 1 periods and 4 events");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
	test("write-hours takes a window of whole UTC hours", () => {
		expect(parseArgs(["write-hours", `${DAY}T00:00Z`, `${DAY}T02:00:00.000Z`])).toMatchObject({ startMs: Date.parse(`${DAY}T00:00:00Z`), endMs: Date.parse(`${DAY}T02:00:00Z`) });
		for (const window of [[], [`${DAY}T00:00Z`], [DAY, NEXT], [`${DAY}T00:30Z`, `${DAY}T02:00Z`], [`${DAY}T02:00Z`, `${DAY}T02:00Z`], [`${DAY}T24:00Z`, `${NEXT}T02:00Z`]]) expect(parseArgs(["write-hours", ...window])).toBeNull();
	});
	test("write-hours: shadow plans the anchored hours, enforce commits them, a foreign RPC or row writes nothing", async () => {
		const s = await setup();
		const anchor = (hour: number, cluster = "devnet") => ({ period_start: `${DAY}T0${hour}:00:00.000Z`, period_end: `${DAY}T0${hour + 1}:00:00.000Z`, root: "a".repeat(64), event_count: 4, memo: "m", tx_sig: `sig${hour}`, signer: "s", cluster, slot: 1, anchored_at: `${DAY}T05:00:00.000Z`, stale_hashes: null });
		let anchors = [anchor(0), anchor(1)];
		const windows: number[][] = [];
		const ledger = {
			anchorsBetween: async (from: number, to: number) => {
				windows.push([from, to]);
				return anchors;
			},
		};
		const deps = { catalog: s.server.catalog, store: s.bucket, ledger, now: () => Date.parse("2026-12-05T00:00:00Z") };
		const argv = ["write-hours", `${DAY}T00:00Z`, `${DAY}T02:00Z`];
		expect(await main(argv, { ...ENV, SUBSTRATE_ICEBERG: "shadow" }, deps)).toEqual({ code: 0, stdout: "ledger_periods: would commit (shadow), 2 rows\n", stderr: "" });
		expect(windows).toEqual([[Date.parse(`${DAY}T00:00:00Z`), Date.parse(`${DAY}T02:00:00Z`)]]);
		const refused = await main(argv, { ...ENV, SOLANA_RPC_URL: "https://api.mainnet-beta.solana.com" }, deps);
		expect(refused).toMatchObject({ code: 2, stdout: "", stderr: expect.stringContaining("SOLANA_RPC_URL refused") });
		expect(windows).toHaveLength(1);
		anchors = [anchor(0), anchor(1, "mainnet-beta")];
		expect(await main(argv, ENV, deps)).toMatchObject({ code: 1, stdout: "" });
		expect(s.server.tables.size).toBe(0);
		anchors = [anchor(0), anchor(1)];
		expect(await main(argv, ENV, deps)).toEqual({ code: 0, stdout: "ledger_periods: committed, 2 rows\n", stderr: "" });
		expect(await s.rows(LEDGER_PERIODS)).toEqual([0, 1].map((hour) => expect.objectContaining({ grain: "hour", tx_sig: `sig${hour}`, cluster: "devnet", verdict: "anchored" })));
		expect(await main(argv, ENV, deps)).toMatchObject({ code: 0, stdout: "ledger_periods: already there, 2 rows\n" });
	});
	test("missing settings and a failing catalog are named without a value", async () => {
		expect(await main(["health"], { ...ENV, SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "" })).toMatchObject({ code: 2, stderr: expect.stringContaining("SUBSTRATE_LEDGER_ARCHIVE_BUCKET") });
		expect(await main(["health"], ENV)).toMatchObject({ code: 2, stderr: expect.stringContaining("SUBSTRATE_R2_ENDPOINT") });
		const server = fakeCatalog("lake");
		server.failWith = 403;
		const refused = await main(["drill"], ENV, { catalog: server.catalog, store: new MemoryBucket() });
		expect(refused).toEqual({ code: 3, stdout: "", stderr: "unavailable: the Iceberg catalog answered http 403\n" });
	});
});
