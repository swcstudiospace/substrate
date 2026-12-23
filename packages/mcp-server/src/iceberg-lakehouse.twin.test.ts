/**
 * The lakehouse against real services (`infra/iceberg-twin`, docs/ci.md "Live twin tests"): the Iceberg project's own REST catalog and
 * an S3 server, with ClickHouse and Databend reading what this repo's writer wrote. Each part skips when its variable is unset.
 * It works in a namespace of its own; the bucket and the keys are the twin's throwaway ones.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { databendFromEnv } from "./config.ts";
import { archiveOf, chainEvents } from "./iceberg-lakehouse-support.ts";
import { chainParity, DATABEND_LEDGER_EVENTS, exportRecallDay, restoreDrill, writePeriod } from "./iceberg-lakehouse.ts";
import { exportPeriod, verifyPeriod } from "./ledger-period-archive.ts";
import { ClickHousePlane, createClickHousePort } from "./planes/clickhouse.ts";
import { createDatabendClient, type DatabendClient } from "./planes/databend.ts";
import type { Row } from "./planes/iceberg-format.ts";
import { type IcebergTable, LEDGER_EVENTS, LEDGER_PERIODS, RECALL_EVENTS } from "./planes/iceberg-schema.ts";
import { COMPACT_MIN_FILES, createRestCatalog, KEEP_SNAPSHOTS, Lakehouse, SNAPSHOT_MAX_AGE_MS } from "./planes/iceberg.ts";
import { createR2Client, loadR2Settings } from "./r2.ts";
import { buildRecallEvent, ICEBERG_ATTRIBUTION_SQL, ICEBERG_RECALL_EVENTS_TABLE, RECALL_EVENTS_DDL, RECALL_EVENTS_TABLE, recallAttribution, toRow } from "./recall-telemetry.ts";
import { defined } from "./test-support.ts";

const CATALOG_URL = process.env.SUBSTRATE_TEST_ICEBERG_CATALOG_URL?.trim();
const S3_URL = process.env.SUBSTRATE_TEST_ICEBERG_S3_URL?.trim();
const CLICKHOUSE_URL = process.env.SUBSTRATE_TEST_CLICKHOUSE_URL?.trim();
const DATABEND_URL = process.env.SUBSTRATE_TEST_DATABEND_URL?.trim();
const LIVE = Boolean(CATALOG_URL && S3_URL);
if (!LIVE) console.log("skip: SUBSTRATE_TEST_ICEBERG_CATALOG_URL and SUBSTRATE_TEST_ICEBERG_S3_URL are unset; the live Iceberg twin tests are not run");

const BUCKET = "lakehouse";
const KEYS = { access: "twin-access", secret: "twin-secret" };
/** The bucket's and the catalog's addresses inside the twin's own network, where the engines run. */
const INNER_S3 = "http://s3:8333";
const INNER_CATALOG = "http://catalog:8181";
const DAY = "2026-12-01";
const NEXT = "2026-12-02";
const COMMIT = { commit: true } as const;

(LIVE ? describe : describe.skip)("the Iceberg twin", () => {
	const run = `ut_${Date.now().toString(36)}`;
	// `run` is interpolated as an identifier below; refuse anything that is not a plain identifier.
	if (!/^ut_[a-z0-9]+$/.test(run)) throw new Error("the twin run namespace is not a plain identifier");
	const store = LIVE ? createR2Client(defined(loadR2Settings({ SUBSTRATE_R2_ENDPOINT: S3_URL, SUBSTRATE_R2_ACCESS_KEY_ID: KEYS.access, SUBSTRATE_R2_SECRET_ACCESS_KEY: KEYS.secret })), BUCKET) : null;
	const catalog = createRestCatalog({ url: CATALOG_URL ?? "", warehouse: null, namespace: run });
	const clock = { ms: Date.now() };
	const lakehouse = () => new Lakehouse({ catalog, store: defined(store), bucket: BUCKET, now: () => clock.ms });
	const events = new Map([DAY, NEXT].map((day) => [day, chainEvents(day, 250)]));
	const archive = () => {
		const at = `${run}/`;
		const inner = defined(store);
		return archiveOf({ write: (key, data) => inner.write(at + key, data), exists: (key) => inner.exists(at + key), file: (key) => inner.file(at + key), delete: (key) => inner.delete(at + key) }, (day) => events.get(day) ?? []);
	};
	const rows = async (table: IcebergTable): Promise<Row[]> => (await Array.fromAsync(lakehouse().batches(table))).flat();

	beforeAll(async () => {
		for (const day of [DAY, NEXT]) {
			expect((await exportPeriod(archive(), day)).ok).toBe(true);
			expect(await writePeriod(archive(), lakehouse(), day, COMMIT)).toMatchObject({ ok: true, events: { state: "committed" }, period: { state: "committed" } });
		}
	}, 60_000);

	test("XFD-12: the catalog and the warehouse bucket answer the health check", async () => {
		await lakehouse().health();
	}, 30_000);

	test("XFD-13: the snapshot in the catalog holds exactly the manifest's hashes, and a second run adds none", async () => {
		const verified = await verifyPeriod(archive(), DAY);
		if (!verified.ok) throw new Error("the period did not verify");
		const { manifest } = verified.value;
		const day = (await rows(LEDGER_PERIODS)).find((row) => String(row.period_start).startsWith(DAY));
		expect(day).toMatchObject({ root: manifest.chain_head, archive_sha256: manifest.sha256, event_count: manifest.count, archived_at: manifest.created_at });
		expect((await rows(LEDGER_EVENTS)).filter((row) => String(row.ts).startsWith(DAY)).map((row) => row.hash)).toEqual(verified.value.events.map((event) => event.hash));
		expect(await writePeriod(archive(), lakehouse(), DAY, COMMIT)).toMatchObject({ events: { state: "present" }, period: { state: "present" } });
		expect(defined(await lakehouse().table(LEDGER_PERIODS)).snapshots).toHaveLength(2);
	}, 60_000);

	test("XFD-20: the drill rebuilds the index and verifies every period from the bucket and the catalog", async () => {
		const report = await restoreDrill(lakehouse(), archive().blobs);
		expect(report).toMatchObject({ periods: 2, events: 500, failures: [] });
	}, 60_000);

	(DATABEND_URL ? test : test.skip)("XFD-16: Databend finds the same rows, hashes and chain over Iceberg as over the warehouse table", async () => {
		const client = createDatabendClient(databendFromEnv({ DATABEND_URL, DATABEND_USER: "twin", DATABEND_PASSWORD: KEYS.secret, SUBSTRATE_DATABEND_TIMEOUT_MS: "60000" }));
		const sql = async (text: string): Promise<void> => {
			expect({ text: text.slice(0, 60), answer: await client.query(text, 60_000) }).toMatchObject({ answer: { ok: true } });
		};
		// The production names, pointed at this run's namespace.
		const scoped: Pick<DatabendClient, "query"> = { query: (text, ms) => client.query(text.replaceAll(DATABEND_LEDGER_EVENTS, `${run}.${run}.ledger_events`), ms) };
		const lit = (value: string): string => `'${value.replace(/\\/g, "\\\\").replace(/'/g, "''")}'`;
		await sql(`CREATE DATABASE ${run}`);
		await sql(`CREATE CATALOG ${run} TYPE = ICEBERG CONNECTION = (TYPE = 'rest' ADDRESS = ${lit(INNER_CATALOG)} WAREHOUSE = ${lit(`s3://${BUCKET}/warehouse`)} "s3.endpoint" = ${lit(INNER_S3)} "s3.access-key-id" = ${lit(KEYS.access)} "s3.secret-access-key" = ${lit(KEYS.secret)} "s3.region" = 'us-east-1')`);
		try {
			await sql(`CREATE TABLE ${run}.wh_events (event_id STRING, ts TIMESTAMP, session_id STRING, hash STRING, prev STRING)`);
			const values = (day: string): string => defined(events.get(day)).map((e) => `(${lit(e.id)}, ${lit(e.ts.replace("T", " ").replace("Z", ""))}, ${lit(e.session_id)}, ${lit(e.hash)}, ${lit(e.prev ?? "")})`).join(", ");
			await sql(`INSERT INTO ${run}.wh_events VALUES ${values(DAY)}`);
			await sql(`INSERT INTO ${run}.wh_events VALUES ${values(NEXT)}`);
			expect(await chainParity(scoped, run, DAY)).toEqual({ localRows: 250, icebergRows: 250, mismatched: 0, localBreaks: 0, icebergBreaks: 0, match: true });
			// A changed hash on one side is found by both measures.
			await sql(`UPDATE ${run}.wh_events SET hash = 'edited' WHERE event_id = ${lit(`${DAY}-00010`)}`);
			expect(await chainParity(scoped, run, DAY)).toMatchObject({ mismatched: 1, localBreaks: 1, icebergBreaks: 0, match: false });
			expect(await chainParity(scoped, run, NEXT)).toMatchObject({ match: true });
		} finally {
			await client.query(`DROP CATALOG IF EXISTS ${run}`, 60_000);
			await client.query(`DROP DATABASE IF EXISTS ${run}`, 60_000);
		}
	}, 120_000);

	describe.skipIf(!CLICKHOUSE_URL)("ClickHouse", () => {
		const url = CLICKHOUSE_URL ?? "";
		const operator = async (sql: string, db = run): Promise<void> => {
			const response = await fetch(`${url}/?database=${db}`, { method: "POST", body: sql, signal: AbortSignal.timeout(30_000) });
			if (!response.ok) throw new Error((await response.text()).slice(0, 400));
		};
		const inDatabase = ((target: string, init: RequestInit = {}) => fetch(target, { ...init, headers: { ...(init.headers as Record<string, string>), "x-clickhouse-database": run } })) as unknown as typeof fetch;
		const port = createClickHousePort(url, {}, inDatabase);
		const plane = new ClickHousePlane({ mode: "shadow", port, deadlineMs: 20_000 });
		beforeAll(async () => operator(`CREATE DATABASE ${run}`, "default"));
		afterAll(async () => operator(`DROP DATABASE IF EXISTS ${run}`, "default"));

		test("XFD-17: recall telemetry in Iceberg gives the aggregates of the live table, and every write is refused", async () => {
			await operator(RECALL_EVENTS_DDL);
			const events = Array.from({ length: 40 }, (_, i) => buildRecallEvent({ surface: i % 2 ? "omp" : "grok", query: `q${i}`, scope: "repo:x", entries: i, derived: 1, degraded: i % 4 === 0, latencyMs: 10 * i, hybrid: "off", atMs: Date.parse(`${DAY}T03:00:00Z`) + i }));
			// Sent twice: the live table merges the copies, and the export must too.
			for (const _ of [0, 1]) expect(await plane.insertRows(RECALL_EVENTS_TABLE, events.map(toRow))).toMatchObject({ ok: true });
			expect(await exportRecallDay(plane, lakehouse(), DAY, { ...COMMIT, nowMs: Date.parse(`${NEXT}T00:00:00Z`) })).toEqual({ state: "committed", rows: 40 });
			const { location } = defined(await lakehouse().table(RECALL_EVENTS));
			await operator(`CREATE TABLE ${ICEBERG_RECALL_EVENTS_TABLE} ENGINE = IcebergS3('${location.replace(`s3://${BUCKET}`, `${INNER_S3}/${BUCKET}`)}/', '${KEYS.access}', '${KEYS.secret}')`);
			const window = { since: new Date(`${DAY}T00:00:00Z`), until: new Date(`${NEXT}T00:00:00Z`) };
			const live = await recallAttribution(plane, window);
			expect(live).toMatchObject({ ok: true, rows: [{ recalls: 20 }, { recalls: 20 }] });
			expect(await recallAttribution(plane, window, ICEBERG_ATTRIBUTION_SQL)).toEqual(live);
			for (const sql of [`INSERT INTO ${ICEBERG_RECALL_EVENTS_TABLE} SELECT * FROM ${ICEBERG_RECALL_EVENTS_TABLE}`, `DROP TABLE ${ICEBERG_RECALL_EVENTS_TABLE}`]) {
				await expect(plane.query(sql)).rejects.toThrow("ClickHouse statement must");
				// Behind the guard, the query path's readonly=1 makes the server refuse too.
				await expect(port.query(sql, {}, { maxResultRows: 1, maxExecutionSeconds: 5 })).rejects.toThrow("clickhouse http");
			}
		}, 120_000);
	});

	test("XFD-15: a dry run changes nothing; applied, the catalog takes the compaction and the expiry and the rows stay", async () => {
		const table: IcebergTable = { ...LEDGER_EVENTS, name: "maintained" };
		for (let n = 0; n < COMPACT_MIN_FILES; n++) await lakehouse().append(table, `b${n}`, [{ session_id: "s", ts: `${DAY}T00:00:0${n}.000Z`, event_id: `m${n}`, hash: "h", prev: "" }], COMMIT);
		const before = await rows(table);
		const state = await lakehouse().table(table);
		clock.ms += SNAPSHOT_MAX_AGE_MS + 60_000;
		try {
			const plan = await lakehouse().planMaintenance(table);
			expect(plan.expire).toHaveLength(COMPACT_MIN_FILES - KEEP_SNAPSHOTS);
			expect(plan.compact).toHaveLength(COMPACT_MIN_FILES);
			expect(await lakehouse().table(table)).toEqual(state);
			expect(await lakehouse().applyMaintenance(table)).toEqual(plan);
			expect(await rows(table)).toEqual(before);
			expect(await Array.fromAsync(lakehouse().batches(table))).toHaveLength(1);
			const ids = defined(await lakehouse().table(table)).snapshots.map(({ id }) => id);
			expect(ids).toHaveLength(KEEP_SNAPSHOTS + 1);
			for (const id of plan.expire) expect(ids).not.toContain(id);
		} finally {
			clock.ms = Date.now();
		}
	}, 120_000);
});
