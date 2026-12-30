/**
 * Doubles for the lakehouse features at their real client boundaries: Databend as an HTTP server and the source database as a tagged
 * template, both over a real SQL engine; the Iceberg catalog and bucket of the plane's own test support; and the ledger reader.
 */
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { merkleRootHex } from "@substrate/ledger";
import type { SQL } from "bun";
import { z } from "zod";
import type { SubstrateConfig } from "../../../config.ts";
import { stub } from "../../../test-support.ts";
import { openLakehouse } from "../../../iceberg-lakehouse-open.ts";
import { fakeCatalog, MemoryBucket } from "../../../planes/iceberg-test-support.ts";
import type { Lakehouse } from "../../../planes/iceberg.ts";
import type { Substrate } from "../../../service.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureId, TestHarness } from "../../engine/types.ts";
import { lakehouseModules } from "./index.ts";
import { RELEASED_COLUMNS } from "./released.ts";
import type { LakehouseOptions } from "./shared.ts";

export const OPERATOR: Actor = { surface: "omp", isOperator: true, isServer: false };
export const SECOND_OPERATOR: Actor = { surface: "codex", isOperator: true, isServer: false };
export const START = Date.parse("2026-12-28T10:30:00.000Z");
export const DB = "substrate_warehouse";

export interface Clock {
	ms: number;
	now(): Date;
	iso(): string;
}

const clock = (): Clock => ({
	ms: START,
	now() {
		return new Date(this.ms);
	},
	iso() {
		return new Date(this.ms).toISOString();
	},
});

/** The index database: the three tables the lakehouse features read, behind the tagged-template client. */
function fakeSource(time: () => string): { db: Database; sql: SQL } {
	const db = new Database(":memory:");
	db.run("CREATE TABLE memory_entries (id TEXT, subject TEXT, body TEXT, scope TEXT, kind TEXT, writer TEXT, actor TEXT, graph_id TEXT, repo TEXT, created TEXT, superseded_by TEXT)");
	db.run("CREATE TABLE graph_nodes (graph_id TEXT, node_id TEXT, linear_identifier TEXT, state TEXT, claimed_by TEXT, claimed_at TEXT, lease_heartbeat_at TEXT)");
	db.run("CREATE TABLE tool_call_receipts (receipt_id TEXT, call_id TEXT, tool TEXT, member TEXT, outcome TEXT, started_at TEXT, duration_ms REAL, args_digest TEXT, args_keys TEXT, result_digest TEXT, summary TEXT, surface TEXT, session_id TEXT, repo TEXT, graph_id TEXT, node_id TEXT, event_id TEXT, event_hash TEXT, recorded_at TEXT)");
	const sql = async (strings: TemplateStringsArray, ...values: SQLQueryBindings[]) => {
		let text = strings.join("?");
		if (text.includes("as now")) return [{ now: time() }];
		text = text
			.replaceAll("to_jsonb(args_keys)::text", "args_keys")
			.replaceAll("::timestamptz", "")
			.replaceAll("::text::jsonb", "")
			.replaceAll("date_trunc('hour', started_at)", "strftime('%Y-%m-%dT%H:00:00.000Z', started_at)")
			.replaceAll("select jsonb_array_elements_text(?)", "select value from json_each(?)");
		return db.query(text).all(...values);
	};
	return { db, sql: stub<SQL>(sql) };
}

export interface FakeWarehouse {
	readonly db: Database;
	readonly fetch: typeof fetch;
	/** Every statement fails to be answered while set. */
	down: boolean;
	/** The next statement containing this fails once. */
	failOnce: string | null;
	grants: string[];
	readonly bytes: Map<string, number>;
	/** Retained snapshots by table; each is a copy named `<table>__<id>`. */
	readonly snapshots: Map<string, { id: string; timestamp: string }[]>;
	/** Creates `table` with the declared columns, or the given ones. */
	table(table: string, columns?: string): void;
	count(table: string, where?: string): number;
}

const SQL_TYPES = { string: "VARCHAR", number: "BIGINT", time: "TIMESTAMP" } as const;
const statement = z.object({ sql: z.string() });

function fakeWarehouse(): FakeWarehouse {
	const db = new Database(":memory:");
	db.run(`ATTACH ':memory:' AS ${DB}`);
	const run = (sql: string): Record<string, unknown>[] => {
		if (sql.includes("system.columns")) {
			const table = /table = '(\w+)'/.exec(sql)?.[1] ?? "";
			return db.query(`SELECT name, type AS data_type FROM pragma_table_info('${table}', '${DB}')`).all() as Record<string, unknown>[];
		}
		if (sql.includes("system.tables")) {
			const bytes = fake.bytes.get(/name = '(\w+)'/.exec(sql)?.[1] ?? "");
			return bytes === undefined ? [] : [{ bytes }];
		}
		if (sql.startsWith("SHOW GRANTS")) return fake.grants.map((grant) => ({ Grants: grant }));
		if (sql.includes("fuse_snapshot")) {
			const table = /'\w+', '(\w+)'/.exec(sql)?.[1] ?? "";
			return (fake.snapshots.get(table) ?? []).map(({ id, timestamp }) => ({ snapshot_id: id, timestamp }));
		}
		if (sql.startsWith("OPTIMIZE")) {
			const table = /\.(\w+) PURGE/.exec(sql)?.[1] ?? "";
			const cutoff = /TIMESTAMP => '([^']+)'/.exec(sql)?.[1] ?? "";
			fake.snapshots.set(table, (fake.snapshots.get(table) ?? []).filter((snapshot) => snapshot.timestamp >= cutoff));
			return [];
		}
		return db.query(sql.replace(/(\w+) AT \(SNAPSHOT => '(\w+)'\)/, "$1__$2")).all() as Record<string, unknown>[];
	};
	const handle = async (_input: string, init: RequestInit): Promise<Response> => {
		const { sql } = statement.parse(JSON.parse(String(init.body)));
		if (fake.down) return new Response("", { status: 503 });
		if (fake.failOnce !== null && sql.includes(fake.failOnce)) {
			fake.failOnce = null;
			return new Response("", { status: 503 });
		}
		const rows = run(sql);
		const names = Object.keys(rows[0] ?? {});
		return Response.json({ state: "Succeeded", schema: names.map((name) => ({ name, type: "String" })), data: rows.map((row) => names.map((name) => row[name])), error: null });
	};
	const fake: FakeWarehouse = {
		db,
		fetch: stub<typeof fetch>(handle),
		down: false,
		failOnce: null,
		grants: [],
		bytes: new Map(),
		snapshots: new Map(),
		table(table, columns) {
			const declared = columns ?? RELEASED_COLUMNS.filter((column) => column.table === table).map((column) => `"${column.column}" ${SQL_TYPES[column.type]}`).join(", ");
			db.run(`CREATE TABLE ${DB}.${table} (${declared})`);
		},
		count(table, where = "1 = 1") {
			return (db.query(`SELECT count(*) AS n FROM ${DB}.${table} WHERE ${where}`).get() as { n: number }).n;
		},
	};
	return fake;
}

/** One anchored ledger hour: two events whose root the anchor row carries. */
function fakeLedger() {
	const anchored = new Set<string>();
	const leaves = (startMs: number) => [1, 2].map((n) => ({ event_id: `evt-${startMs}-${n}`, ingested_at: startMs + n, hash: String(n).repeat(64) }));
	const anchor = (startMs: number) => ({ period_start: new Date(startMs).toISOString(), period_end: new Date(startMs + 3_600_000).toISOString(), root: merkleRootHex(leaves(startMs).map((leaf) => leaf.hash)), event_count: 2, memo: "", tx_sig: "sig", signer: "signer", cluster: "devnet" });
	return {
		anchored,
		greptime: {
			anchorForPeriod: async (startMs: number) => (anchored.has(new Date(startMs).toISOString()) ? anchor(startMs) : null),
			anchorsBetween: async (from: number, to: number) => [...anchored].map((hour) => Date.parse(hour)).filter((ms) => ms >= from && ms < to).sort().map(anchor),
			hourLeaves: async (startMs: number) => leaves(startMs),
		},
	};
}

export interface World {
	readonly clock: Clock;
	/** The source database's clock; follows `clock` until set. */
	sourceTime: string | null;
	readonly source: Database;
	readonly warehouse: FakeWarehouse;
	readonly catalog: ReturnType<typeof fakeCatalog>;
	readonly bucket: MemoryBucket;
	readonly anchored: Set<string>;
	readonly harness: TestHarness;
	readonly lake: Lakehouse;
}

export interface WorldOptions {
	readonly features?: readonly FeatureId[];
	readonly lakehouse?: boolean;
	/** Mutable: the modules read `release` and `columns` as they go. */
	readonly options?: LakehouseOptions;
	readonly ledger?: readonly SubstrateEvent[];
}

export function world(setup: WorldOptions = {}): World {
	const time = clock();
	const warehouse = fakeWarehouse();
	const bucket = new MemoryBucket();
	const catalog = fakeCatalog("lake");
	const ledger = fakeLedger();
	const seams = { catalog: catalog.catalog, store: bucket, now: () => time.ms, list: async (prefix: string) => [...bucket.map].filter(([key]) => key.startsWith(prefix)).map(([key, bytes]) => ({ key, bytes: bytes.byteLength })) };
	const env = setup.lakehouse === false ? {} : { SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_ICEBERG_CATALOG_URL: "https://catalog.test/base", SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" };
	const opened = openLakehouse({ SUBSTRATE_ICEBERG: "enforce", SUBSTRATE_ICEBERG_CATALOG_URL: "https://catalog.test/base", SUBSTRATE_LEDGER_ARCHIVE_BUCKET: "lake" }, seams);
	if (opened === null || typeof opened === "string") throw new Error("the test lakehouse did not open");
	const state: { sourceTime: string | null } = { sourceTime: null };
	const source = fakeSource(() => state.sourceTime ?? time.iso());
	const options = Object.assign(setup.options ?? {}, { fetch: warehouse.fetch, lakehouse: seams, env: { ...env, ...setup.options?.env } });
	const modules = lakehouseModules(options).filter((module) => setup.features?.includes(module.id) ?? true);
	const config = stub<SubstrateConfig>({
		// `omp` holds an operator token, so its governed-forget notes are trusted.
		tokens: new Map([["operator-token", "omp"]]),
		operatorTokens: new Set(["operator-token"]),
		toolReceipts: true,
		databend: { url: "http://warehouse.test", user: "root", database: DB, timeoutMs: 1000 },
		solana: { rpcUrl: "https://api.devnet.solana.com", problem: null },
	});
	const harness = testHarness(modules, { now: () => time.now(), sql: source.sql, config, substrate: stub<Substrate>({ greptime: ledger.greptime }), ...(setup.ledger === undefined ? {} : { ledger: setup.ledger }) });
	return {
		clock: time,
		get sourceTime() {
			return state.sourceTime;
		},
		set sourceTime(value) {
			state.sourceTime = value;
		},
		source: source.db,
		warehouse,
		catalog,
		bucket,
		anchored: ledger.anchored,
		harness,
		lake: opened.lake,
	};
}

export function memory(source: Database, id: string, created: string, supersededBy: string | null = null): void {
	source.run("INSERT INTO memory_entries VALUES (?, ?, ?, 'scope', 'note', 'omp', 'agent', '', 'o/r', ?, ?)", [id, `subject ${id}`, `body ${id}`, created, supersededBy]);
}

export function receipt(source: Database, id: string, startedAt: string, recordedAt = startedAt, durationMs = 12): void {
	source.run("INSERT INTO tool_call_receipts VALUES (?, ?, 'read', NULL, 'ok', ?, ?, 'digest', '[\"path\"]', NULL, NULL, 'omp', 'session', 'o/r', NULL, NULL, ?, 'hash', ?)", [id, `call-${id}`, startedAt, durationMs, `event-${id}`, recordedAt]);
}

/** How many times an emitted event names `name`. */
export const emitted = (harness: TestHarness, name: string): number => harness.emitted.filter((event) => JSON.stringify(event).includes(name)).length;
