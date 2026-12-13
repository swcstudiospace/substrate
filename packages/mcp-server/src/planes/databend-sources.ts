/**
 * Source reads for the Databend warehouse ETL (`scripts/databend-sync.ts`).
 *
 * This module is the one place outside the ledger client and the index store
 * that names the authoritative stores it reads: the Postgres memory and graph
 * tables, and the ledger's event and anchor tables. It exists so the sync
 * script itself never has to name them — the store locks reserve those names
 * for this package, and a script under `scripts/` naming them would trip the
 * lock textually even in a comment.
 *
 * Every read is a fixed, read-only SELECT with a fixed column list; the only
 * interpolated value is the row limit, validated as an integer in
 * 1..MAX_SOURCE_ROWS before it reaches a statement (so no caller-supplied
 * text ever becomes SQL syntax). Rows come back as plain
 * string/number/null records keyed by column name — mapping, redaction,
 * dedupe and warehouse writes are the caller's job. Ledger env keys are read
 * from the record passed in, never from globals here, and never logged. The
 * ledger transport mirrors the ledger client's HTTP SQL shape (form-encoded
 * statement to the /v1/sql endpoint, Basic auth only when a user is set,
 * rows under output[0].records) but goes through fetch directly: this module
 * never hands a statement to the ledger client.
 *
 * Failure semantics match the sync script's per-source fail-open design: a
 * store that cannot be read throws, and the caller catches per source. The
 * one soft case is "not configured": the ledger readers return null when the
 * ledger URL is absent from the env record, which the caller records as a
 * skip, not a failure.
 */
import { SQL } from "bun";
import { redact } from "../redact.ts";
import { bankStats, hindsightFromEnv, listBanks } from "./hindsight.ts";

/** One cell of a source row, already flattened to a warehouse-safe scalar. */
export type DatabendSourceValue = string | number | null;
/** One source row, keyed by the column name the SELECT returned. */
export type DatabendSourceRow = Record<string, DatabendSourceValue>;
/** The env record ledger reads are resolved against (usually process.env). */
export type LedgerEnvRecord = Readonly<Record<string, string | undefined>>;

/** The largest row limit a source read will honour (integer, inclusive). */
const MAX_SOURCE_ROWS = 200_000;
const LEDGER_QUERY_TIMEOUT_MS = 15_000;

function assertLimit(limit: number): void {
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SOURCE_ROWS) {
		throw new Error(`invalid source row limit: ${limit}`);
	}
}

/** One arbitrary cell as a plain scalar: dates become ISO strings, anything else stringifies, absent becomes null. */
function toSourceValue(value: unknown): DatabendSourceValue {
	if (value === null || value === undefined) return null;
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
	if (typeof value === "number") return Number.isFinite(value) ? value : null;
	if (typeof value === "string") return value;
	return String(value);
}

function toSourceRows(rows: ReadonlyArray<Record<string, unknown>>): DatabendSourceRow[] {
	return rows.map((row) => {
		const out: DatabendSourceRow = {};
		for (const [name, value] of Object.entries(row)) out[name] = toSourceValue(value);
		return out;
	});
}

/** A plain row object (not null, not an array) narrowed from an unknown container. */
function isRecordRow(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Run one fixed SELECT against Postgres via Bun SQL and return plain rows. The statement is built by this module only. */
async function pgSelect(pgUrl: string, statement: string): Promise<DatabendSourceRow[]> {
	const sql = new SQL(pgUrl);
	const result: unknown = await sql.unsafe(statement);
	if (!Array.isArray(result)) return [];
	return toSourceRows(result.filter(isRecordRow));
}

/**
 * Memory entries, newest first. Columns are the memory table's own (id,
 * subject, body, scope, kind, writer, actor, graph_id, repo, created);
 * `created` arrives as an ISO string.
 */
export async function readMemorySource(pgUrl: string, limit: number): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	return pgSelect(
		pgUrl,
		`SELECT id, subject, body, scope, kind, writer, actor, graph_id, repo, created FROM memory_entries ORDER BY created DESC LIMIT ${limit}`,
	);
}

/**
 * Graph nodes in (graph_id, node_id) order. Columns are the graph table's own
 * (graph_id, node_id, linear_identifier, state, claimed_by, claimed_at,
 * lease_heartbeat_at); timestamps arrive as ISO strings or null.
 */
export async function readGraphSource(pgUrl: string, limit: number): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	return pgSelect(
		pgUrl,
		`SELECT graph_id, node_id, linear_identifier, state, claimed_by, claimed_at, lease_heartbeat_at FROM graph_nodes ORDER BY graph_id, node_id LIMIT ${limit}`,
	);
}

/**
 * Graph edges in (graph_id, from_node, to_node, kind) order. Columns are the
 * graph table's own (index-store migration 7: graph_id, from_node, to_node,
 * kind) — there is no edge id column; the warehouse derives one.
 */
export async function readGraphEdgesSource(pgUrl: string, limit: number) {
	assertLimit(limit);
	return pgSelect(pgUrl, `SELECT graph_id, from_node, to_node, kind FROM graph_edges ORDER BY graph_id, from_node, to_node, kind LIMIT ${limit}`);
}

/**
 * Graph steps in (graph_id, node_id, step) order. Columns are the graph
 * table's own (index-store migration 8: graph_id, node_id, step integer,
 * linear_sub_issue_id, notion_page, state) — no step id and no updated
 * column; the warehouse derives the id and marks updated_at unknown.
 */
export async function readGraphStepsSource(pgUrl: string, limit: number) {
	assertLimit(limit);
	return pgSelect(pgUrl, `SELECT graph_id, node_id, step, linear_sub_issue_id, notion_page, state FROM graph_steps ORDER BY graph_id, node_id, step LIMIT ${limit}`);
}

/** One ledger statement over HTTP, rows back as objects keyed by column name. Errors are redacted and truncated. */
async function ledgerQuery(env: LedgerEnvRecord, statement: string): Promise<Array<Record<string, unknown>>> {
	const url = env.GREPTIME_URL?.trim().replace(/\/+$/, "");
	if (!url) throw new Error("ledger URL is not set in the env record");
	const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
	if (env.GREPTIME_USER !== undefined) {
		headers.authorization = `Basic ${Buffer.from(`${env.GREPTIME_USER}:${env.GREPTIME_PASSWORD ?? ""}`).toString("base64")}`;
	}
	const db = env.GREPTIME_DB?.trim() || "public";
	const response = await fetch(`${url}/v1/sql?db=${encodeURIComponent(db)}`, {
		method: "POST",
		headers,
		body: new URLSearchParams({ sql: statement }),
		signal: AbortSignal.timeout(LEDGER_QUERY_TIMEOUT_MS),
	});
	const text = await response.text();
	if (!response.ok) throw new Error(`ledger query failed (http ${response.status}): ${redact(text).slice(0, 300)}`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error(`ledger returned non-JSON: ${redact(text).slice(0, 200)}`);
	}
	const body = isRecordRow(parsed) ? parsed : {};
	if (body.error) throw new Error(`ledger query failed: ${redact(String(body.error)).slice(0, 300)}`);
	const output = Array.isArray(body.output) ? body.output : [];
	const records = output.length > 0 && isRecordRow(output[0]) ? output[0] : null;
	const inner = records !== null && isRecordRow(records.records) ? records.records : null;
	if (inner === null || !Array.isArray(inner.rows)) return [];
	const schema = isRecordRow(inner.schema) ? inner.schema : null;
	const columnSchemas = schema !== null && Array.isArray(schema.column_schemas) ? schema.column_schemas : [];
	const columns = columnSchemas.map((column) => (isRecordRow(column) ? column.name : undefined)).filter((name): name is string => typeof name === "string");
	return inner.rows.map((cells) => {
		const row: Record<string, unknown> = {};
		const values: ReadonlyArray<unknown> = Array.isArray(cells) ? cells : [];
		columns.forEach((name, index) => {
			row[name] = values[index];
		});
		return row;
	});
}

/**
 * Ledger events, newest first with an id tie-break. Column names are quoted
 * (`id` is reserved by the ledger's parser). The unbounded payload column is
 * deliberately not read — summaries are what the warehouse mirrors. Returns
 * null when the env record carries no ledger URL (a skip, not a failure).
 */
export async function readEventsSource(env: LedgerEnvRecord, limit: number): Promise<DatabendSourceRow[] | null> {
	assertLimit(limit);
	if (!env.GREPTIME_URL?.trim()) return null;
	const rows = await ledgerQuery(
		env,
		`SELECT "ts", "id", "kind", "surface", "repo", "graph_id", "session_id", "actor", "summary" FROM "agent_events" ORDER BY "ts" DESC, "id" DESC LIMIT ${limit}`,
	);
	return toSourceRows(rows);
}

/**
 * Ledger anchors, newest hour first, in the anchor table's own column order.
 * One bounded read: anchors are few, and this mirrors the newest-anchor probe
 * the coverage read already makes. Returns null when unconfigured, like
 * readEventsSource.
 */
export async function readAnchorsSource(env: LedgerEnvRecord, limit: number): Promise<DatabendSourceRow[] | null> {
	assertLimit(limit);
	if (!env.GREPTIME_URL?.trim()) return null;
	const rows = await ledgerQuery(
		env,
		`SELECT "period_start", "period_end", "root", "tx_sig", "event_count", "anchored_at" FROM "anchors" ORDER BY "period_start" DESC LIMIT ${limit}`,
	);
	return toSourceRows(rows);
}

/**
 * Anda decision links, newest first — a DIRECT durable read. The wiring's
 * ledger deps record each settled decision into the ledger's decision-link
 * table (greptime insertAndaDecisionLink; read back here with the same
 * column list as recentAndaDecisions). The nexus port itself has no list or
 * get endpoint for decisions (observe/recall/forget/probe only), so this
 * ledger table is the durable sink. Columns: idempotency_key (the decision
 * key digest), payload_digest, memo, tx_ref, ts. Space and subject are not
 * stored — the key is a one-way digest of them — so the warehouse cannot
 * recover them. Returns null when unconfigured, like readEventsSource.
 */
export async function readAndaDecisionsSource(env: LedgerEnvRecord, limit: number) {
	assertLimit(limit);
	if (!env.GREPTIME_URL?.trim()) return null;
	const rows = await ledgerQuery(
		env,
		`SELECT "idempotency_key", "payload_digest", "memo", "tx_ref", "ts" FROM "anda_decision_links" ORDER BY "ts" DESC LIMIT ${limit}`,
	);
	return toSourceRows(rows);
}

/**
 * Anda composed-recall runs, newest first — also DIRECT: the recall composer's
 * persistRun sink is wired to the ledger's recall-runs table (greptime
 * insertAndaRecallRun; read back here with the same column list as
 * recentAndaRecallRuns). Columns: run_id, query_hash, space, state,
 * hit_count, sources_used, cache, nexus, parity (JSON or null), ts. Returns
 * null when unconfigured, like readEventsSource.
 *
 * Formation has deliberately NO reader here: the formation outbox is a pure
 * in-process queue in the serving process (anda/formation.ts) with no durable
 * store and no read endpoint, so a separate sync process cannot list its
 * queued or dead-lettered entries. The warehouse formation-health view falls
 * back to events instead; the sync records the skip explicitly.
 */
export async function readAndaRecallRunsSource(env: LedgerEnvRecord, limit: number) {
	assertLimit(limit);
	if (!env.GREPTIME_URL?.trim()) return null;
	const rows = await ledgerQuery(
		env,
		`SELECT "run_id", "query_hash", "space", "state", "hit_count", "sources_used", "cache", "nexus", "parity", "ts" FROM "anda_recall_runs" ORDER BY "ts" DESC LIMIT ${limit}`,
	);
	return toSourceRows(rows);
}

/** The settlement scopes a settlement payload may carry (mirrors SETTLEMENT_SCOPES in anda/port.ts). */
const SETTLEMENT_SCOPE_NAMES: { [scope: string]: true } = { daydream: true, quick: true, full: true };

/**
 * One Anda settlement note's warehouse facts from its ledger payload, or null when the payload is not
 * a settlement note. The payload arrives as a JSON string (the ledger stores it that way) or already
 * parsed; parsing is by narrowing only — no casts — and anything malformed is skipped, never guessed.
 * A payload carrying an `action` must name `anda.settlement`; a payload without one is accepted only
 * when it has the exact settlement shape formation.ts writes (a string `space`, a known `scope`, and a
 * finite non-negative `formedSinceLast` count), because the settlement event's `action` rides outside
 * the stored payload in one of the two shapes formation can emit. The returned `scope` is the payload's
 * `space` (the settled space; "unknown" when absent) and `formed` is `formedSinceLast` — the payload's
 * own `scope` enum (daydream/quick/full) is validated but not returned: the warehouse table's scope
 * column names the settled space, per the F5 mapping.
 */
export function andaSettlementFromPayload(payload: unknown): { scope: string; formed: number } | null {
	let parsed: unknown = payload;
	if (typeof payload === "string") {
		try {
			parsed = JSON.parse(payload);
		} catch {
			return null;
		}
	}
	if (!isRecordRow(parsed)) return null;
	const formed = parsed.formedSinceLast;
	if (typeof formed !== "number" || !Number.isFinite(formed) || !(formed >= 0)) return null;
	if (parsed.action !== undefined) {
		if (parsed.action !== "anda.settlement") return null;
	} else {
		const scopeOk = typeof parsed.scope === "string" && SETTLEMENT_SCOPE_NAMES[parsed.scope] === true;
		const shapeOk = typeof parsed.space === "string" && scopeOk;
		if (!shapeOk) return null;
	}
	const space = typeof parsed.space === "string" && parsed.space.trim() !== "" ? parsed.space : "unknown";
	return { scope: space, formed };
}

/**
 * Anda settlement notes, newest first — a DIRECT durable read of the ledger's note events. Only
 * `kind = 'note'` rows are read (bounded by the caller limit, newest first); the settlement filter
 * itself runs in this module over the parsed payload (see andaSettlementFromPayload), so a note that
 * is not a settlement, or whose payload is malformed, never reaches the warehouse. Rows come back as
 * {scope, formed, ts} plain scalars: scope is the settled space, formed is formedSinceLast, ts is the
 * event timestamp. Returns null when unconfigured, like readEventsSource.
 */
export async function readAndaSettlementsSource(env: LedgerEnvRecord, limit: number) {
	assertLimit(limit);
	if (!env.GREPTIME_URL?.trim()) return null;
	const rows = await ledgerQuery(
		env,
		`SELECT "ts", "payload" FROM "agent_events" WHERE "kind" = 'note' ORDER BY "ts" DESC LIMIT ${limit}`,
	);
	const out: DatabendSourceRow[] = [];
	for (const row of rows) {
		const settlement = andaSettlementFromPayload(row.payload);
		if (settlement === null) continue;
		out.push({ scope: settlement.scope, formed: settlement.formed, ts: toSourceValue(row.ts) });
	}
	return out;
}

/**
 * Hindsight bank stats, in the inventory's bank order — a DIRECT read through the Hindsight plane's
 * own inventory functions (listBanks + bankStats), configured from this env record's HINDSIGHT_URL /
 * HINDSIGHT_API_KEY via the plane's single env reader. Mapping against the real return fields:
 * bankStats carries no memory count (pending/failed operations and last write only), so `memories`
 * is the list summary's `fact_count` (null when the summary names none) and `updated_at` prefers
 * bankStats' last_write_at, falling back to the summary's. A bank whose stats read fails still rows
 * from its summary. Returns null when Hindsight is unconfigured or the bank list fails — a skip the
 * caller counts, never a throw across the sync. At most `limit` banks are read.
 */
export async function readHindsightBankStatsSource(env: LedgerEnvRecord, limit: number) {
	assertLimit(limit);
	const config = hindsightFromEnv({ ...env });
	if (config === null) return null;
	const listed = await listBanks(config);
	if (!listed.ok) return null;
	const rows: DatabendSourceRow[] = [];
	for (const bank of listed.value.banks.slice(0, limit)) {
		const stats = await bankStats(config, bank.bank_id);
		rows.push({
			bank_name: bank.bank_id,
			memories: bank.fact_count,
			updated_at: stats.ok && stats.value.last_write_at !== null ? stats.value.last_write_at : bank.last_write_at,
		});
	}
	return rows;
}
