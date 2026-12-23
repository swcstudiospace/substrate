/**
 * ClickHouse schema and telemetry proofs. The rules and the runbook lock always run. The live half runs only when
 * `SUBSTRATE_TEST_CLICKHOUSE_URL` names a scratch ClickHouse: it works in a database of its own and drops it. With
 * `SUBSTRATE_TEST_REDPANDA_PROXY_URL` set as well, the telemetry goes through a real broker instead of the fake one.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CLICKHOUSE_MIGRATIONS, type ClickHouseMigration, migrationProblem } from "./clickhouse-migrations.ts";
import { BatchInserter, ClickHousePlane, createClickHousePort } from "./planes/clickhouse.ts";
import { RedpandaPlane, createFakeRedpandaPort, createRedpandaPort } from "./planes/redpanda.ts";
import { RECALL_EVENTS_TABLE, RECALL_TELEMETRY_TOPIC, buildRecallEvent, createTelemetrySink, publishRecallEvent, recallAttribution, toRow } from "./recall-telemetry.ts";
import { defined } from "./test-support.ts";

const LIVE_URL = process.env.SUBSTRATE_TEST_CLICKHOUSE_URL?.trim();
const PROXY_URL = process.env.SUBSTRATE_TEST_REDPANDA_PROXY_URL?.trim();
if (!LIVE_URL) console.log("skip: SUBSTRATE_TEST_CLICKHOUSE_URL is unset; the live ClickHouse twin tests are not run");

/** An expand and its later contract, as a release would ship them; not in the applied list. */
const EXPAND: ClickHouseMigration = { id: "0002-recall-intent", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent LowCardinality(String) DEFAULT ''"], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent"] };
const CONTRACT: ClickHouseMigration = { id: "0003-drop-hybrid", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP COLUMN hybrid"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid LowCardinality(String) AFTER latency_ms"] };

describe("ClickHouse migrations (XFD-64)", () => {
	test("the shipped list and the sample pairs keep the rules", () => {
		expect(migrationProblem(CLICKHOUSE_MIGRATIONS)).toBeNull();
		expect(migrationProblem([...CLICKHOUSE_MIGRATIONS, EXPAND, CONTRACT])).toBeNull();
	});
	test("an expand that removes or rewrites, a foreign table, a second statement, a missing down and a reused id are refused", () => {
		const bad = (over: Partial<ClickHouseMigration>) => migrationProblem([{ ...EXPAND, ...over }]);
		for (const sql of ["ALTER TABLE substrate_recall_events DROP COLUMN hybrid", "ALTER TABLE substrate_recall_events MODIFY COLUMN entries UInt32", "ALTER TABLE substrate_recall_events ADD COLUMN x String, DROP COLUMN hybrid"]) expect(bad({ up: [sql] })).toContain("may only add");
		for (const sql of ["DROP TABLE users", "TRUNCATE TABLE substrate_recall_events", "ALTER TABLE substrate_recall_events DROP COLUMN intent; DROP TABLE users"]) expect(bad({ down: [sql] })).toContain("one CREATE, ALTER or DROP TABLE");
		expect(bad({ down: ["DROP TABLE substrate_other"] })).toContain("a down statement must name a table its up statement changed");
		expect(bad({ down: [] })).toContain("both an up and a down");
		expect(migrationProblem([EXPAND, EXPAND])).toContain("ascend");
		expect(migrationProblem([{ id: "0002-dup", phase: "expand", up: ["CREATE TABLE substrate_dup (n UInt8)", "CREATE TABLE substrate_dup (n UInt8)"], down: ["DROP TABLE substrate_dup"] }])).toContain("may only add a new table");
	});
	test("a down that is not the inverse of its up for a table or index is refused, and the true inverses pass", () => {
		const mig = (over: Partial<ClickHouseMigration>): string | null => migrationProblem([{ id: "0002-inv", phase: "expand", up: [`CREATE TABLE substrate_inv (n UInt8)`], down: [`DROP TABLE substrate_inv`], ...over }]);
		expect(mig({})).toBeNull();
		expect(mig({ down: [`ALTER TABLE substrate_inv ADD COLUMN x String`] })).toContain("created table must be dropped by the down");
		expect(mig({ down: [`DROP TABLE substrate_other`] })).not.toBeNull();
		const idxUp = "ALTER TABLE substrate_recall_events ADD INDEX idx_intent intent TYPE bloom_filter GRANULARITY 1";
		expect(migrationProblem([{ id: "0002-idx", phase: "expand", up: [idxUp], down: ["ALTER TABLE substrate_recall_events DROP INDEX idx_intent"] }])).toBeNull();
		expect(migrationProblem([{ id: "0002-idx", phase: "expand", up: [idxUp], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent"] }])).toContain("added index must be dropped by the down");
		expect(migrationProblem([{ id: "0002-idx", phase: "expand", up: [idxUp], down: ["ALTER TABLE substrate_recall_events DROP INDEX other_idx"] }])).toContain("added index must be dropped by the down");
		expect(migrationProblem([{ id: "0002-dropidx", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP INDEX idx_intent"], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent"] }])).toContain("dropped index must be re-added by the down");
		expect(migrationProblem([{ id: "0002-dropidx", phase: "contract", up: [`ALTER TABLE ${RECALL_EVENTS_TABLE} DROP INDEX idx_intent`], down: [idxUp] }])).toBeNull();
		expect(migrationProblem([{ id: "0002-droptab", phase: "contract", up: [`DROP TABLE substrate_inv`], down: [`ALTER TABLE substrate_inv ADD COLUMN x String`] }])).toContain("dropped table must be re-created by the down");
		expect(migrationProblem([{ id: "0002-droptab2", phase: "contract", up: [`DROP TABLE substrate_inv`], down: [`CREATE TABLE substrate_inv (other String)`] }])).toContain("a dropped table must be re-created by the down");
	});
	test("a multi-clause ALTER in a contract up or any down is refused, and every clause is checked", () => {
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP COLUMN a, DROP COLUMN b"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN a String"] }])).not.toBeNull();
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP COLUMN a, DROP COLUMN b"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN a String", "ALTER TABLE substrate_recall_events ADD COLUMN b String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String"], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent, DROP COLUMN hybrid"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String", "ALTER TABLE substrate_recall_events ADD COLUMN extra String"], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent, DROP COLUMN extra"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DELETE WHERE hybrid = 'x', DROP COLUMN hybrid"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events UPDATE hybrid = 'x' WHERE hybrid = 'y', DROP COLUMN hybrid"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String"], down: ["ALTER TABLE substrate_recall_events DELETE WHERE intent = 'x', DROP COLUMN intent"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String"], down: ["ALTER TABLE substrate_recall_events UPDATE intent = 'x' WHERE intent = 'y', DROP COLUMN intent"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP a, DROP b"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN a String", "ALTER TABLE substrate_recall_events ADD COLUMN b String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String", "ALTER TABLE substrate_recall_events ADD COLUMN extra String"], down: ["ALTER TABLE substrate_recall_events DROP intent, DROP extra"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP hybrid, DELETE WHERE hybrid = 'x'"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP hybrid, UPDATE hybrid = 'x' WHERE hybrid = 'y'"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String"], down: ["ALTER TABLE substrate_recall_events DROP intent, DELETE WHERE intent = 'x'"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String"], down: ["ALTER TABLE substrate_recall_events DROP intent, UPDATE intent = 'x' WHERE intent = 'y'"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "expand", up: ["ALTER TABLE substrate_recall_events ADD COLUMN intent String, COMMENT COLUMN intent 'x'"], down: ["ALTER TABLE substrate_recall_events DROP COLUMN intent"] }])).toContain("may only add");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events, DROP COLUMN hybrid"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
		expect(migrationProblem([{ id: "0002-multi", phase: "contract", up: ["ALTER TABLE substrate_recall_events DROP COLUMN hybrid,"], down: ["ALTER TABLE substrate_recall_events ADD COLUMN hybrid String"] }])).toContain("one clause");
	});
	test("the runbook an operator applies holds each shipped statement", () => {
		const runbook = readFileSync(new URL("../../../docs/runbooks/clickhouse-telemetry.md", import.meta.url), "utf8");
		for (const { id, up, down } of CLICKHOUSE_MIGRATIONS) for (const text of [id, ...up, ...down]) expect(runbook).toContain(text);
	});
});

(LIVE_URL ? describe : describe.skip)("ClickHouse live twin", () => {
	const database = `ut_xfd_${Date.now().toString(36)}_${process.pid.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
	// Identifiers cannot be bound parameters in ClickHouse DDL, so every interpolated identifier goes through this one checked quoting helper.
	const quoteIdentifier = (name: string): string => { if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`not a plain identifier: ${name}`); return `\`${name}\``; };
	const scratchDatabase = quoteIdentifier(database);
	const url = LIVE_URL ?? "";
	/** The operator's hand: raw statements the plane client refuses to send. */
	const operator = async (sql: string, db = database): Promise<string> => {
		const response = await fetch(`${url}/?database=${db}`, { method: "POST", body: sql, signal: AbortSignal.timeout(20_000) });
		const text = await response.text();
		if (!response.ok) throw new Error(text.slice(0, 300));
		return text;
	};
	const inDatabase = ((target: string, init: RequestInit = {}) => fetch(target, { ...init, headers: { ...(init.headers as Record<string, string>), "x-clickhouse-database": database } })) as unknown as typeof fetch;
	const port = createClickHousePort(url, {}, inDatabase);
	const plane = new ClickHousePlane({ mode: "shadow", port, deadlineMs: 10_000 });
	const schema = () => operator("SHOW CREATE TABLE substrate_recall_events");
	const applyAll = async (statements: readonly string[]) => {
		for (const sql of statements) await operator(sql);
	};

	beforeAll(async () => {
		defined(LIVE_URL, "SUBSTRATE_TEST_CLICKHOUSE_URL");
		await operator(`CREATE DATABASE ${scratchDatabase}`, "default");
	});
	afterAll(async () => {
		await operator(`DROP DATABASE IF EXISTS ${scratchDatabase}`, "default");
	});

	/** The client guard refuses DDL before sending; behind it, the query path's `readonly=1` makes the server refuse too. */
	const guardHolds = async () => {
		for (const sql of ["DROP TABLE substrate_recall_events", "ALTER TABLE substrate_recall_events DROP COLUMN entries"]) {
			await expect(plane.query(sql)).rejects.toThrow("SELECT or WITH");
			await expect(port.query(sql, {}, { maxResultRows: 1, maxExecutionSeconds: 1 })).rejects.toThrow("clickhouse http");
		}
		expect(await plane.query(`SELECT count() AS n FROM ${quoteIdentifier(RECALL_EVENTS_TABLE)}`)).toMatchObject({ ok: true });
	};

	test("XFD-64: each pair applied then rolled back returns the schema byte for byte, rows kept, with the read-only guard holding", async () => {
		const tables = () => operator("SHOW TABLES");
		await operator("DROP TABLE IF EXISTS substrate_recall_events");
		const empty = await tables();
		for (const { up, down } of CLICKHOUSE_MIGRATIONS) {
			await applyAll(up);
			await guardHolds();
			await applyAll(down);
		}
		expect(await tables()).toBe(empty);

		for (const { up } of CLICKHOUSE_MIGRATIONS) await applyAll(up);
		const before = await schema();
		const row = toRow(buildRecallEvent({ surface: "omp", query: "q", scope: undefined, entries: 1, derived: 0, degraded: false, latencyMs: 5, hybrid: "off", atMs: Date.now() }));
		expect(await plane.insertRows(RECALL_EVENTS_TABLE, [row])).toEqual({ ok: true, value: 1 });
		for (const { up, down } of [EXPAND, CONTRACT]) {
			await applyAll(up);
			expect(await schema()).not.toBe(before);
			await guardHolds();
			await applyAll(down);
			expect(await schema()).toBe(before);
			await guardHolds();
		}
		expect(await plane.query("SELECT surface, entries FROM substrate_recall_events FINAL")).toEqual({ ok: true, value: [{ surface: "omp", entries: 1 }] });
		await operator("TRUNCATE TABLE substrate_recall_events");
	}, 60_000);

	test("XFD-61: a published recall event lands as one row of the v1.18 table and is read back by the attribution query", async () => {
		await operator("DROP TABLE IF EXISTS substrate_recall_events");
		for (const { up } of CLICKHOUSE_MIGRATIONS) await applyAll(up);
		const redpanda = new RedpandaPlane({ mode: "shadow", port: PROXY_URL ? createRedpandaPort(PROXY_URL) : createFakeRedpandaPort(), deadlineMs: 15_000 });
		const surface = `ut-${database}`;
		const atMs = Date.now();
		const event = buildRecallEvent({ surface, query: "secret question", scope: "repo:acme", entries: 3, derived: 2, degraded: true, latencyMs: 41, hybrid: "shadow", atMs });
		// A redelivery and a second event: two rows, not three.
		for (const e of [event, event, buildRecallEvent({ surface, query: "another", scope: undefined, entries: 1, derived: 0, degraded: false, latencyMs: 11, hybrid: "off", atMs: atMs + 1 })]) expect(await publishRecallEvent(redpanda, e)).toBe("published");
		const sink = createTelemetrySink({ redpanda, inserter: new BatchInserter({ plane }) });
		const mine = async () => {
			const read = await plane.query("SELECT * FROM substrate_recall_events FINAL WHERE surface = {surface:String} ORDER BY at", { surface });
			return read.ok ? read.value : [];
		};
		try {
			for (let round = 0; round < 20 && (await mine()).length < 2; round++) expect(["committed", "empty"]).toContain(await sink.runOnce());
			const rows = await mine();
			expect(rows).toHaveLength(2);
			expect(rows[0]).toEqual(toRow(event));
			expect(JSON.stringify(rows)).not.toContain("secret");
			const report = await recallAttribution(plane, { since: new Date(atMs - 60_000), until: new Date(atMs + 60_000) });
			expect(report.ok && report.rows.find((r) => r.surface === surface)).toMatchObject({ recalls: 2, avgEntries: 2, avgDerived: 1, degradedRate: 0.5 });
		} finally {
			await redpanda.close();
		}
		expect(RECALL_TELEMETRY_TOPIC).toBe("fabric-telemetry.recall");
	}, 60_000);
});
