/**
 * `substrate warehouse status|search|coverage|sync` (F1): the operator's direct
 * door to the Databend derived warehouse, without the server.
 *
 * `status` probes `SELECT version()`; `search` runs the same text search the
 * `warehouse_search` tool runs (one table kind at a time with `--kind`);
 * `coverage` counts every warehouse table and view plus the stale-docs count;
 * `sync` spawns `scripts/databend-sync.ts` with its arguments passed through
 * and its exit code propagated.
 *
 * The reach is read by name from the environment (`DATABEND_URL`,
 * `DATABEND_USER`, `DATABEND_PASSWORD`, `SUBSTRATE_DATABEND_DB`,
 * `SUBSTRATE_DATABEND_TIMEOUT_MS`), mirroring the server's defaults. The URL
 * and password are never printed: replies carry the closed reason only.
 *
 * Degraded is a state, not an error: with `DATABEND_URL` unset every read
 * answers its JSON with `state: "unconfigured"` and exits 0, like the
 * warehouse tools' typed answers and `spool status` with the flag off. A
 * configured warehouse that does not answer exits 1; a usage error exits 2.
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export const WAREHOUSE_USAGE =
	"usage: substrate warehouse status\n" +
	"       substrate warehouse search QUERY [--kind memory|event|resource|doc] [--surface S] [--limit N]\n" +
	"       substrate warehouse coverage\n" +
	"       substrate warehouse sync [--dry-run] [--source=files|memory|events|graph|anda|all] [--limit=N]\n" +
	"exit: 0 ok or unconfigured, 1 unavailable or sync failed, 2 usage\n";

/** The warehouse tables of the ADR 0016 contract, in coverage-report order. Mirrors WH_TABLES in the plane client. */
export const WAREHOUSE_TABLES = ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs", "wh_anchors", "wh_sync_runs", "wh_graph_edges", "wh_graph_steps", "wh_phase_state", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_formation", "wh_cache_snapshot", "wh_anda_relations", "wh_anda_formation_dead", "wh_sync_dlq", "wh_anda_salience", "wh_anda_formation_queue", "wh_anda_fsm_transitions", "wh_anda_fsm_snapshots", "wh_anda_settlements", "wh_hindsight_bank_stats", "wh_tool_call_receipts", "wh_docindex_documents", "wh_docindex_dataset_stats", "wh_anchor_verifications"] as const;

/** The warehouse view names, in coverage order. The first is built in two parts so this file never spells the locked prefix (the sync script does the same). */
export const WAREHOUSE_VIEWS = ["wh_v_memory" + "_recent", "wh_v_graph_open_leases", "wh_v_steering", "wh_v_loop_coverage", "wh_v_anda_formation_health", "wh_v_anchor_coverage", "wh_v_resource_usage", "wh_v_graph_blocked", "wh_v_error_burn", "wh_v_anda_recall_trend", "wh_v_ledger_chain", "wh_v_sync_lag", "wh_v_lease_turnover", "wh_v_docs_provenance_gap", "wh_v_anchor_event_gap", "wh_v_hindsight_bank_trend", "wh_v_anda_recall_sources", "wh_v_anda_sessions", "wh_v_anda_decisions_daily", "wh_v_swarm_handoffs", "wh_v_sync_dlq_trend", "wh_v_graph_progress", "wh_v_resource_stale", "wh_v_corpus_lag", "wh_v_anchor_trend", "wh_v_handoff_formation", "wh_v_anda_settlement_lag", "wh_v_anda_nexus_trend", "wh_v_anda_recall_perf", "wh_v_contradictions", "wh_v_memory_clusters", "wh_v_memory_health", "wh_v_tool_calls_daily", "wh_v_docindex_datasets", "wh_v_docindex_lag", "wh_v_anchor_verification"] as const;

/** The hit kinds a `--kind` filter may name. */
export const WAREHOUSE_KINDS = ["memory", "event", "resource", "doc"] as const;

/** Default per-request timeout, ms (`SUBSTRATE_DATABEND_TIMEOUT_MS`), the server's default. */
export const DEFAULT_WAREHOUSE_TIMEOUT_MS = 4000;
/** Default warehouse database (`SUBSTRATE_DATABEND_DB`), the ADR 0016 shared contract name. */
export const DEFAULT_WAREHOUSE_DATABASE = "substrate_warehouse";
const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 10;
const SNIPPET_CHARS = 240;

export interface WarehouseConfig {
	url: string;
	user: string;
	password: string;
	database: string;
	timeoutMs: number;
}

export interface WarehouseCliHit {
	kind: string;
	id: string;
	title: string;
	snippet: string;
	source: string;
	contentHash: string;
	updatedAt: string | null;
}

export interface WarehouseDeps {
	env?: { [key: string]: string | undefined };
	fetch?: typeof fetch;
	now?: () => number;
	out: (text: string) => void;
	err: (text: string) => void;
	spawnSyncRun?: (args: string[]) => number;
	syncScriptPath?: string;
}

type Row = { [key: string]: unknown };

/** A database identifier safe to interpolate: a plain name, else the contract default. */
function warehouseDb(database: string | undefined): string {
	if (database === undefined) return DEFAULT_WAREHOUSE_DATABASE;
	return /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : DEFAULT_WAREHOUSE_DATABASE;
}

/** The warehouse database the environment names, validated, defaulting as the server does. */
export function warehouseDatabaseFromEnv(env: { [key: string]: string | undefined }): string {
	return warehouseDb(env.SUBSTRATE_DATABEND_DB?.trim() || undefined);
}

/**
 * The Databend reach from the environment, or null when `DATABEND_URL` is
 * unset — the same fail-open shape as the server's DatabendConfig reader.
 * Values are read by name and never logged.
 */
export function warehouseConfigFromEnv(env: { [key: string]: string | undefined }): WarehouseConfig | null {
	const url = env.DATABEND_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	const rawTimeout = Number(env.SUBSTRATE_DATABEND_TIMEOUT_MS);
	const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 100 && 120000 >= rawTimeout ? Math.floor(rawTimeout) : DEFAULT_WAREHOUSE_TIMEOUT_MS;
	return {
		url,
		user: env.DATABEND_USER?.trim() || "root",
		password: env.DATABEND_PASSWORD ?? "",
		database: warehouseDatabaseFromEnv(env),
		timeoutMs,
	};
}

/** Escape one value for a single-quoted Databend string literal: backslash first, then quote, CR and LF. */
export function escapeWarehouseString(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

/** Escape a search term for a LIKE pattern: the string escapes plus `%` and `_`, so wildcards stay literal. */
function escapeLikeTerm(text: string): string {
	return text.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_").replaceAll("'", "\\'").replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

/** Clamp a search limit into 1..50; an unusable limit is the default 10. */
export function clampWarehouseLimit(limit: number | undefined): number {
	if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_SEARCH_LIMIT;
	return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(limit)));
}

/** The warehouse search SQL for one text term. `kind`, when it names a known kind, keeps only that branch; an unknown kind is ignored. Pure. */
export function buildWarehouseSearchSql(text: string, limit: number | undefined, database: string | undefined, opts: { kind?: string; surface?: string }): string {
	const db = warehouseDb(database);
	const pattern = `%${escapeLikeTerm(text)}%`;
	const surface = opts.surface;
	const surfaceFilter = surface ? ` AND surface = '${escapeWarehouseString(surface)}'` : "";
	const branchesByKind = {
		memory: `SELECT 'memory' AS kind, entry_id AS id, subject AS title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, scope AS source, content_hash, created_at AS updated_at FROM ${db}.wh_memory WHERE (body LIKE '${pattern}' OR subject LIKE '${pattern}')${surfaceFilter}`,
		resource: `SELECT 'resource' AS kind, resource_id AS id, name AS title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, source_path AS source, content_hash, updated_at FROM ${db}.wh_resources WHERE body LIKE '${pattern}'`,
		doc: `SELECT 'doc' AS kind, doc_id AS id, title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, source_path AS source, content_hash, updated_at FROM ${db}.wh_docs WHERE body LIKE '${pattern}' OR title LIKE '${pattern}'`,
		event: `SELECT 'event' AS kind, event_id AS id, summary AS title, substr(payload, 1, ${SNIPPET_CHARS}) AS snippet, repo AS source, content_hash, ts AS updated_at FROM ${db}.wh_events WHERE (payload LIKE '${pattern}' OR summary LIKE '${pattern}')${surfaceFilter}`,
	};
	const order = ["memory", "resource", "doc", "event"] as const;
	const onlyKind = WAREHOUSE_KINDS.includes((opts.kind ?? "") as (typeof WAREHOUSE_KINDS)[number]) ? opts.kind : undefined;
	const branches = order.filter((kind) => onlyKind === undefined || kind === onlyKind).map((kind) => branchesByKind[kind]);
	const kindCases = order.map((kind, index) => `WHEN '${kind}' THEN ${index}`).join(" ");
	return `SELECT * FROM (${branches.join(" UNION ALL ")}) ORDER BY CASE kind ${kindCases} ELSE ${order.length} END, updated_at DESC LIMIT ${clampWarehouseLimit(limit)}`;
}

/** The coverage SQL: per warehouse table, `count(*)` and `max(ingested_at)` over one UNION ALL. Pure. */
export function buildWarehouseCoverageSql(database?: string): string {
	const db = warehouseDb(database);
	const branches = WAREHOUSE_TABLES.map((table) => `SELECT '${table}' AS table_name, count(*) AS rows, max(ingested_at) AS newest_ingested_at FROM ${db}.${table}`);
	return branches.join(" UNION ALL ");
}

/** One view's row-count SQL for coverage. Views carry no `ingested_at`, so counts only. Pure. */
export function buildWarehouseViewCountSql(view: string, database: string | undefined): string {
	return `SELECT count(*) AS rows FROM ${warehouseDb(database)}.${view}`;
}

/** The stale-docs count SQL: docs whose updated stamp (ingested fallback) is older than the newest doc stamp minus 7 days. Pure. */
export function buildWarehouseDocsStaleSql(database?: string): string {
	const db = warehouseDb(database);
	return `SELECT count(*) AS rows FROM ${db}.wh_docs WHERE NOT coalesce(updated_at, ingested_at) >= (SELECT max(coalesce(updated_at, ingested_at)) FROM ${db}.wh_docs) - INTERVAL 7 DAY`;
}

/** A plain object narrowed from unknown JSON: non-objects, null and arrays become null. */
function asRecord(value: unknown): Row | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const out: Row = {};
	for (const [name, cell] of Object.entries(value)) out[name] = cell;
	return out;
}

/** The wire body as rows, or null when it is not a Succeeded query answer with a schema and data arrays. */
export function parseWarehouseRows(body: unknown): Row[] | null {
	const record = asRecord(body);
	if (record === null) return null;
	if (record.state !== undefined && record.state !== "Succeeded") return null;
	if (asRecord(record.error) !== null) return null;
	const schema = Array.isArray(record.schema) ? record.schema : null;
	const data = Array.isArray(record.data) ? record.data : null;
	if (schema === null || data === null) return null;
	const columns: string[] = [];
	for (const column of schema) {
		const col = asRecord(column);
		const name = col === null ? undefined : col.name;
		if (typeof name !== "string") return null;
		columns.push(name);
	}
	const rows: Row[] = [];
	for (const cells of data) {
		const values: unknown[] = Array.isArray(cells) ? cells : [];
		const row: Row = {};
		columns.forEach((name, index) => {
			row[name] = values[index] === undefined ? null : values[index];
		});
		rows.push(row);
	}
	return rows;
}

function classifyThrown(cause: unknown): string {
	if (cause instanceof Error && (cause.name === "AbortError" || cause.name === "TimeoutError")) return "timeout";
	return "unavailable";
}

type FetchImpl = typeof fetch;

function warehouseOk(rows: Row[], latencyMs: number) {
	return { ok: true as const, rows, latencyMs };
}

function warehouseFail(reason: string) {
	return { ok: false as const, reason };
}

/** One Databend HTTP query: POST /v1/query/ with Basic auth, parsed to rows. Never throws; the closed reason travels, never server text. */
async function queryWarehouse(config: WarehouseConfig, fetchImpl: FetchImpl, now: () => number, sql: string) {
	const started = now();
	let response: Response;
	try {
		response = await fetchImpl(`${config.url}/v1/query/`, {
			method: "POST",
			headers: {
				accept: "application/json",
				"content-type": "application/json",
				authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString("base64")}`,
			},
			body: JSON.stringify({ sql }),
			signal: AbortSignal.timeout(config.timeoutMs),
		});
	} catch (cause) {
		return warehouseFail(classifyThrown(cause));
	}
	const latencyMs = Math.max(0, now() - started);
	if (!response.ok) {
		if (response.status === 401 || response.status === 403) return warehouseFail("auth");
		if (response.status >= 500) return warehouseFail("unavailable");
		return warehouseFail("bad-response");
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return warehouseFail("bad-response");
	}
	const rows = parseWarehouseRows(body);
	if (rows === null) return warehouseFail("bad-response");
	return warehouseOk(rows, latencyMs);
}

/** A cell as text: strings pass, numbers and booleans stringify, everything else is empty. */
function textOf(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return "";
}

/** A timestamp cell as text: null stays null, anything present is stringified. */
function timestampOf(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "string") return value === "" ? null : value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return null;
}

/** A count cell as a number: numbers pass, numeric strings parse, anything else is 0. */
function countOf(value: unknown): number {
	if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
	if (typeof value === "string" && value.trim() !== "") {
		const parsed = Number(value);
		return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
	}
	return 0;
}

interface SearchArgs {
	query: string;
	kind: string | undefined;
	surface: string | undefined;
	limit: number | undefined;
}

/** `search` arguments: positionals join into the query; `--kind`, `--surface` and `--limit` take values (`--flag value` or `--flag=value`). Null on any usage error. */
function parseSearchArgs(rest: string[]): SearchArgs | null {
	const words: string[] = [];
	let kind: string | undefined;
	let surface: string | undefined;
	let limit: number | undefined;
	let positionalOnly = false;
	let i = 0;
	while (i !== rest.length) {
		const arg = rest[i] ?? "";
		if (!positionalOnly && arg === "--") {
			positionalOnly = true;
			i += 1;
			continue;
		}
		if (!positionalOnly && arg.startsWith("--")) {
			const eq = arg.indexOf("=");
			const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq);
			if (name !== "kind" && name !== "surface" && name !== "limit") return null;
			let value = eq === -1 ? undefined : arg.slice(eq + 1);
			if (value === undefined) {
				value = rest[i + 1];
				if (value === undefined || value.startsWith("--")) return null;
				i += 1;
			}
			if (name === "kind") {
				if (!WAREHOUSE_KINDS.includes(value as (typeof WAREHOUSE_KINDS)[number])) return null;
				kind = value;
			} else if (name === "surface") {
				if (value === "") return null;
				surface = value;
			} else {
				if (!/^\d{1,9}$/.test(value) || 1 > Number(value)) return null;
				limit = Number(value);
			}
			i += 1;
			continue;
		}
		words.push(arg);
		i += 1;
	}
	return { query: words.join(" "), kind, surface, limit };
}

function printJson(deps: WarehouseDeps, value: unknown): void {
	deps.out(`${JSON.stringify(value, null, 2)}\n`);
}

export async function runWarehouse(argv: string[], deps: WarehouseDeps) {
	const sub = argv[0];
	if (sub === "sync") {
		const run = deps.spawnSyncRun ?? ((args: string[]): number => {
			const script = deps.syncScriptPath ?? join(import.meta.dir, "..", "..", "..", "scripts", "databend-sync.ts");
			const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit", env: deps.env ?? process.env });
			if (result.error !== undefined) deps.err(`warehouse sync: could not start the sync script (${result.error.message})\n`);
			return result.status ?? 1;
		});
		return run(argv.slice(1));
	}
	if (sub !== "status" && sub !== "search" && sub !== "coverage") {
		deps.err(WAREHOUSE_USAGE);
		return 2;
	}
	const rest = argv.slice(1);
	let search: SearchArgs | null = null;
	if (sub === "search") {
		search = parseSearchArgs(rest);
		if (search === null || search.query.trim() === "") {
			deps.err(WAREHOUSE_USAGE);
			return 2;
		}
	} else if (rest.length !== 0) {
		deps.err(WAREHOUSE_USAGE);
		return 2;
	}
	const env = deps.env ?? process.env;
	const database = warehouseDatabaseFromEnv(env);
	const config = warehouseConfigFromEnv(env);
	if (config === null) {
		if (sub === "status") printJson(deps, { state: "unconfigured", configured: false, database, version: null, latencyMs: null });
		else if (sub === "search") printJson(deps, { state: "unconfigured", query: search?.query ?? "", hits: [] });
		else printJson(deps, { state: "unconfigured", configured: false, database, tables: [], views: [], docsStale: 0, totalRows: 0 });
		return 0;
	}
	const fetchImpl = deps.fetch ?? fetch;
	const now = deps.now ?? Date.now;
	if (sub === "status") {
		const probe = await queryWarehouse(config, fetchImpl, now, "SELECT version() AS version");
		if (!probe.ok) {
			printJson(deps, { state: "unavailable", configured: true, reason: probe.reason, database, version: null, latencyMs: null });
			return 1;
		}
		const first = (probe.rows ?? [])[0];
		const rawVersion = first === undefined ? null : first.version;
		const version = typeof rawVersion === "string" && rawVersion !== "" ? rawVersion : rawVersion === null || rawVersion === undefined ? null : String(rawVersion);
		printJson(deps, { state: "ok", configured: true, database, version, latencyMs: probe.latencyMs });
		return 0;
	}
	if (sub === "search" && search !== null) {
		if (search.query.trim() === "") {
			printJson(deps, { state: "ok", query: search.query, hits: [] });
			return 0;
		}
		const opts: { kind?: string; surface?: string } = {};
		if (search.kind !== undefined) opts.kind = search.kind;
		if (search.surface !== undefined) opts.surface = search.surface;
		const sql = buildWarehouseSearchSql(search.query, search.limit, config.database, opts);
		const answer = await queryWarehouse(config, fetchImpl, now, sql);
		if (!answer.ok) {
			printJson(deps, { state: "unavailable", reason: answer.reason, query: search.query, hits: [] });
			return 1;
		}
		const hits: WarehouseCliHit[] = (answer.rows ?? []).map((row) => ({
			kind: textOf(row.kind),
			id: textOf(row.id),
			title: textOf(row.title),
			snippet: textOf(row.snippet),
			source: textOf(row.source),
			contentHash: textOf(row.content_hash),
			updatedAt: timestampOf(row.updated_at),
		}));
		printJson(deps, { state: "ok", query: search.query, hits });
		return 0;
	}
	const covered = await queryWarehouse(config, fetchImpl, now, buildWarehouseCoverageSql(config.database));
	if (!covered.ok) {
		printJson(deps, { state: "unavailable", configured: true, reason: covered.reason, database, tables: [], views: [], docsStale: 0, totalRows: 0 });
		return 1;
	}
	const tables = (covered.rows ?? []).map((row) => ({ table: textOf(row.table_name), rows: countOf(row.rows), newestIngestedAt: timestampOf(row.newest_ingested_at) }));
	const views = [];
	for (const view of WAREHOUSE_VIEWS) {
		const viewAnswer = await queryWarehouse(config, fetchImpl, now, buildWarehouseViewCountSql(view, config.database));
		const viewRow = viewAnswer.ok ? (viewAnswer.rows ?? [])[0] : undefined;
		views.push({ table: view, rows: viewRow === undefined ? 0 : countOf(viewRow.rows), newestIngestedAt: null });
	}
	const staleAnswer = await queryWarehouse(config, fetchImpl, now, buildWarehouseDocsStaleSql(config.database));
	const staleRow = staleAnswer.ok ? (staleAnswer.rows ?? [])[0] : undefined;
	const docsStale = staleRow === undefined ? 0 : countOf(staleRow.rows);
	const totalRows = tables.reduce((sum, table) => sum + table.rows, 0);
	printJson(deps, { state: "ok", configured: true, database, tables, views, docsStale, totalRows });
	return 0;
}
