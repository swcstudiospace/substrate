/**
 * The Databend derived-warehouse client (ADR 0016): the seventh store, a read-only copy of the estate.
 *
 * Reached ONLY through substrate-mcp. Everything here is fail-open: every call settles to a value that never
 * rejects and never carries a secret — an ok answer carrying a value, or a failure carrying a closed reason.
 * Unconfigured (`DATABEND_URL` unset) every call answers `not-configured` and sends nothing, so the
 * authoritative planes keep serving exactly as before.
 *
 * Wire: `POST {url}/v1/query/` with `{ sql }` and Basic auth (`DATABEND_USER`/`DATABEND_PASSWORD`, by env
 * name only; the password rides only in the Authorization header). A success answers
 * `{ state: "Succeeded", schema: [{ name, type }], data: [[...]], error: null }`; rows are rebuilt by
 * zipping `schema` names over `data` cells. A page after the first that fails, is stateless, or is
 * truncated throws instead of being returned as a partial result.
 *
 * Error classification is by HTTP status: 401/403 is `auth`, 5xx is `unavailable`, anything else non-2xx is
 * `bad-response`; a thrown fetch is `timeout` when it is an abort/timeout and `unavailable` otherwise, and an
 * open breaker (`BreakerOpenError`, whose message carries "circuit open") is `breaker-open`. The query POST
 * and every page GET send `redirect: "error"` (a redirect would carry the query and credentials off the
 * validated endpoint), so a 3xx answer — returned, as a mock may, or thrown as a fetch refusal, on the
 * first page or a later one — is `bad-response`, matching the initial POST's explicit 3xx handling
 * without widening the closed reason union. Point `DATABEND_URL` at the final endpoint instead. No URL,
 * SQL or credentials ever appear in a reason. Thrown causes are walked deeply (`cause` chains and
 * `AggregateError.errors`, with codes) because Bun/undici nest fetch failures several levels down, and
 * the outermost error carrying a specific signal (breaker, page HTTP status, redirect, timeout) wins;
 * a pagination-shape `databend:` message is only the fallback when no deeper cause carries one.
 *
 * The production caller hands in a `gatedFetch` over this plane's circuit breaker (the `databend` aux
 * plane), so an open breaker answers `breaker-open` without a request. `probe()` caches its last
 * `{ version, latencyMs }` on the client, read synchronously by the fabric snapshot.
 *
 * The client interface names its promise return types through `ReturnType` of the worker functions below:
 * each worker is an async function whose settled union is inferred, and the interface exposes exactly that
 * promise, so the two can never drift apart.
 */
import type { PlaneFetch } from "@substrate/observability";
import { DEFAULT_DATABEND_DATABASE, type DatabendConfig } from "../config.ts";

/** Why a call answered nothing. Closed: the fabric, the health view and the warehouse tools switch on it. */
export const DATABEND_REASONS = ["not-configured", "breaker-open", "timeout", "unavailable", "bad-response", "auth"] as const;
export type DatabendReason = (typeof DATABEND_REASONS)[number];

/** One warehouse row: the wire `schema` names zipped over a `data` cell array. */
export interface DatabendRow {
	[key: string]: unknown;
}

/** The warehouse tables of the ADR 0016 contract, in coverage-report order. */
export const WH_TABLES = ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs", "wh_anchors", "wh_sync_runs", "wh_graph_edges", "wh_graph_steps", "wh_phase_state", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_formation", "wh_cache_snapshot", "wh_anda_relations", "wh_anda_formation_dead", "wh_sync_dlq", "wh_anda_salience", "wh_anda_formation_queue", "wh_anda_fsm_transitions", "wh_anda_fsm_snapshots", "wh_anda_settlements", "wh_hindsight_bank_stats"] as const;

/**
 * The warehouse views of the ADR 0016 contract, in coverage-report order. Views carry no
 * `ingested_at` of their own, so coverage counts rows only (newest stays null) and a view
 * that cannot be counted fails soft to 0 rather than failing the tables' reading.
 */
export const WH_VIEWS = ["wh_v_memory_recent", "wh_v_graph_open_leases", "wh_v_steering", "wh_v_loop_coverage", "wh_v_anda_formation_health", "wh_v_anchor_coverage", "wh_v_resource_usage", "wh_v_graph_blocked", "wh_v_error_burn", "wh_v_anda_recall_trend", "wh_v_ledger_chain", "wh_v_sync_lag", "wh_v_lease_turnover", "wh_v_docs_provenance_gap", "wh_v_anchor_event_gap", "wh_v_hindsight_bank_trend", "wh_v_anda_recall_sources", "wh_v_anda_sessions", "wh_v_anda_decisions_daily", "wh_v_swarm_handoffs", "wh_v_sync_dlq_trend", "wh_v_graph_progress", "wh_v_resource_stale", "wh_v_corpus_lag", "wh_v_anchor_trend", "wh_v_handoff_formation", "wh_v_anda_settlement_lag", "wh_v_anda_nexus_trend", "wh_v_anda_recall_perf", "wh_v_contradictions", "wh_v_memory_clusters", "wh_v_memory_health"] as const;
export type WhView = (typeof WH_VIEWS)[number];

/** The chain check behind `wh_v_ledger_chain` (WH-1), over any relation with `session_id, ts, event_id, hash, prev`: one row per event whose `prev` is not its predecessor's hash. */
export const ledgerChainSql = (source: string): string =>
	`SELECT session_id, ts, event_id, hash, prev, expected_prev FROM (SELECT session_id, ts, event_id, hash, prev, coalesce(lag(hash) OVER (PARTITION BY session_id ORDER BY ts, event_id), '') AS expected_prev FROM ${source} WHERE hash <> '') AS chained WHERE prev <> expected_prev`;

/** One search hit across the warehouse tables. Names and text only; never a URL or a credential. */
export interface WarehouseHit {
	kind: string;
	id: string;
	title: string;
	snippet: string;
	source: string;
	contentHash: string;
	updatedAt: string | null;
}

/** The warehouse search hit kinds, the closed set a `kind` filter may name. */
export const WAREHOUSE_HIT_KINDS = ["memory", "event", "resource", "doc"] as const;
export type WarehouseHitKind = (typeof WAREHOUSE_HIT_KINDS)[number];

/** Optional search refinements. `surface` filters only the tables that carry a surface column; `kind` restricts the search to one table's branch. */
export interface WarehouseSearchOptions {
	surface?: string;
	kind?: WarehouseHitKind;
	/** Caller deadline (F-6): aborts the in-flight statement when the plane deadline fires, instead of leaking it in the background. */
	signal?: AbortSignal;
}

/** A runtime `kind` value clamped to the closed set: anything else (an untyped caller passing junk) is no filter, the way `clampSearchLimit` treats a bad limit. */
export function clampWarehouseHitKind(kind: WarehouseHitKind | string | undefined): WarehouseHitKind | undefined {
	return (WAREHOUSE_HIT_KINDS as readonly string[]).includes(kind ?? "") ? (kind as WarehouseHitKind) : undefined;
}

/** Per-table warehouse coverage: a row count and the newest `ingested_at`, stringified. */
export interface WarehouseTableCoverage {
	table: string;
	rows: number;
	newestIngestedAt: string | null;
}

/** The warehouse coverage reading: per-table counts, per-view counts and the table total. */
export interface WarehouseCoverage {
	database: string;
	tables: WarehouseTableCoverage[];
	views: WarehouseTableCoverage[];
	/** Docs whose updated stamp (ingested fallback) is older than the newest doc stamp minus 7 days; 0 when that count could not be read. */
	docsStale: number;
	/** Docs missing a commit or a source path (the provenance gap); 0 when that count could not be read. */
	docsProvenanceMissing: number;
	totalRows: number;
}

/** What the client has seen, for the fabric row. A version, a database name and a latency; no URL, no key. */
export interface DatabendSnapshot {
	version: string | null;
	database: string;
	latencyMs: number | null;
}

/** The search worker's promise type, inferred so the client interface cannot drift from it. */
export type SearchWorkerResult = typeof searchWorker extends (state: DatabendState, text: string, limit?: number, opts?: WarehouseSearchOptions) => infer R ? R : never;

export interface DatabendClient {
	/** Whether `DATABEND_URL` is set. When false every call answers `not-configured` and sends nothing. */
	readonly configured: boolean;
	/** One SQL read against the warehouse, parsed to rows by the wire schema names. */
	query(sql: string, timeoutMs?: number, signal?: AbortSignal): ReturnType<typeof queryWorker>;
	/** `SELECT version()`; on success the version and latency are cached for `snapshot()`. */
	probe(timeoutMs?: number): ReturnType<typeof probeWorker>;
	/** A text search over the memory, resource, doc and event tables; the limit is clamped to 1..50. */
	search(text: string, limit?: number, opts?: WarehouseSearchOptions): SearchWorkerResult;
	/** Per-table row counts and newest `ingested_at` over every warehouse table. */
	coverage(signal?: AbortSignal): ReturnType<typeof coverageWorker>;
	snapshot(): DatabendSnapshot;
}

export interface DatabendDeps {
	/** Production passes a `gatedFetch` over the plane's breaker. */
	fetch?: PlaneFetch;
	/** A monotonic-enough clock, ms. */
	now?: () => number;
}

/** The most hits one search returns after clamping; the search default is {@link DEFAULT_SEARCH_LIMIT}. */
export const MAX_SEARCH_LIMIT = 50;
export const DEFAULT_SEARCH_LIMIT = 10;
/** Snippet length a search carries, in characters. */
export const SNIPPET_CHARS = 240;

/** The bounded operation label for one Databend request: a fixed table, never the path itself. */
export function databendOp(input: string | URL | Request): string;
export function databendOp(method: string, url: string): string;
export function databendOp(inputOrMethod: string | URL | Request, url?: string): string {
	const raw = url ?? (typeof inputOrMethod === "string" ? inputOrMethod : inputOrMethod instanceof URL ? inputOrMethod.toString() : inputOrMethod.url);
	const path = raw.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/\?.*$/, "");
	return /(^|\/)v1\/query(\/|$)/.test(path) ? "query" : "other";
}

/**
 * Databend answers a large or slow result in pages: the first answer can be `Running` with a `next_uri`, and each page
 * after it carries more rows until `next_uri` points at this query's `/final`. Returns one body with every page's rows
 * and the last page's schema and state; a later page that fails is thrown, never returned as a partial result. `get` fetches one page path with the query's own
 * credentials and deadline.
 */
/** Bounds on one paged result, so an endless or cyclic page chain fails fast instead of growing without bound. */
export const MAX_DATABEND_PAGES = 1_000;
export const MAX_DATABEND_ROWS = 1_000_000;

/**
 * The `next_uri` resolved against a dummy origin: only an origin-relative path whose resolved pathname
 * contains a `/v1/query/` segment is followed, so dot-segment traversal (which URL parsing resolves away)
 * cannot smuggle the query's credentials outside the query API. Any configured base-url prefix before
 * that segment (a prefixed proxy: config.url `…/databend`, next_uri `/databend/v1/query/…`) is stripped;
 * callers re-add the configured prefix when they fetch `${config.url}${path}`, so both the prefixed and
 * unprefixed spellings resolve to the one query-API path.
 */
function resolveDatabendNextUri(nextUri: string): string {
	if (/^[a-z][a-z0-9+.-]*:/i.test(nextUri) || nextUri.startsWith("//") || nextUri.includes("\\")) throw new Error("databend: next_uri outside the query API");
	let resolved: URL;
	try {
		resolved = new URL(nextUri, "http://databend.invalid");
	} catch {
		throw new Error("databend: next_uri outside the query API");
	}
	// Percent-encoded dot segments or separators (%2e, %2f, %5c, incl. double-encoded) must not
	// slip past the prefix check only to be decoded downstream outside /v1/query/.
	if (/%(2e|2f|5c)/i.test(resolved.pathname)) throw new Error("databend: next_uri outside the query API");
	let decoded = resolved.pathname;
	for (let round = 0; round < 3; round += 1) {
		let nextDecoded: string;
		try {
			nextDecoded = decodeURIComponent(decoded);
		} catch {
			throw new Error("databend: next_uri outside the query API");
		}
		if (nextDecoded === decoded) break;
		decoded = nextDecoded;
	}
	if (decoded.includes("\\") || decoded.split("/").some((segment) => segment === "." || segment === "..")) throw new Error("databend: next_uri outside the query API");
	const decodedIndex = decoded.indexOf("/v1/query/");
	const rawIndex = resolved.pathname.indexOf("/v1/query/");
	if (decodedIndex === -1 || rawIndex === -1) throw new Error("databend: next_uri outside the query API");
	return `${resolved.pathname.slice(rawIndex)}${resolved.search}`;
}

export async function followDatabendPages(first: unknown, get: (path: string) => Promise<unknown>): Promise<unknown> {
	let page = asRecord(first);
	if (page === null || !Array.isArray(page.data)) return first;
	if ((page.error !== null && page.error !== undefined) || (page.state !== "Succeeded" && page.state !== "Running")) return first;
	const data: unknown[] = [...page.data];
	if (data.length > MAX_DATABEND_ROWS) throw new Error("databend: too many rows in paged result");
	const seen = new Set<string>();
	let pages = 0;
	// Anchor pagination to the query id the first page declares for itself (`id`, else `query_id`), never
	// to the id a next_uri spells: a first response whose next_uri names another query must fail before
	// any page of that other query is fetched with this query's credentials. No declared id, no paging.
	const declaredId = (record: { [key: string]: unknown }): string | null => {
		const byId = typeof record.id === "string" && record.id !== "" ? record.id : null;
		const byQueryId = typeof record.query_id === "string" && record.query_id !== "" ? record.query_id : null;
		if (byId !== null && byQueryId !== null && byId !== byQueryId) throw new Error("databend: paged result incomplete");
		return byId ?? byQueryId;
	};
	const queryId: string | null = declaredId(page);
	while (typeof page.next_uri === "string" && page.next_uri !== "") {
		// Only the query API's own pages are followed, so the credentials go nowhere else.
		const path = resolveDatabendNextUri(page.next_uri);
		const pathname = path.split("?")[0] ?? "";
		// The terminal page is exactly /v1/query/<this query id>/final — not any path ending in /final.
		const finalMatch = /^\/v1\/query\/([^/]+)\/final\/?$/.exec(pathname);
		if (finalMatch !== null) {
			if (queryId === null || finalMatch[1] !== queryId || page.state !== "Succeeded") throw new Error("databend: paged result incomplete");
			break;
		}
		const idMatch = /^\/v1\/query\/([^/]+)(?:\/|$)/.exec(pathname);
		if (idMatch === null || queryId === null || queryId !== idMatch[1]) throw new Error("databend: paged result incomplete");
		if (seen.has(path)) throw new Error("databend: cyclic next_uri in paged result");
		seen.add(path);
		pages += 1;
		if (pages > MAX_DATABEND_PAGES) throw new Error("databend: too many pages in paged result");
		const next = asRecord(await get(path));
		if (next === null || !Array.isArray(next.data) || (next.error !== null && next.error !== undefined) || (next.state !== "Succeeded" && next.state !== "Running")) throw new Error("databend: paged result incomplete");
		const nextId = declaredId(next);
		if (nextId !== null && nextId !== queryId) throw new Error("databend: paged result incomplete");
		for (const row of next.data) data.push(row);
		if (data.length > MAX_DATABEND_ROWS) throw new Error("databend: too many rows in paged result");
		page = next;
	}
	// Only a terminal Succeeded page is accepted as complete: a still-Running page (with no
	// next_uri), an errored page, or a stateless/other-state page fails instead of returning
	// partial rows to a caller that does not re-validate.
	if ((page.error !== null && page.error !== undefined) || page.state !== "Succeeded") throw new Error("databend: paged result incomplete");
	return { ...page, data };
}

/** Escape one value for a single-quoted Databend string literal: backslash first, then quote, CR and LF. */
export function escapeDatabendString(value: string): string {
	return value.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

/** Escape a search term for a LIKE pattern: the string escapes plus `%` and `_`, so wildcards stay literal. */
function escapeLikeTerm(text: string): string {
	return text.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_").replaceAll("'", "\\'").replaceAll("\r", "\\r").replaceAll("\n", "\\n");
}

/** A database identifier safe to interpolate: a plain name, else the contract default. */
function databaseName(database: string | undefined): string {
	if (database === undefined) return DEFAULT_DATABEND_DATABASE;
	return /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : DEFAULT_DATABEND_DATABASE;
}

/** Clamp a search limit into 1..{@link MAX_SEARCH_LIMIT}; a non-finite limit is the default. */
export function clampSearchLimit(limit: number | undefined): number {
	if (limit === undefined) return DEFAULT_SEARCH_LIMIT;
	if (!Number.isFinite(limit)) return DEFAULT_SEARCH_LIMIT;
	return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.floor(limit)));
}

/** Search-hit kind priority, best first: memory outranks resources, docs, then events. */
export const SEARCH_KIND_ORDER = ["memory", "resource", "doc", "event"] as const;

/**
 * The warehouse search SQL: one UNION ALL over `wh_memory`, `wh_resources`, `wh_docs` and `wh_events`,
 * `substr(body, 1, 240)` snippets, bounded by the clamped limit. Ranking is deterministic: a title
 * match (the unified `title` column — subject, name, doc title or summary per branch) first, then
 * kind priority ({@link SEARCH_KIND_ORDER}), then newest first. `opts.surface`, when set, filters
 * only the branches whose table carries a surface column (the memory and event tables); the resource
 * and doc branches have no surface column and stay unfiltered. `opts.kind`, when it clamps to a
 * known hit kind, keeps only that kind's branch; an unknown kind is ignored. Pure.
 */
export function buildSearchSql(text: string, limit?: number, database?: string, opts?: WarehouseSearchOptions): string {
	const db = databaseName(database);
	const pattern = `%${escapeLikeTerm(text)}%`;
	const surface = opts?.surface;
	const surfaceFilter = surface ? ` AND surface = '${escapeDatabendString(surface)}'` : "";
	const branchesByKind = {
		memory: `SELECT 'memory' AS kind, entry_id AS id, subject AS title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, scope AS source, content_hash, created_at AS updated_at FROM ${db}.wh_memory WHERE (body LIKE '${pattern}' OR subject LIKE '${pattern}')${surfaceFilter}`,
		resource: `SELECT 'resource' AS kind, resource_id AS id, name AS title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, source_path AS source, content_hash, updated_at FROM ${db}.wh_resources WHERE body LIKE '${pattern}'`,
		doc: `SELECT 'doc' AS kind, doc_id AS id, title, substr(body, 1, ${SNIPPET_CHARS}) AS snippet, source_path AS source, content_hash, updated_at FROM ${db}.wh_docs WHERE body LIKE '${pattern}' OR title LIKE '${pattern}'`,
		event: `SELECT 'event' AS kind, event_id AS id, summary AS title, substr(payload, 1, ${SNIPPET_CHARS}) AS snippet, repo AS source, content_hash, ts AS updated_at FROM ${db}.wh_events WHERE (payload LIKE '${pattern}' OR summary LIKE '${pattern}')${surfaceFilter}`,
	};
	const onlyKind = clampWarehouseHitKind(opts?.kind);
	const branches = SEARCH_KIND_ORDER.filter((kind) => onlyKind === undefined || kind === onlyKind).map((kind) => branchesByKind[kind]);
	const kindCases = SEARCH_KIND_ORDER.map((kind, index) => `WHEN '${kind}' THEN ${index}`).join(" ");
	return `SELECT * FROM (${branches.join(" UNION ALL ")}) ORDER BY CASE WHEN title LIKE '${pattern}' THEN 0 ELSE 1 END, CASE kind ${kindCases} ELSE ${SEARCH_KIND_ORDER.length} END, updated_at DESC LIMIT ${clampSearchLimit(limit)}`;
}

/** The coverage SQL: per warehouse table, `count(*)` and `max(ingested_at)` over one UNION ALL. Pure. */
export function buildCoverageSql(database?: string): string {
	const db = databaseName(database);
	const branches = WH_TABLES.map((table) => `SELECT '${table}' AS table_name, count(*) AS rows, max(ingested_at) AS newest_ingested_at FROM ${db}.${table}`);
	return branches.join(" UNION ALL ");
}

/** One view's row-count SQL for coverage. Views carry no `ingested_at`, so counts only. Pure. */
export function buildViewCountSql(view: WhView, database?: string): string {
	return `SELECT count(*) AS rows FROM ${databaseName(database)}.${view}`;
}

/** The stale-docs count SQL for coverage: docs whose updated stamp (ingested fallback) is older than the newest doc stamp minus 7 days. Pure. */
export function buildDocsStaleSql(database?: string): string {
	const db = databaseName(database);
	return `SELECT count(*) AS rows FROM ${db}.wh_docs WHERE NOT coalesce(updated_at, ingested_at) >= (SELECT max(coalesce(updated_at, ingested_at)) FROM ${db}.wh_docs) - INTERVAL 7 DAY`;
}

/** The docs provenance-gap count SQL for coverage: docs with no commit or no source path. Pure. */
export function buildDocsProvenanceGapSql(database?: string): string {
	const db = databaseName(database);
	return `SELECT count(*) AS rows FROM ${db}.wh_docs WHERE commit = '' OR source_path = ''`;
}

/** The newest scored Anda recall run's worst recall@K: the latest scored run row's worst column, cast from its stored string. Pure. */
export function buildAndaRecallWorstSql(database?: string): string {
	const db = databaseName(database);
	return `SELECT CAST(worst_recall_at_k AS DOUBLE) AS worst FROM ${db}.wh_anda_recall_runs WHERE scored = 'true' ORDER BY ran_at DESC LIMIT 1`;
}

function errorName(cause: unknown): string {
	return cause instanceof Error ? cause.name : "";
}

function isTimeout(cause: unknown): boolean {
	const name = errorName(cause);
	return name === "TimeoutError" || name === "AbortError";
}

const MAX_ERROR_CHAIN_DEPTH = 100;
const MAX_ERROR_CHAIN_NODES = 1000;

/** The specific fetch redirect refusal (`redirect: "error"`), by code/name or exact refusal wording — never any message merely containing "redirect". */
function isFetchRedirectRefusal(err: Error): boolean {
	// Bun reports the refusal as code `UnexpectedRedirect`; undici as `ERR_FETCH_REDIRECT` or one of the messages below.
	if (errorCode(err) === "UnexpectedRedirect" || errorCode(err) === "ERR_FETCH_REDIRECT" || err.name === "ERR_FETCH_REDIRECT") return true;
	const message = err.message.trim().toLowerCase();
	return message === "fetch redirect mode is set to error" || message === "redirect mode is error" || message === "redirect mode is set to error" || message === "fetch redirect mode is set to 'error'" || message === "redirect mode is set to 'error'";
}

/** Every error reachable from `cause` through `cause` chains and `AggregateError.errors`, in BFS (strictly outermost-first) order, cycle-safe and depth/visited-capped, iteratively so a deep crafted chain cannot overflow the stack. Bun/undici nest fetch failures several levels deep, so a one-level check misses them. */
function errorChain(cause: unknown): Error[] {
	const seen = new Set<unknown>();
	const chain: Error[] = [];
	const queue: { node: Error; depth: number }[] = [];
	const enqueue = (node: unknown, depth: number): void => {
		if (!(node instanceof Error) || seen.has(node) || depth > MAX_ERROR_CHAIN_DEPTH || queue.length >= MAX_ERROR_CHAIN_NODES) return;
		seen.add(node);
		queue.push({ node, depth });
	};
	enqueue(cause, 0);
	for (let head = 0; head < queue.length; head += 1) {
		const { node, depth } = queue[head] as { node: Error; depth: number };
		chain.push(node);
		enqueue((node as { cause?: unknown }).cause, depth + 1);
		const errors: unknown = (node as { errors?: unknown }).errors;
		if (Array.isArray(errors)) for (const inner of errors) enqueue(inner, depth + 1);
	}
	return chain;
}

function errorCode(cause: Error): string {
	const code: unknown = (cause as { code?: unknown }).code;
	return typeof code === "string" ? code : "";
}

/** The closed reason for a thrown cause: the breaker's refusal keeps its name, a timeout keeps its, the rest is unavailable. */
function classifyThrown(cause: unknown): DatabendReason {
	const chain = errorChain(cause);
	// Outermost specific signal wins, checked per error in chain order: a deep `circuit open` or
	// `databend:` must not outrank a top-level timeout/redirect, and a `databend:` wrapper must not
	// mask the timeout/redirect it wraps.
	for (const err of chain) {
		if (err.name === "BreakerOpenError" || err.message.includes("circuit open")) return "breaker-open";
		// A later page's HTTP failure classifies like the initial POST's, explicitly including 3xx.
		const pageHttp = /databend page (?:failed \()?http (\d{3})\)?/i.exec(err.message);
		if (pageHttp !== null) {
			const status = Number(pageHttp[1]);
			if (status === 401 || status === 403) return "auth";
			if (status > 299 && status < 400) return "bad-response";
			if (status > 499) return "unavailable";
			return "bad-response";
		}
		// `redirect: "error"` refuses a 3xx fetch by throwing, often nested deep (or in an
		// AggregateError/code): a bad response wherever it surfaces, as a returned 3xx is.
		if (isFetchRedirectRefusal(err)) return "bad-response";
		if (isTimeout(err) || errorCode(err) === "ETIMEDOUT") return "timeout";
	}
	// Pagination-shape failures raised by followDatabendPages are a bad response, not
	// unavailability — but only when no cause in the chain carries a specific signal above.
	if (chain.some((err) => err.message.startsWith("databend:"))) return "bad-response";
	return "unavailable";
}

function asRecord(value: unknown): { [key: string]: unknown } | null {
	if (value === null) return null;
	if (Array.isArray(value)) return null;
	if (typeof value !== "object") return null;
	return value as { [key: string]: unknown };
}

/** The wire body as rows, or null when it is not a Succeeded query answer with a schema and data arrays. */
export function parseQueryRows(body: unknown): DatabendRow[] | null {
	const record = asRecord(body);
	if (record === null) return null;
	if (record.state !== "Succeeded") return null;
	if (record.error !== null) {
		if (record.error !== undefined) return null;
	}
	const schema: unknown = record.schema;
	const data: unknown = record.data;
	if (!Array.isArray(schema)) return null;
	if (!Array.isArray(data)) return null;
	const names: string[] = [];
	for (const column of schema) {
		const entry = asRecord(column);
		const name: unknown = entry?.name;
		if (typeof name !== "string") return null;
		if (name === "") return null;
		names.push(name);
	}
	const rows: DatabendRow[] = [];
	for (const cells of data) {
		if (!Array.isArray(cells)) return null;
		const row: DatabendRow = {};
		for (const entry of names.entries()) {
			const index = entry[0];
			const name = entry[1];
			const cell: unknown = cells[index];
			row[name] = cell === undefined ? null : cell;
		}
		rows.push(row);
	}
	return rows;
}

/** A cell as text: strings pass, numbers and booleans stringify, everything else is empty. */
function textOf(value: unknown): string {
	if (typeof value === "string") return value;
	if (typeof value === "number") return String(value);
	if (typeof value === "boolean") return String(value);
	return "";
}

/** A timestamp cell as text: null stays null, anything present is stringified. */
function timestampOf(value: unknown): string | null {
	if (value === null) return null;
	if (value === undefined) return null;
	if (typeof value === "string") return value === "" ? null : value;
	if (typeof value === "number") return String(value);
	if (typeof value === "boolean") return String(value);
	return null;
}

/** A count cell as a number: numbers pass, numeric strings parse, anything else is 0. */
function countOf(value: unknown): number {
	if (typeof value === "number") {
		if (!Number.isFinite(value)) return 0;
		return Math.max(0, Math.floor(value));
	}
	if (typeof value === "string") {
		if (value.trim() === "") return 0;
		const parsed = Number(value);
		if (!Number.isFinite(parsed)) return 0;
		return Math.max(0, Math.floor(parsed));
	}
	return 0;
}

/** The mutable client state the workers share. */
interface DatabendState {
	config: DatabendConfig | null;
	fetchImpl: PlaneFetch;
	now: () => number;
	database: string;
	lastVersion: string | null;
	lastLatencyMs: number | null;
}

type Sent = { ok: true; rows: DatabendRow[]; latencyMs: number } | { ok: false; reason: DatabendReason };

async function sendQuery(state: DatabendState, sql: string, timeoutMs: number, signal?: AbortSignal): Promise<Sent> {
	const config = state.config;
	if (config === null) return { ok: false, reason: "not-configured" };
	// An already-aborted caller (or plane deadline) never sends a request: the abort listener below would never fire for it.
	if (signal?.aborted) return { ok: false, reason: "timeout" };
	const started = state.now();
	const headers = { accept: "application/json", authorization: `Basic ${Buffer.from(`${config.user}:${config.password ?? ""}`).toString("base64")}` };
	let response: Response;
	// The caller's deadline aborts the in-flight request itself, not only the caller's race (F-6). The timer and
	// listener stay armed until the body is read, so a response that stalls after its headers is still cut at timeoutMs.
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const onAbort = (): void => controller.abort();
	signal?.addEventListener("abort", onAbort, { once: true });
	try {
		try {
			response = await state.fetchImpl(`${config.url}/v1/query/`, {
				method: "POST",
				headers: {
					accept: "application/json",
					"content-type": "application/json",
					authorization: `Basic ${Buffer.from(`${config.user}:${config.password ?? ""}`).toString("base64")}`,
				},
				body: JSON.stringify({ sql }),
				signal: controller.signal,
				// The endpoint was validated at boot; a redirect would send the query and credentials somewhere it was not.
				redirect: "error",
			});
		} catch (cause) {
			return { ok: false, reason: classifyThrown(cause) };
		}
		const latencyMs = Math.max(0, state.now() - started);
		if (!response.ok) {
			if (response.status === 401) return { ok: false, reason: "auth" };
			if (response.status === 403) return { ok: false, reason: "auth" };
			if (response.status > 299 && response.status < 400) return { ok: false, reason: "bad-response" };
			if (response.status > 499) return { ok: false, reason: "unavailable" };
			return { ok: false, reason: "bad-response" };
		}
		let body: unknown;
		try {
			body = await response.json();
		} catch {
			if (controller.signal.aborted || signal?.aborted) return { ok: false, reason: "timeout" };
			return { ok: false, reason: "bad-response" };
		}
		try {
			body = await followDatabendPages(body, async (path) => {
				const page = await state.fetchImpl(`${config.url}${path}`, { method: "GET", headers, signal: controller.signal, redirect: "error" });
				if (!page.ok) throw new Error(`databend page http ${page.status}`);
				return page.json();
			});
		} catch (cause) {
			return { ok: false, reason: classifyThrown(cause) };
		}
		const rows = parseQueryRows(body);
		if (rows === null) return { ok: false, reason: "bad-response" };
		state.lastLatencyMs = latencyMs;
		return { ok: true, rows, latencyMs };
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", onAbort);
	}
}

function timeoutFor(state: DatabendState, timeoutMs: number | undefined): number {
	if (timeoutMs !== undefined) return timeoutMs;
	if (state.config !== null) return state.config.timeoutMs;
	return 4000;
}

async function queryWorker(state: DatabendState, sql: string, timeoutMs?: number, signal?: AbortSignal) {
	const sent: Sent = await sendQuery(state, sql, timeoutFor(state, timeoutMs), signal);
	if (!sent.ok) return { ok: false, reason: sent.reason } as const;
	return { ok: true as const, rows: sent.rows };
}

async function probeWorker(state: DatabendState, timeoutMs?: number) {
	const sent: Sent = await sendQuery(state, "SELECT version() AS version", timeoutFor(state, timeoutMs));
	if (!sent.ok) return { ok: false, reason: sent.reason } as const;
	const firstRow = sent.rows[0];
	const first: unknown = firstRow === undefined ? null : Object.values(firstRow)[0];
	let version: string | null = null;
	if (typeof first === "string") {
		version = first === "" ? null : first;
	} else if (first !== null) {
		if (first !== undefined) version = String(first);
	}
	state.lastVersion = version;
	return { ok: true as const, version, latencyMs: sent.latencyMs };
}

async function searchWorker(state: DatabendState, text: string, limit?: number, opts?: WarehouseSearchOptions) {
	if (state.config === null) return { ok: false, reason: "not-configured" } as const;
	if (text.trim() === "") return { ok: true as const, hits: [] as WarehouseHit[] };
	const sent: Sent = await sendQuery(state, buildSearchSql(text, limit, state.database, opts), state.config.timeoutMs, opts?.signal);
	if (!sent.ok) return { ok: false, reason: sent.reason } as const;
	const hits: WarehouseHit[] = sent.rows.map((row) => ({
		kind: textOf(row.kind),
		id: textOf(row.id),
		title: textOf(row.title),
		snippet: textOf(row.snippet),
		source: textOf(row.source),
		contentHash: textOf(row.content_hash),
		updatedAt: timestampOf(row.updated_at),
	}));
	return { ok: true as const, hits };
}

async function coverageWorker(state: DatabendState, signal?: AbortSignal) {
	if (state.config === null) return { ok: false, reason: "not-configured" } as const;
	const sent: Sent = await sendQuery(state, buildCoverageSql(state.database), state.config.timeoutMs, signal);
	if (!sent.ok) return { ok: false, reason: sent.reason } as const;
	const tables: WarehouseTableCoverage[] = sent.rows.map((row) => ({
		table: textOf(row.table_name),
		rows: countOf(row.rows),
		newestIngestedAt: timestampOf(row.newest_ingested_at),
	}));
	// Views fail soft one by one: a view that cannot be counted reads 0 rows and never
	// fails the tables' reading. Views carry no ingested_at, so newest stays null.
	const views: WarehouseTableCoverage[] = [];
	for (const view of WH_VIEWS) {
		if (signal?.aborted) return { ok: false, reason: "timeout" } as const;
		const viewSent: Sent = await sendQuery(state, buildViewCountSql(view, state.database), state.config.timeoutMs, signal);
		const viewRow = viewSent.ok ? viewSent.rows[0] : undefined;
		views.push({ table: view, rows: viewRow === undefined ? 0 : countOf(viewRow.rows), newestIngestedAt: null });
	}
	// The stale-docs and provenance-gap counts fail soft like the views: unreadable reads 0 and never fails coverage.
	if (signal?.aborted) return { ok: false, reason: "timeout" } as const;
	const staleSent: Sent = await sendQuery(state, buildDocsStaleSql(state.database), state.config.timeoutMs, signal);
	const staleRow = staleSent.ok ? staleSent.rows[0] : undefined;
	const docsStale = staleRow === undefined ? 0 : countOf(staleRow.rows);
	const provenanceSent: Sent = await sendQuery(state, buildDocsProvenanceGapSql(state.database), state.config.timeoutMs, signal);
	const provenanceRow = provenanceSent.ok ? provenanceSent.rows[0] : undefined;
	const docsProvenanceMissing = provenanceRow === undefined ? 0 : countOf(provenanceRow.rows);
	const totalRows = tables.reduce((sum, table) => sum + table.rows, 0);
	return { ok: true as const, coverage: { database: state.database, tables, views, docsStale, docsProvenanceMissing, totalRows } };
}

/**
 * The client. With no config every call answers `not-configured` and sends nothing. Never rejects.
 */
export function createDatabendClient(config: DatabendConfig | null, deps: DatabendDeps = {}): DatabendClient {
	const state: DatabendState = {
		config,
		fetchImpl: deps.fetch ?? fetch,
		now: deps.now ?? Date.now,
		database: databaseName(config?.database),
		lastVersion: null,
		lastLatencyMs: null,
	};
	return {
		configured: config !== null,
		query: (sql, timeoutMs, signal) => queryWorker(state, sql, timeoutMs, signal),
		probe: (timeoutMs) => probeWorker(state, timeoutMs),
		search: (text, limit, opts) => searchWorker(state, text, limit, opts),
		coverage: (signal) => coverageWorker(state, signal),
		snapshot: () => ({ version: state.lastVersion, database: state.database, latencyMs: state.lastLatencyMs }),
	};
}
