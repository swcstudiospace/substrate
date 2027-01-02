/**
 * Source reads for the Databend warehouse ETL (`scripts/databend-sync.ts`).
 *
 * This module is the one place outside the ledger client and the index store
 * that names the authoritative stores it reads: the Postgres memory, graph
 * and document-index tables, the ledger's event and anchor tables, and the
 * Solana RPC the anchor verification reads (a read-only status lookup; this
 * module never submits anything to the chain). It exists so the sync
 * script itself never has to name them — the store locks reserve those names
 * for this package, and a script under `scripts/` naming them would trip the
 * lock textually even in a comment.
 *
 * Every read is a fixed, read-only SELECT with a fixed column list; the only
 * interpolated values are the row limit and the page offset, validated as
 * integers before they reach a statement (so no caller-supplied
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
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { RedisClient, SQL } from "bun";
import { WAREHOUSE_GEN_KEY } from "../cache.ts";
import { redact } from "../redact.ts";
import { indexPoolSettingsFromEnv, indexSqlOptions } from "../index-store.ts";
import { bankForSurface, bankStats, hindsightFromEnv, listBanks, RELATION_BANK_SURFACE } from "./hindsight.ts";

/** One cell of a source row, already flattened to a warehouse-safe scalar. */
export type DatabendSourceValue = string | number | null;
/** One source row, keyed by the column name the SELECT returned. */
export type DatabendSourceRow = Record<string, DatabendSourceValue>;
/** The env record ledger reads are resolved against (usually process.env). */
export type LedgerEnvRecord = Readonly<Record<string, string | undefined>>;

/** The largest row limit a source read will honour (integer, inclusive). */
const MAX_SOURCE_ROWS = 200_000;
const LEDGER_QUERY_TIMEOUT_MS = 15_000;
/** The largest ledger response body read into memory; a larger one fails the pass. */
const LEDGER_MAX_BODY_BYTES = 128 * 1024 * 1024;
/** The statement's share of the Postgres deadline when the statement timeout is switched off. */
const PG_UNBOUNDED_STATEMENT_DEADLINE_MS = 60_000;
/** ETL reads count and page large sources, so their statement bound is at least this, not the request pool's 5 s default. */
const ETL_STATEMENT_TIMEOUT_MS = 60_000;

/** Settles with `work`, or rejects after `ms`; the late result of a hung call is dropped. */
async function withDeadline<T>(work: Promise<T>, ms: number, label: string): Promise<T> {
	const { promise: expired, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms`)), ms);
	try {
		return await Promise.race([work, expired]);
	} finally {
		clearTimeout(timer);
	}
}

function assertLimit(limit: number): void {
	if (!Number.isInteger(limit) || limit < 1 || limit > MAX_SOURCE_ROWS) {
		throw new Error(`invalid source row limit: ${limit}`);
	}
}

function assertOffset(offset: number): void {
	if (!Number.isSafeInteger(offset) || offset < 0) {
		throw new Error(`invalid source row offset: ${offset}`);
	}
}

/**
 * Read a whole source through a bounded page reader: pages of `pageSize`
 * rows at increasing offsets until a short page (fewer rows than requested,
 * an empty page included) ends the scan. Rows are deduped by `keyOf`, first
 * occurrence wins, so a row that shifts across a page boundary while the
 * scan runs is mirrored once, never twice. Page order is preserved.
 */
export async function readAllPages<T>(fetchPage: (limit: number, offset: number) => Promise<readonly T[]>, pageSize: number, keyOf: (row: T) => string): Promise<T[]> {
	assertLimit(pageSize);
	const seen = new Set<string>();
	const out: T[] = [];
	for (let offset = 0; ; offset += pageSize) {
		const page = await fetchPage(pageSize, offset);
		for (const row of page) {
			const key = keyOf(row);
			if (seen.has(key)) continue;
			seen.add(key);
			out.push(row);
		}
		if (page.length < pageSize) return out;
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

/** Run one fixed SELECT against Postgres via Bun SQL and return plain rows. The statement is built by this module only. The client is single-connection and always closed: a default Bun SQL pool opens 10 connections per client, and an unclosed client per call accumulated enough idle connections inside one warehouse sync pass to exhaust Postgres (max_connections) before the pass's later reads — the failure surfaced as the graph leg's "too many clients already" (W5-F8). */
async function pgSelect(pgUrl: string, statement: string): Promise<DatabendSourceRow[]> {
	const settings = indexPoolSettingsFromEnv();
	const statementTimeoutMs = settings.statementTimeoutMs === 0 ? 0 : Math.max(settings.statementTimeoutMs, ETL_STATEMENT_TIMEOUT_MS);
	const sql = new SQL(pgUrl, { ...indexSqlOptions({ ...settings, statementTimeoutMs }), max: 1 });
	// Covers what the driver's own bounds miss: a server that stops answering mid-result.
	const deadlineMs = settings.connectTimeoutMs + (statementTimeoutMs || PG_UNBOUNDED_STATEMENT_DEADLINE_MS) + 5_000;
	try {
		const result: unknown = await withDeadline(Promise.resolve(sql.unsafe(statement)), deadlineMs, "postgres source read");
		if (!Array.isArray(result)) return [];
		return toSourceRows(result.filter(isRecordRow));
	} finally {
		await sql.close({ timeout: 1 }).catch(() => undefined);
	}
}

/**
 * The row set each mirrored source read selects, shared verbatim by the read
 * and by countSourceRows. A warehouse mirror prune runs only when its read
 * returned exactly the source count, so the count must carry the read's own
 * predicate: a filter added here (a WHERE on status, scope, …) narrows both
 * the read and its completeness count, never one of them, and cannot leave
 * the prune permanently skipped on a count mismatch.
 */
const MIRROR_SOURCE_FROM = {
	// A forgotten entry (`superseded_by` = `forgotten:<id>`, memory-forget.ts) never reaches the warehouse, so a sync cannot undo an erasure.
	memory_entries: "FROM memory_entries WHERE (superseded_by IS NULL OR superseded_by NOT LIKE 'forgotten:%')",
	graph_edges: "FROM graph_edges",
	graph_steps: "FROM graph_steps",
} as const;

/** A source table a warehouse mirror prune checks its read against. */
export type MirrorSourceTable = keyof typeof MIRROR_SOURCE_FROM;

/**
 * Memory entries, newest first. Columns are the memory table's own (id,
 * subject, body, scope, kind, writer, actor, graph_id, repo, created);
 * `created` arrives as an ISO string.
 */
export async function readMemorySource(pgUrl: string, limit: number): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	return pgSelect(
		pgUrl,
		`SELECT id, subject, body, scope, kind, writer, actor, graph_id, repo, created ${MIRROR_SOURCE_FROM.memory_entries} ORDER BY created DESC LIMIT ${limit}`,
	);
}

/**
 * Graph nodes in (graph_id, node_id) order. Columns are the graph table's own
 * (graph_id, node_id, linear_identifier, state, claimed_by, claimed_at,
 * lease_heartbeat_at); timestamps arrive as ISO strings or null.
 */
export async function readGraphSource(pgUrl: string, limit: number, offset = 0): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	assertOffset(offset);
	return pgSelect(
		pgUrl,
		`SELECT graph_id, node_id, linear_identifier, state, claimed_by, claimed_at, lease_heartbeat_at FROM graph_nodes ORDER BY graph_id, node_id LIMIT ${limit} OFFSET ${offset}`,
	);
}

/**
 * Graph edges in (graph_id, from_node, to_node, kind) order. Columns are the
 * graph table's own (index-store migration 7: graph_id, from_node, to_node,
 * kind) — there is no edge id column; the warehouse derives one.
 */
export async function readGraphEdgesSource(pgUrl: string, limit: number, offset = 0) {
	assertLimit(limit);
	assertOffset(offset);
	return pgSelect(pgUrl, `SELECT graph_id, from_node, to_node, kind ${MIRROR_SOURCE_FROM.graph_edges} ORDER BY graph_id, from_node, to_node, kind LIMIT ${limit} OFFSET ${offset}`);
}

/**
 * Graph steps in (graph_id, node_id, step) order. Columns are the graph
 * table's own (index-store migration 8: graph_id, node_id, step integer,
 * linear_sub_issue_id, notion_page, state) — no step id and no updated
 * column; the warehouse derives the id and marks updated_at unknown.
 */
export async function readGraphStepsSource(pgUrl: string, limit: number, offset = 0) {
	assertLimit(limit);
	assertOffset(offset);
	return pgSelect(pgUrl, `SELECT graph_id, node_id, step, linear_sub_issue_id, notion_page, state ${MIRROR_SOURCE_FROM.graph_steps} ORDER BY graph_id, node_id, step LIMIT ${limit} OFFSET ${offset}`);
}

/** Whether this database has the receipt table: it exists only once `SUBSTRATE_TOOL_RECEIPTS` has migrated it. */
export async function hasToolReceiptsSource(pgUrl: string): Promise<boolean> {
	const [row] = await pgSelect(pgUrl, "SELECT to_regclass('tool_call_receipts') IS NOT NULL AS present");
	return row?.present === "true";
}

/**
 * Tool receipts in (recorded_at, receipt_id) order, from `since` on (null: all).
 * Argument names arrive comma-joined; the arguments themselves were never stored.
 */
export async function readToolReceiptsSource(pgUrl: string, since: string | null, limit: number, offset = 0): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	assertOffset(offset);
	// Re-rendered from the parsed instant, so no caller text reaches the statement.
	const where = since === null ? "" : ` WHERE recorded_at >= '${new Date(since).toISOString()}'::timestamptz`;
	return pgSelect(
		pgUrl,
		`SELECT receipt_id, call_id, tool, member, outcome, started_at, duration_ms, args_digest, array_to_string(args_keys, ',') AS args_keys, result_digest, summary, surface, session_id, repo, graph_id, node_id, event_id, event_hash, recorded_at FROM tool_call_receipts${where} ORDER BY recorded_at, receipt_id LIMIT ${limit} OFFSET ${offset}`,
	);
}

/** Whether this database has the steering audit table: it exists only once the steering audit opt-in has migrated it. */
export async function hasSteeringAuditSource(pgUrl: string): Promise<boolean> {
	const [row] = await pgSelect(pgUrl, "SELECT to_regclass('public.planning_steering_audit') IS NOT NULL AS present");
	return row?.present === "true";
}

/**
 * Steering audit rows in (recorded_at, id) order, paged like the receipts
 * read. The audit is append-only, so a full re-read each pass is safe: the
 * warehouse dedupes on the derived event id's content hash. Only structural
 * fields are read — never the directive body.
 */
export async function readSteeringAuditSource(pgUrl: string, limit: number, offset = 0): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	assertOffset(offset);
	return pgSelect(
		pgUrl,
		`SELECT directive_id, transition, outcome, reason, author_principal, author_kind, target_session_id, idempotency_surface, recorded_at FROM public.planning_steering_audit ORDER BY recorded_at, id LIMIT ${limit} OFFSET ${offset}`,
	);
}

/**
 * The row count of one mirrored source table over the same row set its read
 * selects (MIRROR_SOURCE_FROM), the completeness check a warehouse mirror
 * prune runs against its source read. The table is one of a fixed set, never
 * caller text.
 */
export async function countSourceRows(pgUrl: string, table: MirrorSourceTable): Promise<number> {
	const [row] = await pgSelect(pgUrl, `SELECT count(*) AS n ${MIRROR_SOURCE_FROM[table]}`);
	return Number(row?.n);
}

/** The response body as text, refusing (and cancelling) one larger than `maxBytes`. */
async function readCappedText(response: Response, maxBytes: number): Promise<string> {
	if (response.body === null) return "";
	const decoder = new TextDecoder();
	let text = "";
	let bytes = 0;
	for await (const chunk of response.body) {
		bytes += chunk.byteLength;
		if (bytes > maxBytes) throw new Error(`ledger response exceeds ${maxBytes} bytes`);
		text += decoder.decode(chunk, { stream: true });
	}
	return text + decoder.decode();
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
	const text = await readCappedText(response, LEDGER_MAX_BODY_BYTES);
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
		`SELECT "ts", "id", "kind", "surface", "repo", "graph_id", "session_id", "actor", "summary", "hash", "prev" FROM "agent_events" ORDER BY "ts" DESC, "id" DESC LIMIT ${limit}`,
	);
	// The session hash chain rides along (EVENT_COLUMNS in greptime.ts:
	// hash, prev, quoted like every column here). Absent or null — a
	// pre-chain row, or a session's genesis event whose prev is null —
	// maps to the empty string the warehouse columns carry.
	return toSourceRows(rows).map((row) => ({
		...row,
		hash: row.hash === null || row.hash === undefined ? "" : String(row.hash),
		prev: row.prev === null || row.prev === undefined ? "" : String(row.prev),
	}));
}

/** The widest one cache snapshot scan: at most this many distinct keys are counted. */
export const CACHE_SNAPSHOT_MAX_KEYS = 2_000;
const CACHE_SCAN_MATCH = "substrate:*";
const CACHE_SCAN_COUNT = 500;
const CACHE_SCAN_MAX_ROUNDS = 1_000;
const CACHE_CONNECT_TIMEOUT_MS = 5_000;
/** The whole of one cache operation: connect plus every round trip. */
const CACHE_DEADLINE_MS = 10_000;

/**
 * The key class of one cache key: the segment after `substrate:v1:` up to
 * the next `:` (the rest of the key when there is none, so
 * `substrate:v1:emb` is class `emb`). A key outside that prefix falls back
 * to its whole first segment (`substrate:other:x` is class `substrate`).
 */
export function cacheKeyClassOf(key: string): string {
	const prefix = "substrate:v1:";
	if (key.startsWith(prefix)) {
		const head = key.slice(prefix.length).split(":", 1)[0] ?? "";
		return head === "" ? "substrate:v1" : head;
	}
	const head = key.split(":", 1)[0] ?? "";
	return head === "" ? key : head;
}

/**
 * Per-class counts over a scanned key list, one `{key_class, key_count,
 * sampled_at}` row per class in class order. Keys are deduplicated first
 * (a SCAN may repeat a key while the table rehashes), so the counts are
 * distinct-key counts.
 */
export function cacheSnapshotRowsFromKeys(keys: Iterable<string>, sampledAt: string): DatabendSourceRow[] {
	const counts = new Map<string, number>();
	for (const key of new Set(keys)) {
		if (typeof key !== "string" || key === "") continue;
		const keyClass = cacheKeyClassOf(key);
		counts.set(keyClass, (counts.get(keyClass) ?? 0) + 1);
	}
	return [...counts.entries()]
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
		.map(([keyClass, keyCount]) => ({ key_class: keyClass, key_count: keyCount, sampled_at: sampledAt }));
}

/**
 * Cache key-class snapshot: a bounded SCAN over the Dragonfly cache
 * (`DRAGONFLY_URL` from this env record, read here and nowhere else in the
 * sync path), counting distinct keys per class under `substrate:*`.
 * Bounds: at most `maxKeys` distinct keys (default {@link CACHE_SNAPSHOT_MAX_KEYS},
 * clamped to it), COUNT 500 a page, and a hard round cap so a sparse match
 * cannot loop forever. Fail-soft like the Hindsight reader: an unset URL or
 * any scan error returns null — a skip the caller counts, never a throw
 * across the sync.
 */
export async function readCacheSnapshotSource(env: LedgerEnvRecord, maxKeys = CACHE_SNAPSHOT_MAX_KEYS, deadlineMs = CACHE_DEADLINE_MS): Promise<DatabendSourceRow[] | null> {
	const url = env.DRAGONFLY_URL?.trim();
	if (!url) return null;
	const cap = Number.isInteger(maxKeys) && maxKeys >= 1 ? Math.min(maxKeys, CACHE_SNAPSHOT_MAX_KEYS) : CACHE_SNAPSHOT_MAX_KEYS;
	const sampledAt = new Date().toISOString();
	let client: RedisClient | null = null;
	try {
		const redis = new RedisClient(url, {
			connectionTimeout: CACHE_CONNECT_TIMEOUT_MS,
			idleTimeout: deadlineMs,
			autoReconnect: false,
			maxRetries: 0,
			enableOfflineQueue: false,
		});
		client = redis;
		const seen = new Set<string>();
		const scan = async (): Promise<void> => {
			await redis.connect();
			let cursor = "0";
			let rounds = 0;
			do {
				const [next, page] = await redis.scan(cursor, "MATCH", CACHE_SCAN_MATCH, "COUNT", CACHE_SCAN_COUNT);
				cursor = String(next);
				if (Array.isArray(page)) {
					for (const key of page) {
						if (typeof key === "string") seen.add(key);
					}
				}
				rounds++;
			} while (cursor !== "0" && seen.size < cap && rounds < CACHE_SCAN_MAX_ROUNDS);
		};
		await withDeadline(scan(), deadlineMs, "cache scan");
		return cacheSnapshotRowsFromKeys([...seen].slice(0, cap), sampledAt);
	} catch {
		return null;
	} finally {
		try {
			client?.close();
		} catch {
			// The socket is already gone.
		}
	}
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
 * Document-index documents (ADR 0029), in (dataset, source_url) order so
 * offset paging is stable. Columns are the index table's own (dataset,
 * source_url, document_id, title, commit_sha, sha256, version, model,
 * chunk_count, updated_at); the chunk text and embedding columns are
 * deliberately not read — the warehouse mirrors document identity and
 * shape, not the corpus the index serves. The index has no entity or
 * relation store (ADR 0029: entity and relation counts are zero on this
 * backend), so no reader here invents one.
 */
export async function readDocIndexDocumentsSource(pgUrl: string, limit: number, offset = 0): Promise<DatabendSourceRow[]> {
	assertLimit(limit);
	assertOffset(offset);
	return pgSelect(
		pgUrl,
		`SELECT dataset, source_url, document_id, title, commit_sha, sha256, version, model, chunk_count, updated_at FROM doc_index_documents ORDER BY dataset, source_url LIMIT ${limit} OFFSET ${offset}`,
	);
}

/**
 * Document-index dataset statistics: one row per dataset, aggregated in
 * Postgres so the chunk table is never row-copied for a rollup.
 * chunk_count is the documents table's own per-document sum; chunk_rows
 * counts the chunk table itself, so drift between the two reaches the
 * warehouse instead of being hidden by it.
 */
export async function readDocIndexDatasetStatsSource(pgUrl: string): Promise<DatabendSourceRow[]> {
	return pgSelect(
		pgUrl,
		`SELECT d.dataset AS dataset, count(*) AS document_count, coalesce(sum(d.chunk_count), 0) AS chunk_count, coalesce(c.chunk_rows, 0) AS chunk_rows, coalesce(c.total_content_chars, 0) AS total_content_chars, c.avg_chunk_chars AS avg_chunk_chars, max(d.updated_at) AS newest_doc_updated_at FROM doc_index_documents d LEFT JOIN (SELECT dataset, count(*) AS chunk_rows, sum(length(content)) AS total_content_chars, avg(length(content)) AS avg_chunk_chars FROM doc_index_chunks GROUP BY dataset) c ON c.dataset = d.dataset GROUP BY d.dataset, c.chunk_rows, c.total_content_chars, c.avg_chunk_chars ORDER BY d.dataset`,
	);
}

/** One anchor transaction's chain status, shaped from a getSignatureStatuses value entry. */
export interface AnchorChainStatus {
	slot: number | null;
	confirmationStatus: string | null;
	err: string | null;
}

const ANCHOR_ERR_TOKEN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;

/** Shape one validated scalar of an RPC error: a finite number, or a token
 * string (Solana error names are identifier-shaped). Anything else is not
 * a value this warehouse repeats. */
function anchorErrScalarOf(value: unknown): number | string | null {
	if (typeof value === "number" && Number.isFinite(value)) return value;
	if (typeof value === "string" && ANCHOR_ERR_TOKEN.test(value)) return value;
	return null;
}

/** Reduce an RPC error to a summary constructed only from validated tokens
 * and numbers — {"InstructionError":[0,"Custom"]} and {"Custom":6000} keep
 * their diagnostic shape; free text, hostile keys and deep structures
 * collapse to the marker. The persisted string is built here, never copied
 * from the endpoint, so a compromised or hostile RPC cannot persist
 * crafted strings through the err column (review F-1). */
/** Prune one nested error record to validated token keys and scalar
 * values ({"Custom":6001}); null when nothing in it validates. */
function anchorErrNestedOf(record: Record<string, unknown>): Record<string, unknown> | null {
	const nested: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(record).slice(0, 4)) {
		const leaf = anchorErrScalarOf(value);
		if (ANCHOR_ERR_TOKEN.test(key) && leaf !== null) nested[key] = leaf;
	}
	return Object.keys(nested).length > 0 ? nested : null;
}

export function anchorErrSummaryOf(err: unknown): string | null {
	if (err === null || err === undefined) return null;
	const scalar = anchorErrScalarOf(err);
	if (scalar !== null) return String(scalar);
	if (Array.isArray(err)) {
		const items = err.slice(0, 4).map((item) => anchorErrScalarOf(item) ?? (isRecordRow(item) ? anchorErrSummaryOf(item) : null));
		return items.every((item) => item !== null) ? `[${items.join(",")}]` : "unrecognized_error";
	}
	if (isRecordRow(err)) {
		const shaped: Record<string, unknown> = {};
		for (const [key, value] of Object.entries(err).slice(0, 8)) {
			if (!ANCHOR_ERR_TOKEN.test(key)) continue;
			const leaf = anchorErrScalarOf(value);
			if (leaf !== null) {
				shaped[key] = leaf;
				continue;
			}
			if (Array.isArray(value)) {
				const items = value.slice(0, 4).map((item) => anchorErrScalarOf(item) ?? (isRecordRow(item) ? anchorErrNestedOf(item) : null));
				if (items.every((item) => item !== null)) shaped[key] = items;
				continue;
			}
			if (isRecordRow(value)) {
				const nested = anchorErrNestedOf(value);
				if (nested !== null) shaped[key] = nested;
			}
		}
		return Object.keys(shaped).length > 0 ? JSON.stringify(shaped).slice(0, 200) : "unrecognized_error";
	}
	return "unrecognized_error";
}

/**
 * Shape one getSignatureStatuses value entry (null when the RPC has never
 * seen the signature). The error, when present, is reduced to the bounded
 * validated summary above so the warehouse carries the verdict's reason,
 * never raw endpoint text.
 */
export function anchorChainStatusOf(value: unknown): AnchorChainStatus | null {
	if (value === null || value === undefined) return null;
	if (!isRecordRow(value)) return null;
	const slot = typeof value.slot === "number" && Number.isFinite(value.slot) ? value.slot : null;
	// The status is validated against the chain's own vocabulary, never
	// passed through: an out-of-vocabulary string is endpoint text, and it
	// lands in the bounded marker instead of the column (review F-2/F-4).
	const rawStatus = typeof value.confirmationStatus === "string" ? value.confirmationStatus : null;
	const confirmationStatus = rawStatus === null ? null : rawStatus === "processed" || rawStatus === "confirmed" || rawStatus === "finalized" ? rawStatus : "unknown";
	return { slot, confirmationStatus, err: anchorErrSummaryOf(value.err) };
}

/**
 * The warehouse verdict for one anchor: a transaction the chain reports in
 * error never landed its anchor, however final it is; an unseen signature
 * is not_found; anything else carries its confirmation status (processed
 * when the RPC omits it, unknown when the RPC answered outside the chain's
 * vocabulary).
 */
export function anchorVerdictOf(status: AnchorChainStatus | null): string {
	if (status === null) return "not_found";
	if (status.err !== null) return "failed";
	return status.confirmationStatus ?? "processed";
}

/** Signatures per getSignatureStatuses call. The RPC accepts up to 256, but a
 * history search over a 256 batch took 19.3s against the public devnet
 * endpoint where a 64 batch answered in 37ms (measured 2026-12-31), so the
 * verification batches at 64 and stays far inside its timeout. */
export const ANCHOR_STATUS_BATCH = 64;
const SOLANA_RPC_TIMEOUT_MS = 15_000;
const SOLANA_RPC_MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * Read-only chain statuses for anchor signatures, via Solana JSON-RPC
 * getSignatureStatuses with searchTransactionHistory so finalized anchors
 * older than the RPC's recent window still answer. Returns null when the
 * env record carries no SOLANA_RPC_URL (a skip, not a failure); otherwise
 * the statuses Map (a null value means the RPC has never seen the
 * signature) plus the count of signatures no verdict could be fetched for.
 * This reader only ever reads: getSignatureStatuses submits nothing.
 */
/** One getSignatureStatuses call for one batch. Throws bounded errors only
 * (status / code / shape) — response text never enters the message. */
async function fetchAnchorStatusBatch(url: string, batch: readonly string[]): Promise<Array<AnchorChainStatus | null>> {
	const response = await fetch(url, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getSignatureStatuses", params: [batch, { searchTransactionHistory: true }] }),
		signal: AbortSignal.timeout(SOLANA_RPC_TIMEOUT_MS),
	});
	const text = await readCappedText(response, SOLANA_RPC_MAX_BODY_BYTES);
	if (!response.ok) throw new Error(`solana rpc failed (http ${response.status})`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new Error("solana rpc returned a malformed response");
	}
	const body = isRecordRow(parsed) ? parsed : {};
	if (body.error) {
		const code = isRecordRow(body.error) && typeof body.error.code === "number" && Number.isFinite(body.error.code) ? body.error.code : null;
		throw new Error(code === null ? "solana rpc failed (unrecognized error)" : `solana rpc failed (code ${code})`);
	}
	const result = isRecordRow(body.result) ? body.result : null;
	const values = result !== null && Array.isArray(result.value) ? result.value : null;
	if (values === null) throw new Error("solana rpc returned no value array for getSignatureStatuses");
	return batch.map((_, index) => anchorChainStatusOf(values[index] ?? null));
}

/** A Solana signature's wire shape (base58, 32–88 chars). A ledger value
 * outside it can never be a signature; sending one makes the RPC reject
 * the whole batch it rides in. */
const SOLANA_SIGNATURE_SHAPE = /^[1-9A-HJ-NP-Za-km-z]{32,88}$/;

export interface AnchorChainStatusesResult {
	statuses: Map<string, AnchorChainStatus | null>;
	/** Signatures never sent (malformed) or whose every fetch failed: no
	 * verdict exists for them this run, and the caller must not invent one. */
	failed: number;
}

export async function readAnchorChainStatusesSource(env: LedgerEnvRecord, signatures: readonly string[]): Promise<AnchorChainStatusesResult | null> {
	const url = env.SOLANA_RPC_URL?.trim().replace(/\/+$/, "");
	if (!url) return null;
	const distinct = [...new Set(signatures.filter((signature) => signature !== ""))];
	const statuses = new Map<string, AnchorChainStatus | null>();
	let failed = 0;
	const sendable: string[] = [];
	for (const signature of distinct) {
		// Malformed values are counted, never sent: one bad signature must
		// not reject the batch it rides in (review F-8).
		if (SOLANA_SIGNATURE_SHAPE.test(signature)) sendable.push(signature);
		else failed++;
	}
	for (let start = 0; start < sendable.length; start += ANCHOR_STATUS_BATCH) {
		const batch = sendable.slice(start, start + ANCHOR_STATUS_BATCH);
		try {
			const values = await fetchAnchorStatusBatch(url, batch);
			batch.forEach((signature, index) => {
				statuses.set(signature, values[index] ?? null);
			});
		} catch {
			// A failed batch degrades to per-signature reads; a signature
			// that still fails is counted and left without a verdict rather
			// than stalling or falsifying the rest of the run (F-8).
			for (const signature of batch) {
				try {
					const values = await fetchAnchorStatusBatch(url, [signature]);
					statuses.set(signature, values[0] ?? null);
				} catch {
					failed++;
				}
			}
		}
	}
	return { statuses, failed };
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
 * hit_count, sources_used, cache, nexus, parity (JSON or null), latency_ms
 * (null on rows recorded without one), ts. Returns null when unconfigured,
 * like readEventsSource.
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
		`SELECT "run_id", "query_hash", "space", "state", "hit_count", "sources_used", "cache", "nexus", "parity", "latency_ms", "ts" FROM "anda_recall_runs" ORDER BY "ts" DESC LIMIT ${limit}`,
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

/** One relations-bank page request's own bound, mirroring the Hindsight plane's per-request timeout. */
const RELATIONS_QUERY_TIMEOUT_MS = 4_000;
const RELATIONS_PAGE_SIZE = 100;

/**
 * One relations-bank document as warehouse source facts, or null when the
 * item carries no document identity. Mapping against the real retain shape
 * (planes/relations.ts toRetainItems): the episode's `document_id` is
 * `rel:{kind}:{from}:{to}` and its metadata is `{relation_kind, from, to,
 * source_path, commit}`; the list item's own `id` is the fallback identity
 * when no `document_id` rides along. `relation_kind` falls back to the
 * `relation:<kind>` tag, `from_path` to metadata.source_path (the writer
 * sets both to the same path), and `updated_at` prefers the item's
 * updated_at, then created_at, then the same fields inside metadata.
 */
export function andaRelationFromDocument(item: unknown): DatabendSourceRow | null {
	if (!isRecordRow(item)) return null;
	const metadata = isRecordRow(item.metadata) ? item.metadata : {};
	const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
	const documentId = textOf(item.document_id) || textOf(item.id);
	if (documentId === "") return null;
	let relationKind = textOf(metadata.relation_kind);
	if (relationKind === "" && Array.isArray(item.tags)) {
		for (const tag of item.tags) {
			if (typeof tag === "string" && tag.startsWith("relation:")) {
				relationKind = tag.slice("relation:".length);
				break;
			}
		}
	}
	const updatedAt = textOf(item.updated_at) || textOf(item.created_at) || textOf(metadata.updated_at) || textOf(metadata.created_at);
	return {
		document_id: documentId,
		relation_kind: relationKind,
		from_path: textOf(metadata.from) || textOf(metadata.source_path),
		to_path: textOf(metadata.to),
		updated_at: updatedAt === "" ? null : updatedAt,
	};
}

/**
 * Anda relation episodes from the relations bank — a raw HTTP documents-list
 * read, because planes/hindsight.ts has no listing method (the shape mirrors
 * consistency-run.ts listBankDocuments): GET
 * `{url}/v1/default/banks/{bank}/documents?limit&offset` with Bearer auth and
 * a 4s per-request timeout, paged by offset against the body's `total`.
 * The bank is `bankForSurface(config, RELATION_BANK_SURFACE)`. At most
 * `limit` documents are examined. Fail-soft like the other readers: any
 * error, non-200, or malformed body returns null — a skip the caller
 * counts, never a throw across the sync.
 */
export async function readAndaRelationsSource(env: LedgerEnvRecord, limit: number): Promise<DatabendSourceRow[] | null> {
	assertLimit(limit);
	const config = hindsightFromEnv({ ...env });
	if (config === null) return null;
	const bank = bankForSurface(config, RELATION_BANK_SURFACE);
	try {
		const rows: DatabendSourceRow[] = [];
		let examined = 0;
		let offset = 0;
		while (examined < limit) {
			const pageSize = Math.min(RELATIONS_PAGE_SIZE, limit - examined);
			const response = await fetch(`${config.url}/v1/default/banks/${encodeURIComponent(bank)}/documents?limit=${pageSize}&offset=${offset}`, {
				method: "GET",
				headers: { authorization: `Bearer ${config.apiKey}` },
				signal: AbortSignal.timeout(RELATIONS_QUERY_TIMEOUT_MS),
			});
			if (!response.ok) return null;
			const body: unknown = await response.json().catch(() => null);
			if (!isRecordRow(body) || !Array.isArray(body.items)) return null;
			if (body.items.length === 0) break;
			for (const item of body.items) {
				examined++;
				const row = andaRelationFromDocument(item);
				if (row !== null) rows.push(row);
			}
			offset += body.items.length;
			const total = typeof body.total === "number" && Number.isFinite(body.total) ? body.total : null;
			if (total !== null && offset >= total) break;
		}
		return rows;
	} catch {
		return null;
	}
}

/** The formation dead-letter sink's fallback path (mirrors formationDeadLetterPath in anda/wiring.ts). */
const ANDA_FORMATION_DEAD_FALLBACK_PATH = "/var/lib/substrate/anda-formation-dead.jsonl";
/** The most dead-letter lines one read parses (the newest lines; the sink appends). */
const MAX_FORMATION_DEAD_LINES = 10_000;

/**
 * One formation dead-letter line as warehouse source facts, or null when the
 * line is not a usable dead-letter record. The sink line is
 * `{id, surface, text, attempts, deadLetteredAt}`; `text` is deliberately
 * NOT returned — it is sensitive and unbounded, and the warehouse keeps
 * identity/count only. Lines without a string id are malformed here.
 */
export function andaFormationDeadFromLine(line: string): DatabendSourceRow | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecordRow(parsed)) return null;
	const entryId = typeof parsed.id === "string" ? parsed.id : "";
	if (entryId === "") return null;
	const attemptsRaw = parsed.attempts;
	const attempts = typeof attemptsRaw === "number" && Number.isFinite(attemptsRaw) && attemptsRaw > 0 ? Math.floor(attemptsRaw) : 0;
	return {
		entry_id: entryId,
		surface: typeof parsed.surface === "string" ? parsed.surface : "",
		attempts,
		dead_lettered_at: typeof parsed.deadLetteredAt === "string" ? parsed.deadLetteredAt : null,
	};
}

/**
 * Formation dead letters from the durable JSONL sink the wiring appends to
 * (Lane 2): the path is this env record's SUBSTRATE_ANDA_FORMATION_DEAD_PATH
 * when set, else the StateDirectory fallback — resolved here, inside this
 * module, mirroring formationDeadLetterPath in anda/wiring.ts. Bounded to
 * the newest {@link MAX_FORMATION_DEAD_LINES} lines; blank lines are ignored
 * and malformed lines are skipped but counted. Returns null when the file
 * cannot be read (missing or unreadable) — a skip the caller counts, never
 * a throw across the sync.
 */
export async function readAndaFormationDeadSource(env: LedgerEnvRecord): Promise<{ rows: DatabendSourceRow[]; malformed: number } | null> {
	const path = env.SUBSTRATE_ANDA_FORMATION_DEAD_PATH?.trim() || ANDA_FORMATION_DEAD_FALLBACK_PATH;
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch {
		return null;
	}
	const lines = text.split("\n").slice(-MAX_FORMATION_DEAD_LINES);
	const rows: DatabendSourceRow[] = [];
	let malformed = 0;
	for (const line of lines) {
		if (line.trim() === "") continue;
		const row = andaFormationDeadFromLine(line);
		if (row === null) malformed++;
		else rows.push(row);
	}
	return { rows, malformed };
}

/** The most journal lines one read parses (the newest lines; the writers append). */
const MAX_JOURNAL_LINES = 10_000;

/**
 * One bounded journal read shared by the three Anda journal readers: the
 * newest {@link MAX_JOURNAL_LINES} lines of one append-only JSONL file,
 * blank lines ignored, malformed lines skipped but counted. Null when the
 * file cannot be read (missing or unreadable).
 */
async function readJournalSource(path: string, fromLine: (line: string) => DatabendSourceRow | null) {
	let text: string;
	try {
		text = await readFile(path, "utf8");
	} catch {
		return null;
	}
	const lines = text.split("\n").slice(-MAX_JOURNAL_LINES);
	const rows: DatabendSourceRow[] = [];
	let malformed = 0;
	for (const line of lines) {
		if (line.trim() === "") continue;
		const row = fromLine(line);
		if (row === null) malformed++;
		else rows.push(row);
	}
	return { rows, malformed };
}

/** The salience journal fallback path (Lane 2 appends here; see the v1.16 journal contracts). */
const ANDA_SALIENCE_FALLBACK_PATH = "/var/lib/substrate/anda-salience.jsonl";
/** The formation queue journal fallback path (Lane 2 appends here). */
const ANDA_FORMATION_QUEUE_FALLBACK_PATH = "/var/lib/substrate/anda-formation-queue.jsonl";
/** The FSM transition journal fallback path (Lane 2 appends here). */
const ANDA_FSM_TRANSITION_FALLBACK_PATH = "/var/lib/substrate/anda-fsm-transitions.jsonl";

/**
 * One salience journal line as warehouse source facts, or null when the line
 * is not a usable salience record. The journal line is
 * `{id, surface, salience, space, at}`; `salience` must be a finite number
 * and `id` a non-empty string.
 */
export function andaSalienceFromLine(line: string): DatabendSourceRow | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecordRow(parsed)) return null;
	const entryId = typeof parsed.id === "string" ? parsed.id : "";
	if (entryId === "") return null;
	const salience = parsed.salience;
	if (typeof salience !== "number" || !Number.isFinite(salience)) return null;
	return {
		entry_id: entryId,
		surface: typeof parsed.surface === "string" ? parsed.surface : "",
		salience,
		space: typeof parsed.space === "string" ? parsed.space : "",
		observed_at: typeof parsed.at === "string" ? parsed.at : null,
	};
}

/**
 * One formation queue journal line as warehouse source facts, or null when
 * the line is not a usable record. The journal line is
 * `{id, surface, action, at}`.
 */
export function andaFormationQueueFromLine(line: string): DatabendSourceRow | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecordRow(parsed)) return null;
	const entryId = typeof parsed.id === "string" ? parsed.id : "";
	if (entryId === "") return null;
	return {
		entry_id: entryId,
		surface: typeof parsed.surface === "string" ? parsed.surface : "",
		action: typeof parsed.action === "string" ? parsed.action : "",
		at: typeof parsed.at === "string" ? parsed.at : null,
	};
}

/**
 * One FSM transition journal line as warehouse source facts, or null when
 * the line is not a usable record. The journal line is
 * `{from, to, reason, at}`; both states must be non-empty strings.
 */
export function andaFsmTransitionFromLine(line: string): DatabendSourceRow | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecordRow(parsed)) return null;
	const fromState = typeof parsed.from === "string" ? parsed.from : "";
	const toState = typeof parsed.to === "string" ? parsed.to : "";
	if (fromState === "" || toState === "") return null;
	return {
		from_state: fromState,
		to_state: toState,
		reason: typeof parsed.reason === "string" ? parsed.reason : "",
		at: typeof parsed.at === "string" ? parsed.at : null,
	};
}

/**
 * Anda salience journal: the path is this env record's
 * SUBSTRATE_ANDA_SALIENCE_PATH when set, else the StateDirectory fallback.
 * Fail-soft like the formation dead-letter reader: null when unreadable.
 */
export async function readSalienceJournalSource(env: LedgerEnvRecord) {
	const path = env.SUBSTRATE_ANDA_SALIENCE_PATH?.trim() || ANDA_SALIENCE_FALLBACK_PATH;
	return readJournalSource(path, andaSalienceFromLine);
}

/**
 * Anda formation queue journal: SUBSTRATE_ANDA_FORMATION_QUEUE_PATH or the
 * StateDirectory fallback. Fail-soft: null when unreadable.
 */
export async function readFormationQueueJournalSource(env: LedgerEnvRecord) {
	const path = env.SUBSTRATE_ANDA_FORMATION_QUEUE_PATH?.trim() || ANDA_FORMATION_QUEUE_FALLBACK_PATH;
	return readJournalSource(path, andaFormationQueueFromLine);
}

/**
 * Anda FSM transition journal: SUBSTRATE_ANDA_FSM_TRANSITION_PATH or the
 * StateDirectory fallback. Fail-soft: null when unreadable.
 */
export async function readFsmTransitionJournalSource(env: LedgerEnvRecord) {
	const path = env.SUBSTRATE_ANDA_FSM_TRANSITION_PATH?.trim() || ANDA_FSM_TRANSITION_FALLBACK_PATH;
	return readJournalSource(path, andaFsmTransitionFromLine);
}

/**
 * The formation state one queue-journal action settles an entry into:
 * `enqueued`/`replayed` leave it queued, a drain `resolved` forms it,
 * `dead` dead-letters it, and `full` is the capacity refusal (the entry
 * never queued). Actions outside the wiring's closed set name no state.
 */
const FORMATION_STATE_BY_ACTION: Readonly<Record<string, string>> = {
	enqueued: "queued",
	replayed: "queued",
	resolved: "formed",
	dead: "dead",
	full: "refused-full",
};

/**
 * Current formation entries folded from the two durable formation journals:
 * the queue journal's per-entry actions in file order (the latest action is
 * the entry's state, its `at` the state's timestamp) and the dead-letter
 * sink (authoritative for a dead entry's attempt count and timestamp).
 * Attempts are journaled only at death, so a live or formed entry reports 0
 * — "not recorded", not "never attempted". One row per entry, in entry-id
 * order: {entry_id, surface, state, attempts, updated_at}.
 */
export function andaFormationFromJournals(queueRows: readonly DatabendSourceRow[], deadRows: readonly DatabendSourceRow[]): DatabendSourceRow[] {
	const byId = new Map<string, DatabendSourceRow>();
	for (const row of queueRows) {
		const entryId = typeof row.entry_id === "string" ? row.entry_id : "";
		const state = FORMATION_STATE_BY_ACTION[typeof row.action === "string" ? row.action : ""];
		if (entryId === "" || state === undefined) continue;
		byId.set(entryId, {
			entry_id: entryId,
			surface: typeof row.surface === "string" ? row.surface : "",
			state,
			attempts: byId.get(entryId)?.attempts ?? 0,
			updated_at: row.at ?? null,
		});
	}
	for (const row of deadRows) {
		const entryId = typeof row.entry_id === "string" ? row.entry_id : "";
		if (entryId === "") continue;
		const attemptsRaw = row.attempts;
		const attempts = typeof attemptsRaw === "number" && Number.isFinite(attemptsRaw) && attemptsRaw > 0 ? Math.floor(attemptsRaw) : 0;
		byId.set(entryId, {
			entry_id: entryId,
			surface: typeof row.surface === "string" ? row.surface : (byId.get(entryId)?.surface ?? ""),
			state: "dead",
			attempts,
			updated_at: row.dead_lettered_at ?? byId.get(entryId)?.updated_at ?? null,
		});
	}
	return [...byId.values()].sort((a, b) => String(a.entry_id).localeCompare(String(b.entry_id)));
}

/**
 * The live formation queue's durable read path: the wiring journals every
 * enqueue settlement and drain resolution to the formation-queue journal
 * and every dead letter to its sink, so the warehouse no longer needs the
 * serving process's in-memory outbox. Null when neither journal is readable
 * (a skip the caller records); malformed lines are counted across both.
 */
export async function readAndaFormationSource(env: LedgerEnvRecord): Promise<{ rows: DatabendSourceRow[]; malformed: number } | null> {
	const queue = await readFormationQueueJournalSource(env);
	const dead = await readAndaFormationDeadSource(env);
	if (queue === null && dead === null) return null;
	return { rows: andaFormationFromJournals(queue?.rows ?? [], dead?.rows ?? []), malformed: (queue?.malformed ?? 0) + (dead?.malformed ?? 0) };
}

/** The most DLQ lines one read parses across all DLQ files (the newest lines). */
const MAX_DLQ_LINES = 10_000;

/**
 * One sync DLQ line as warehouse source facts, or null when the line is not
 * a usable DLQ entry. The sync script's writeDlq appends
 * `{ts, source, table?, rows?, error}`; `table_name` accepts either the
 * `table_name` or the `table` spelling, `failed_at` is the entry `ts`, and
 * `path` is the DLQ file the line was read from (entries carry none). A line
 * with neither a source nor an error is malformed here.
 */
export function syncDlqFromLine(line: string, path: string): DatabendSourceRow | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(line);
	} catch {
		return null;
	}
	if (!isRecordRow(parsed)) return null;
	const source = typeof parsed.source === "string" ? parsed.source : "";
	const error = typeof parsed.error === "string" ? parsed.error : "";
	if (source === "" && error === "") return null;
	const tableName = typeof parsed.table_name === "string" ? parsed.table_name : typeof parsed.table === "string" ? parsed.table : "";
	const failedAt = typeof parsed.ts === "string" ? parsed.ts : typeof parsed.failed_at === "string" ? parsed.failed_at : null;
	return { source, table_name: tableName, path, error, failed_at: failedAt };
}

/**
 * Sync DLQ entries from every DLQ file in one directory: files whose name
 * starts with `baseName` (the sync script derives both from the dirname and
 * basename of its DLQ path, so this module never resolves the DLQ location
 * itself), oldest file first by mtime, newest {@link MAX_DLQ_LINES} lines
 * across all of them kept, malformed lines skipped but counted. Null when
 * the directory cannot be listed or holds no DLQ file.
 */
export async function readDlqSource(dir: string, baseName: string) {
	let names: string[];
	try {
		names = await readdir(dir);
	} catch {
		return null;
	}
	const stamped: { path: string; mtimeMs: number }[] = [];
	for (const name of names) {
		if (!name.startsWith(baseName)) continue;
		const path = join(dir, name);
		try {
			const info = await stat(path);
			if (info.isFile()) stamped.push({ path, mtimeMs: info.mtimeMs });
		} catch {
			// A vanished entry is simply not read.
		}
	}
	if (stamped.length === 0) return null;
	stamped.sort((a, b) => a.mtimeMs - b.mtimeMs || a.path.localeCompare(b.path));
	const lines: { line: string; path: string }[] = [];
	for (const file of stamped) {
		let text: string;
		try {
			text = await readFile(file.path, "utf8");
		} catch {
			continue;
		}
		for (const line of text.split("\n")) lines.push({ line, path: file.path });
	}
	const rows: DatabendSourceRow[] = [];
	let malformed = 0;
	for (const entry of lines.slice(-MAX_DLQ_LINES)) {
		if (entry.line.trim() === "") continue;
		const row = syncDlqFromLine(entry.line, entry.path);
		if (row === null) malformed++;
		else rows.push(row);
	}
	return { rows, malformed };
}

/** The Anda FSM snapshot source: the serving process health endpoint on loopback. */
const ANDA_HEALTHZ_URL = "http://127.0.0.1:7410/healthz";
const ANDA_HEALTHZ_TIMEOUT_MS = 4_000;

/** One cumulative operation-outcome count: a finite positive number floored, else 0. */
function operationCountOf(record: { [key: string]: unknown }, key: string): number {
	const value = record[key];
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/**
 * One Anda FSM snapshot row from a health body, or null when the body
 * carries no Anda lifecycle. The Anda block is read from `anda`, or
 * `fabric.anda`, or the body itself; its `lifecycle` is the Nexus FSM state
 * and `operations` holds the cumulative terminal outcome counts by
 * OperationState name (success, empty, error, degraded, cancelled), missing
 * or malformed counts reading 0.
 */
export function andaFsmSnapshotFromHealth(body: unknown, sampledAt: string): DatabendSourceRow | null {
	if (!isRecordRow(body)) return null;
	const fabric = isRecordRow(body.fabric) ? body.fabric : null;
	const anda = isRecordRow(body.anda) ? body.anda : fabric !== null && isRecordRow(fabric.anda) ? fabric.anda : body;
	const lifecycle = typeof anda.lifecycle === "string" ? anda.lifecycle : "";
	if (lifecycle === "") return null;
	const operations = isRecordRow(anda.operations) ? anda.operations : {};
	return {
		lifecycle,
		successes: operationCountOf(operations, "success"),
		empty: operationCountOf(operations, "empty"),
		errors: operationCountOf(operations, "error"),
		degraded: operationCountOf(operations, "degraded"),
		cancelled: operationCountOf(operations, "cancelled"),
		sampled_at: sampledAt,
	};
}

/**
 * One Anda FSM snapshot row per sync, from the serving process health
 * endpoint (loopback, 4 s timeout). Fail-soft: any error, non-200, malformed
 * body, or a body with no Anda lifecycle returns null — a skip the caller
 * counts, never a throw across the sync. The fetch and URL are parameters
 * only so tests can inject a fake (`fetch` is the global default).
 */
export async function readAndaFsmSnapshotSource(fetchImpl: typeof fetch = fetch, url = ANDA_HEALTHZ_URL) {
	try {
		const response = await fetchImpl(url, { method: "GET", signal: AbortSignal.timeout(ANDA_HEALTHZ_TIMEOUT_MS) });
		if (!response.ok) return null;
		const body: unknown = await response.json().catch(() => null);
		const row = andaFsmSnapshotFromHealth(body, new Date().toISOString());
		return row === null ? null : [row];
	} catch {
		return null;
	}
}

/**
 * Bump the warehouse generation counter ({@link WAREHOUSE_GEN_KEY}) so cached
 * warehouse answers refresh after a sync. Fail-soft by contract: the verdict
 * string is `bumped`, `skipped:no-cache-env` (no cache URL in this env
 * record) or `skipped:incr-failed`; this never throws and never blocks a sync.
 */
export async function bumpWarehouseGeneration(env: LedgerEnvRecord, deadlineMs = CACHE_DEADLINE_MS) {
	const url = env.DRAGONFLY_URL?.trim();
	if (!url) return "skipped:no-cache-env";
	let client: RedisClient | null = null;
	try {
		const redis = new RedisClient(url, { connectionTimeout: CACHE_CONNECT_TIMEOUT_MS, idleTimeout: deadlineMs, autoReconnect: false, maxRetries: 0, enableOfflineQueue: false });
		client = redis;
		await withDeadline(redis.connect().then(() => redis.incr(WAREHOUSE_GEN_KEY)), deadlineMs, "cache generation bump");
		return "bumped";
	} catch {
		return "skipped:incr-failed";
	} finally {
		try {
			client?.close();
		} catch {
			// The socket is already gone.
		}
	}
}
