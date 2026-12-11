#!/usr/bin/env bun
/**
 * Databend warehouse ETL: copy derived, read-only snapshots of the substrate's
 * authoritative stores into the local Databend warehouse (`substrate_warehouse`).
 *
 * Databend is DERIVED only: this script never writes an authoritative store, and
 * every source is fail-open per source — one broken source is counted, DLQ'd and
 * skipped, never allowed to stop the others. All text read from any source goes
 * through `redact` (packages/mcp-server/src/redact.ts) before it can reach a
 * warehouse row, a DLQ line or an error message. Credentials are read by env var
 * NAME (`DATABEND_URL`/`DATABEND_USER`/`DATABEND_PASSWORD`) and are never
 * printed; the Databend URL is never printed either, and the ledger reader's
 * own env names live inside its module, not here.
 *
 * Sources:
 *   files   SKILL.md under SUBSTRATE_AGENT_SKILLS_ROOT (default /root/agent-skills)
 *           -> wh_resources; repo docs/ + top-level .planning markdown +
 *           .planning phases tree, two levels deep -> wh_docs.
 *   memory  only with SUBSTRATE_PG_URL: the Postgres memory and graph reads
 *           (their exact columns and ordering are pinned in the module below)
 *           -> wh_memory + wh_graph_nodes. The memory table has no surface
 *           column (writer, else actor, fills it); the graph table has no
 *           title/status/surface/updated_at columns (linear identifier else
 *           node id, state, claimed_by and last lease heartbeat fill them).
 *   events  only when the ledger env is set: ledger event rows -> wh_events
 *           (the unbounded payload column is deliberately not read), and
 *           ledger anchor rows -> wh_anchors ride along (one bounded read;
 *           a cheap newest-first probe already exists in the ledger client).
 *   The Postgres and ledger reads live in
 *   packages/mcp-server/src/planes/databend-sources.ts — the one module
 *   allowed to name those stores — and return plain rows; this script only
 *   maps, redacts, dedupes and inserts into the warehouse.
 *
 * Dedupe: before inserting into a table, its existing content_hash values are
 * loaded once (LIMIT 200000) into a Set; rows whose hash is already present (or
 * repeated inside the same run) are counted skipped, not written. In --dry-run
 * no Databend call is made at all and counts describe what would be written.
 *
 * Exit status: non-zero only when Databend is unreachable/unconfigured in a
 * non-dry-run (after printing the one-line JSON summary), or on a usage error.
 * Source failures and insert-batch failures are DLQ'd and fail-open.
 *
 *   bun scripts/databend-sync.ts [--source=files|memory|events|all] [--dry-run] [--limit=N]
 */
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, type Dirent } from "node:fs";
import { dirname, join, relative } from "node:path";
import { readAnchorsSource, readEventsSource, readGraphSource, readMemorySource } from "../packages/mcp-server/src/planes/databend-sources.ts";
import { REDACTED, redact } from "../packages/mcp-server/src/redact.ts";

export const DEFAULT_DATABEND_DATABASE = "substrate_warehouse";
/** Cap applied to every body/text field read from a source, after redaction. */
export const BODY_CAP_CHARS = 20_000;
export const INSERT_BATCH_ROWS = 500;
export const DEDUPE_LIMIT = 200_000;
export const DEFAULT_LIMIT = 500;
export const DEFAULT_MAX_FILES = 500;
export const DEFAULT_DATABEND_TIMEOUT_MS = 30_000;
const EPOCH_ISO = "1970-01-01T00:00:00.000Z";
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type SyncSource = "files" | "memory" | "events" | "all";
export type WarehouseValue = string | number | null;
export type WarehouseRow = Record<string, WarehouseValue>;

export interface SyncOptions {
	source: SyncSource;
	dryRun: boolean;
	limit: number;
	help: boolean;
}

export interface DatabendConfig {
	url: string;
	user: string;
	password: string;
	database: string;
	timeoutMs: number;
}

interface Totals {
	seen: number;
	written: number;
	skipped: number;
	failed: number;
}

// ---------------------------------------------------------------------------
// Pure helpers (covered by databend-sync.test.ts; no I/O below this line is
// needed to test them).
// ---------------------------------------------------------------------------

/**
 * Escape a string for a Databend single-quoted literal: backslash first
 * (`\` -> `\\`), then quote (`'` -> `\'`), so an already-escaped quote in the
 * input cannot close the literal early.
 */
export function escapeSqlString(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/**
 * Content hash for one warehouse row: sha256 hex over the row kind/table and
 * its identifying parts, NUL-joined so part boundaries cannot collide
 * (["ab","c"] and ["a","bc"] hash differently).
 */
export function contentHashOf(kind: string, parts: readonly string[]): string {
	const hash = createHash("sha256");
	hash.update(kind);
	for (const part of parts) hash.update(`\u0000${part}`);
	return hash.digest("hex");
}

/** True when `hash` is not already in the warehouse (or this run's inserts). */
export function shouldInsert(existing: ReadonlySet<string>, hash: string): boolean {
	return !existing.has(hash);
}

function assertIdentifier(name: string, what: string): void {
	if (!IDENTIFIER.test(name)) throw new Error(`invalid ${what} identifier: ${JSON.stringify(name)}`);
}

/** A table reference may be `table` or `database.table`; every part must be a bare identifier. */
function qualifiedTable(table: string): string {
	const parts = table.split(".");
	if (parts.length < 1 || parts.length > 2) throw new Error(`invalid table reference: ${JSON.stringify(table)}`);
	for (const part of parts) assertIdentifier(part, "table");
	return parts.join(".");
}

function sqlValue(value: WarehouseValue): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error(`non-finite numeric value cannot be inserted: ${value}`);
		return String(value);
	}
	return `'${escapeSqlString(value)}'`;
}

/**
 * One batched INSERT statement for `rows`, columns in first-row key order.
 * Empty rows yield null (no statement). Throws on a bad identifier, a
 * non-finite number, or rows whose key sets differ — a warehouse write must
 * never guess which column a value belongs to.
 */
export function buildInsertSql(table: string, rows: readonly WarehouseRow[]): string | null {
	if (rows.length === 0) return null;
	const target = qualifiedTable(table);
	const columns = Object.keys(rows[0] as WarehouseRow);
	if (columns.length === 0) throw new Error("cannot insert a row with no columns");
	for (const column of columns) assertIdentifier(column, "column");
	const tuples: string[] = [];
	for (const row of rows) {
		const keys = Object.keys(row);
		if (keys.length !== columns.length || columns.some((column) => !(column in row))) {
			throw new Error(`row keys [${keys.join(",")}] do not match insert columns [${columns.join(",")}]`);
		}
		tuples.push(`(${columns.map((column) => sqlValue(row[column] as WarehouseValue)).join(", ")})`);
	}
	return `INSERT INTO ${target} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`;
}

/** `buildInsertSql` chunked to at most `batchSize` rows per statement. */
export function buildInsertSqlBatches(table: string, rows: readonly WarehouseRow[], batchSize = INSERT_BATCH_ROWS): string[] {
	if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error(`invalid batch size: ${batchSize}`);
	const statements: string[] = [];
	for (let start = 0; start < rows.length; start += batchSize) {
		const statement = buildInsertSql(table, rows.slice(start, start + batchSize));
		if (statement !== null) statements.push(statement);
	}
	return statements;
}

/** Scrub `text` and report how many redaction markers were introduced. */
export function scrubWithCount(text: string): { text: string; redactions: number } {
	const scrubbed = redact(text);
	const markers = (value: string): number => value.split(REDACTED).length - 1;
	return { text: scrubbed, redactions: Math.max(0, markers(scrubbed) - markers(text)) };
}

/** Scrub first (so no secret fragment survives the cut), then cap the length. */
export function scrubCapped(text: string, cap = BODY_CAP_CHARS): string {
	return redact(text).slice(0, cap);
}

/** Any source timestamp (Date, epoch millis, numeric or ISO string) as an ISO instant; garbage falls back to the epoch. */
export function toIsoTimestamp(value: unknown): string {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? EPOCH_ISO : value.toISOString();
	if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^\d+(\.\d+)?$/.test(trimmed)) return new Date(Number(trimmed)).toISOString();
		const parsed = Date.parse(trimmed);
		if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
	}
	return EPOCH_ISO;
}

export function parseSyncArgs(argv: readonly string[]): SyncOptions {
	const options: SyncOptions = { source: "files", dryRun: false, limit: DEFAULT_LIMIT, help: false };
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i] as string;
		if (arg === "--dry-run") options.dryRun = true;
		else if (arg === "--help" || arg === "-h") options.help = true;
		else if (arg === "--source" || arg.startsWith("--source=")) {
			const value = arg === "--source" ? argv[++i] : arg.slice("--source=".length);
			if (value === "files" || value === "memory" || value === "events" || value === "all") options.source = value;
			else throw new Error(`invalid --source ${JSON.stringify(value ?? "")}: expected files|memory|events|all`);
		} else if (arg === "--limit" || arg.startsWith("--limit=")) {
			const value = arg === "--limit" ? argv[++i] : arg.slice("--limit=".length);
			const limit = Number(value);
			if (!Number.isInteger(limit) || limit < 1 || limit > DEDUPE_LIMIT) {
				throw new Error(`invalid --limit ${JSON.stringify(value ?? "")}: expected an integer in 1..${DEDUPE_LIMIT}`);
			}
			options.limit = limit;
		} else throw new Error(`unknown argument ${JSON.stringify(arg)}`);
	}
	return options;
}

/**
 * Databend reach from the environment, or null when `DATABEND_URL` is unset —
 * the same fail-open shape as the plane's `databendFromEnv`. A database name
 * that is not a bare identifier falls back to the default rather than reaching
 * SQL. Values are read by name and never logged.
 */
export function databendConfigFromEnv(env: Record<string, string | undefined> = process.env): DatabendConfig | null {
	const url = env.DATABEND_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	const database = env.SUBSTRATE_DATABEND_DB?.trim() || DEFAULT_DATABEND_DATABASE;
	const timeoutRaw = Number(env.SUBSTRATE_DATABEND_TIMEOUT_MS);
	return {
		url,
		user: env.DATABEND_USER?.trim() || "root",
		password: env.DATABEND_PASSWORD ?? "",
		database: IDENTIFIER.test(database) ? database : DEFAULT_DATABEND_DATABASE,
		timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw >= 100 && timeoutRaw <= 300_000 ? Math.floor(timeoutRaw) : DEFAULT_DATABEND_TIMEOUT_MS,
	};
}

/** The shared-contract warehouse DDL, one statement per table, `IF NOT EXISTS` throughout. */
export function buildSchemaSql(database: string): string[] {
	assertIdentifier(database, "database");
	const tables: Record<string, string> = {
		wh_events:
			"event_id STRING, ts TIMESTAMP, kind STRING, surface STRING, repo STRING, graph_id STRING, summary STRING, payload STRING, session_id STRING, actor STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_memory:
			"entry_id STRING, subject STRING, body STRING, scope STRING, kind STRING, surface STRING, created_at TIMESTAMP, writer STRING, graph_id STRING, repo STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_graph_nodes:
			"graph_id STRING, node_id STRING, title STRING, status STRING, surface STRING, updated_at TIMESTAMP, linear_identifier STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_resources:
			"resource_kind STRING, resource_id STRING, name STRING, body STRING, source_path STRING, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_docs:
			"dataset STRING, doc_id STRING, title STRING, body STRING, source_path STRING, commit STRING, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anchors:
			"hour_start TIMESTAMP, merkle_root STRING, tx_ref STRING, period_end TIMESTAMP, event_count BIGINT, anchored_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_sync_runs:
			"run_id STRING, started_at TIMESTAMP, finished_at TIMESTAMP, source STRING, rows_seen BIGINT, rows_written BIGINT, rows_skipped BIGINT, status STRING, content_hash STRING, ingested_at TIMESTAMP",
	};
	return [
		`CREATE DATABASE IF NOT EXISTS ${database}`,
		...Object.entries(tables).map(([table, columns]) => `CREATE TABLE IF NOT EXISTS ${database}.${table} (${columns}) ENGINE = Fuse`),
	];
}

// ---------------------------------------------------------------------------
// Databend transport: POST /v1/query/ with Basic auth, the shape the warehouse
// plane client uses. Error text is redacted before it can travel anywhere.
// ---------------------------------------------------------------------------

/** A plain object narrowed from unknown JSON: non-objects, null and arrays become null. */
function asPlainRecord(value: unknown): Record<string, unknown> | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const out: Record<string, unknown> = {};
	for (const [name, cell] of Object.entries(value)) out[name] = cell;
	return out;
}

async function queryDatabend(config: DatabendConfig, sql: string): Promise<Array<Record<string, unknown>>> {
	const basic = Buffer.from(`${config.user}:${config.password}`).toString("base64");
	let response: Response;
	try {
		response = await fetch(`${config.url}/v1/query/`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization: `Basic ${basic}` },
			body: JSON.stringify({ sql }),
			signal: AbortSignal.timeout(config.timeoutMs),
		});
	} catch (cause) {
		throw new Error(`databend unreachable: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}`);
	}
	const text = await response.text();
	if (!response.ok) throw new Error(`databend query failed (http ${response.status}): ${redact(text).slice(0, 300)}`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error(`databend returned non-JSON: ${redact(text).slice(0, 200)}`);
	}
	const body = asPlainRecord(parsed) ?? {};
	const errorRecord = asPlainRecord(body.error);
	if (errorRecord?.message) throw new Error(`databend query failed: ${redact(String(errorRecord.message)).slice(0, 300)}`);
	if (body.state !== undefined && body.state !== "Succeeded") throw new Error(`databend query state ${String(body.state)}: ${redact(text.slice(0, 300))}`);
	const schema = Array.isArray(body.schema) ? body.schema : [];
	const columns = schema.map((column) => asPlainRecord(column)?.name).filter((name): name is string => typeof name === "string");
	const data = Array.isArray(body.data) ? body.data : [];
	return data.map((cells) => {
		const row: Record<string, unknown> = {};
		const values: ReadonlyArray<unknown> = Array.isArray(cells) ? cells : [];
		columns.forEach((name, index) => {
			row[name] = values[index];
		});
		return row;
	});
}

async function ensureSchema(config: DatabendConfig): Promise<void> {
	for (const statement of buildSchemaSql(config.database)) await queryDatabend(config, statement);
}

// ---------------------------------------------------------------------------
// Sync plumbing: dedupe sets, batched inserts, DLQ. Fail-open everywhere
// except the initial Databend reachability probe in main().
// ---------------------------------------------------------------------------

interface SyncState {
	config: DatabendConfig | null;
	dryRun: boolean;
	ingestedAt: string;
	dlqPath: string;
	totals: Totals;
	/** Source skip/failure labels, carried into the run row's status accounting. */
	details: Record<string, string>;
	existingByTable: Map<string, Set<string>>;
}

function errorText(cause: unknown): string {
	return redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 500);
}

function writeDlq(state: SyncState, entry: Record<string, unknown>): void {
	if (state.dryRun) return;
	try {
		mkdirSync(dirname(state.dlqPath), { recursive: true });
		appendFileSync(state.dlqPath, `${JSON.stringify({ ts: new Date().toISOString(), ...entry, error: String(entry.error ?? "").slice(0, 500) })}\n`);
	} catch {
		// The DLQ is itself fail-open: a run must never die writing its own failure log.
	}
}

async function loadExisting(state: SyncState, table: string): Promise<Set<string>> {
	const cached = state.existingByTable.get(table);
	if (cached) return cached;
	const existing = new Set<string>();
	if (state.config && !state.dryRun) {
		const rows = await queryDatabend(state.config, `SELECT content_hash FROM ${state.config.database}.${table} LIMIT ${DEDUPE_LIMIT}`);
		for (const row of rows) {
			const hash = row.content_hash;
			if (typeof hash === "string" && hash !== "") existing.add(hash);
		}
	}
	state.existingByTable.set(table, existing);
	return existing;
}

/**
 * Insert rows into one warehouse table: dedupe against the loaded hash set
 * (and within the batch), then write in INSERT_BATCH_ROWS chunks. Batch
 * failures are DLQ'd and counted failed; the run continues with the next batch.
 */
async function insertRows(state: SyncState, sourceLabel: string, table: string, rows: readonly WarehouseRow[]): Promise<void> {
	const existing = await loadExisting(state, table);
	const fresh: WarehouseRow[] = [];
	const freshHashes = new Set<string>();
	for (const row of rows) {
		const hash = String(row.content_hash ?? "");
		if (!shouldInsert(existing, hash) || freshHashes.has(hash)) {
			state.totals.skipped++;
			continue;
		}
		freshHashes.add(hash);
		fresh.push(row);
	}
	if (state.config === null || state.dryRun) {
		state.totals.written += fresh.length;
		for (const hash of freshHashes) existing.add(hash);
		return;
	}
	const statements = buildInsertSqlBatches(`${state.config.database}.${table}`, fresh);
	for (let index = 0; index < statements.length; index++) {
		const chunk = fresh.slice(index * INSERT_BATCH_ROWS, (index + 1) * INSERT_BATCH_ROWS);
		try {
			await queryDatabend(state.config, statements[index] as string);
			state.totals.written += chunk.length;
			for (const row of chunk) existing.add(String(row.content_hash ?? ""));
		} catch (cause) {
			state.totals.failed += chunk.length;
			writeDlq(state, { source: sourceLabel, table, rows: chunk.length, error: errorText(cause) });
		}
	}
}

function boundedEnvInt(raw: string | undefined, fallback: number, min: number, max: number): number {
	const parsed = Number(raw?.trim());
	return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

function mtimeIso(path: string): string {
	try {
		return statSync(path).mtime.toISOString();
	} catch {
		return EPOCH_ISO;
	}
}

/** Every file under `root` whose name satisfies `accepts`, in deterministic order; a missing root yields []. */
function walkFiles(root: string, accepts: (name: string) => boolean): string[] {
	const found: string[] = [];
	const visit = (dir: string): void => {
		let entries: Dirent[];
		try {
			entries = readdirSync(dir, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of [...entries].sort((a, b) => a.name.localeCompare(b.name))) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) visit(path);
			else if (entry.isFile() && accepts(entry.name)) found.push(path);
		}
	};
	visit(root);
	return found;
}

function markdownTitle(body: string, fallback: string): string {
	const heading = /^#\s+(.+)$/m.exec(body)?.[1];
	return scrubCapped((heading ?? fallback).trim(), 500);
}

function skillName(body: string, fallback: string): string {
	const named = /^name:\s*["']?([^"'\n]+)["']?\s*$/m.exec(body)?.[1];
	return scrubCapped((named ?? fallback).trim(), 500);
}

// ---------------------------------------------------------------------------
// Sources.
// ---------------------------------------------------------------------------

async function syncFiles(state: SyncState, options: SyncOptions): Promise<void> {
	const repoRoot = join(import.meta.dir, "..");
	const ingestedAt = state.ingestedAt;

	// Skills: every SKILL.md under the skills root -> wh_resources (resource_kind "skill").
	const skillsRoot = process.env.SUBSTRATE_AGENT_SKILLS_ROOT?.trim() || "/root/agent-skills";
	const skillRows: WarehouseRow[] = [];
	for (const path of walkFiles(skillsRoot, (name) => name === "SKILL.md").slice(0, options.limit)) {
		try {
			const body = scrubCapped(readFileSync(path, "utf8"));
			const dir = dirname(path);
			const resourceId = relative(skillsRoot, dir) || dir;
			state.totals.seen++;
			skillRows.push({
				resource_kind: "skill",
				resource_id: scrubCapped(resourceId, 500),
				name: skillName(body, dir.split("/").pop() ?? resourceId),
				body,
				source_path: scrubCapped(path, 1000),
				updated_at: mtimeIso(path),
				content_hash: contentHashOf("wh_resources", ["skill", resourceId, body]),
				ingested_at: ingestedAt,
			});
		} catch (cause) {
			state.totals.failed++;
			writeDlq(state, { source: "files", table: "wh_resources", path: scrubCapped(path, 1000), error: errorText(cause) });
		}
	}
	await insertRows(state, "files", "wh_resources", skillRows);

	// Docs: repo docs/, top-level .planning markdown, .planning phases tree two levels deep -> wh_docs.
	const maxFiles = Math.min(options.limit, boundedEnvInt(process.env.SUBSTRATE_DATABEND_SYNC_MAX_FILES, DEFAULT_MAX_FILES, 1, DEDUPE_LIMIT));
	const docGroups: Array<{ dataset: string; files: string[] }> = [
		{ dataset: "docs", files: walkFiles(join(repoRoot, "docs"), (name) => name.endsWith(".md")) },
		{ dataset: "planning", files: walkFiles(join(repoRoot, ".planning"), (name) => name.endsWith(".md")).filter((path) => relative(join(repoRoot, ".planning"), path).split("/").length === 1) },
		{
			dataset: "planning",
			files: walkFiles(join(repoRoot, ".planning", "phases"), (name) => name.endsWith(".md")).filter((path) => relative(join(repoRoot, ".planning", "phases"), path).split("/").length === 2),
		},
	];
	const docRows: WarehouseRow[] = [];
	let docCount = 0;
	for (const group of docGroups) {
		for (const path of group.files) {
			if (docCount >= maxFiles) break;
			docCount++;
			try {
				const body = scrubCapped(readFileSync(path, "utf8"));
				const sourcePath = relative(repoRoot, path);
				state.totals.seen++;
				docRows.push({
					dataset: group.dataset,
					doc_id: sourcePath,
					title: markdownTitle(body, path.split("/").pop() ?? sourcePath),
					body,
					source_path: scrubCapped(sourcePath, 1000),
					commit: "",
					updated_at: mtimeIso(path),
					content_hash: contentHashOf("wh_docs", [group.dataset, sourcePath, body]),
					ingested_at: ingestedAt,
				});
			} catch (cause) {
				state.totals.failed++;
				writeDlq(state, { source: "files", table: "wh_docs", path: scrubCapped(path, 1000), error: errorText(cause) });
			}
		}
	}
	await insertRows(state, "files", "wh_docs", docRows);
}

async function syncMemory(state: SyncState, options: SyncOptions): Promise<void> {
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) {
		state.details.memory = "skipped:no-substrate-pg-url";
		return;
	}
	const ingestedAt = state.ingestedAt;
	// Plain rows from the sources module: memory entries newest first. The
	// entry timestamp arrives as an ISO string; `surface` is the writer (falling
	// back to actor) because the memory table has no surface column of its own.
	const entries = await readMemorySource(pgUrl, options.limit);
	const memoryRows: WarehouseRow[] = entries.map((row) => {
		const entryId = String(row.id ?? "");
		const body = scrubCapped(String(row.body ?? ""));
		const createdAt = toIsoTimestamp(row.created);
		return {
			entry_id: entryId,
			subject: scrubCapped(String(row.subject ?? "")),
			body,
			scope: String(row.scope ?? ""),
			kind: String(row.kind ?? ""),
			surface: String(row.writer ?? row.actor ?? ""),
			created_at: createdAt,
			writer: String(row.writer ?? ""),
			graph_id: String(row.graph_id ?? ""),
			repo: String(row.repo ?? ""),
			content_hash: contentHashOf("wh_memory", [entryId, body, createdAt]),
			ingested_at: ingestedAt,
		};
	});
	state.totals.seen += memoryRows.length;
	await insertRows(state, "memory", "wh_memory", memoryRows);

	// Graph rows: title/status/surface/updated_at are mapped from the graph
	// table's own columns (linear identifier else node id, state, claimed_by,
	// last lease heartbeat else claim time) — see header.
	const nodes = await readGraphSource(pgUrl, options.limit);
	const nodeRows: WarehouseRow[] = nodes.map((row) => {
		const graphId = String(row.graph_id ?? "");
		const nodeId = String(row.node_id ?? "");
		const updatedAt = toIsoTimestamp(row.lease_heartbeat_at ?? row.claimed_at);
		return {
			graph_id: graphId,
			node_id: nodeId,
			title: scrubCapped(String(row.linear_identifier ?? nodeId)),
			status: String(row.state ?? ""),
			surface: String(row.claimed_by ?? ""),
			updated_at: updatedAt,
			linear_identifier: String(row.linear_identifier ?? ""),
			content_hash: contentHashOf("wh_graph_nodes", [graphId, nodeId, String(row.state ?? ""), String(row.linear_identifier ?? "")]),
			ingested_at: ingestedAt,
		};
	});
	state.totals.seen += nodeRows.length;
	await insertRows(state, "memory", "wh_graph_nodes", nodeRows);
}

async function syncEvents(state: SyncState, options: SyncOptions): Promise<void> {
	// Null from the sources module means the ledger env is unset: a skip, not a failure.
	const events = await readEventsSource(process.env, options.limit);
	if (events === null) {
		state.details.events = "skipped:no-ledger-env";
		state.details.anchors = "skipped:no-ledger-env";
		return;
	}
	const ingestedAt = state.ingestedAt;
	// Event rows newest first (id tie-break); payload is never read (see header).
	const eventRows: WarehouseRow[] = [];
	for (const row of events) {
		state.totals.seen++;
		const eventId = String(row.id ?? "");
		if (eventId === "") {
			state.totals.failed++;
			writeDlq(state, { source: "events", table: "wh_events", error: "ledger event row without an id" });
			continue;
		}
		const ts = toIsoTimestamp(row.ts);
		const summary = scrubCapped(String(row.summary ?? ""));
		eventRows.push({
			event_id: eventId,
			ts,
			kind: String(row.kind ?? ""),
			surface: String(row.surface ?? ""),
			repo: String(row.repo ?? ""),
			graph_id: String(row.graph_id ?? ""),
			summary,
			payload: null,
			session_id: String(row.session_id ?? ""),
			actor: String(row.actor ?? ""),
			content_hash: contentHashOf("wh_events", [eventId, ts, String(row.kind ?? ""), summary]),
			ingested_at: ingestedAt,
		});
	}
	await insertRows(state, "events", "wh_events", eventRows);

	// Anchors ride along: one bounded newest-first read (period_start, root and
	// tx_sig map to wh_anchors hour_start/merkle_root/tx_ref). Its failure is
	// its own, never the events source's.
	try {
		const anchors = await readAnchorsSource(process.env, options.limit);
		if (anchors === null) {
			state.details.anchors = "skipped:no-ledger-env";
		} else {
			const anchorRows: WarehouseRow[] = anchors.map((row) => {
				const hourStart = toIsoTimestamp(row.period_start);
				const root = String(row.root ?? "");
				const txRef = String(row.tx_sig ?? "");
				return {
					hour_start: hourStart,
					merkle_root: root,
					tx_ref: txRef,
					period_end: toIsoTimestamp(row.period_end),
					event_count: Number(row.event_count ?? 0) || 0,
					anchored_at: row.anchored_at === null || row.anchored_at === undefined ? hourStart : toIsoTimestamp(row.anchored_at),
					content_hash: contentHashOf("wh_anchors", [hourStart, root, txRef]),
					ingested_at: ingestedAt,
				};
			});
			state.totals.seen += anchorRows.length;
			await insertRows(state, "events", "wh_anchors", anchorRows);
		}
	} catch (cause) {
		state.details.anchors = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "events", table: "wh_anchors", error: errorText(cause) });
	}
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
	let options: SyncOptions;
	try {
		options = parseSyncArgs(argv);
	} catch (cause) {
		process.stderr.write(`${errorText(cause)}\n`);
		return 2;
	}
	if (options.help) {
		process.stdout.write("usage: bun scripts/databend-sync.ts [--source=files|memory|events|all] [--dry-run] [--limit=N]\n");
		return 0;
	}

	const totals: Totals = { seen: 0, written: 0, skipped: 0, failed: 0 };
	const state: SyncState = {
		config: databendConfigFromEnv(),
		dryRun: options.dryRun,
		ingestedAt: new Date().toISOString(),
		dlqPath: process.env.SUBSTRATE_DATABEND_DLQ_PATH?.trim() || "/tmp/substrate-databend-dlq.jsonl",
		totals,
		details: {},
		existingByTable: new Map(),
	};
	const startedAt = state.ingestedAt;
	const printSummary = (): void => {
		process.stdout.write(`${JSON.stringify({ source: options.source, seen: totals.seen, written: totals.written, skipped: totals.skipped, failed: totals.failed, dryRun: options.dryRun })}\n`);
	};

	// The one hard failure: Databend unreachable (or unconfigured) in a real run.
	if (!options.dryRun) {
		if (state.config === null) {
			totals.failed++;
			writeDlq(state, { source: options.source, error: "databend not configured: DATABEND_URL is not set" });
			printSummary();
			return 1;
		}
		try {
			await ensureSchema(state.config);
			await queryDatabend(state.config, "SELECT 1 AS ok");
		} catch (cause) {
			totals.failed++;
			writeDlq(state, { source: options.source, error: errorText(cause) });
			printSummary();
			return 1;
		}
	}

	const runs: Array<{ label: string; run: () => Promise<void> }> = [];
	if (options.source === "files" || options.source === "all") runs.push({ label: "files", run: () => syncFiles(state, options) });
	if (options.source === "memory" || options.source === "all") runs.push({ label: "memory", run: () => syncMemory(state, options) });
	if (options.source === "events" || options.source === "all") runs.push({ label: "events", run: () => syncEvents(state, options) });
	for (const { label, run } of runs) {
		try {
			await run();
		} catch (cause) {
			state.details[label] = `failed:${errorText(cause)}`;
			totals.failed++;
			writeDlq(state, { source: label, error: errorText(cause) });
		}
	}

	const finishedAt = new Date().toISOString();
	if (!options.dryRun && state.config !== null) {
		const runId = randomUUID();
		const status = totals.failed === 0 ? "succeeded" : "partial";
		try {
			const statement = buildInsertSql(`${state.config.database}.wh_sync_runs`, [
				{
					run_id: runId,
					started_at: startedAt,
					finished_at: finishedAt,
					source: options.source,
					rows_seen: totals.seen,
					rows_written: totals.written,
					rows_skipped: totals.skipped,
					status,
					content_hash: contentHashOf("wh_sync_runs", [runId, startedAt, finishedAt, options.source, String(totals.seen), String(totals.written)]),
					ingested_at: finishedAt,
				},
			]);
			if (statement !== null) await queryDatabend(state.config, statement);
		} catch (cause) {
			totals.failed++;
			writeDlq(state, { source: options.source, table: "wh_sync_runs", error: errorText(cause) });
		}
	}

	printSummary();
	return 0;
}

if (import.meta.main) {
	main()
		.then((code) => process.exit(code))
		.catch((cause) => {
			process.stderr.write(`${errorText(cause)}\n`);
			process.exit(1);
		});
}
