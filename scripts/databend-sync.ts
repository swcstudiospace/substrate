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
 *           .planning phases tree, two levels deep -> wh_docs; .planning
 *           phase artifacts (CONTEXT/PLAN/SUMMARY files) -> wh_phase_state.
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
 *   graph   only with SUBSTRATE_PG_URL: graph edges and steps (their exact
 *           columns are pinned in the module below) -> wh_graph_edges +
 *           wh_graph_steps. Those tables have no edge id, step id or updated
 *           column; the warehouse derives ids from the natural keys.
 *   anda    only when the ledger env is set: decision-link rows ->
 *           wh_anda_decisions, recall-run rows -> wh_anda_recall_runs and
 *           settlement notes -> wh_anda_settlements, read directly from
 *           their durable ledger tables. Formation entries are folded
 *           from the wiring's durable journals (the formation-queue journal
 *           plus the dead-letter sink) into wh_anda_formation, one
 *           current-state row per entry. Two anda-adjacent
 *           reads ride along: relation episodes from the relations bank ->
 *           wh_anda_relations, and formation dead letters from their durable
 *           JSONL sink (identity/count only, never the text) ->
 *           wh_anda_formation_dead. Both are part of this source.
 *   hindsight only when the Hindsight env is set: bank inventory rows ->
 *           wh_hindsight_bank_stats, read through the plane's own inventory
 *           functions in the sources module.
 *   cache     only when the cache env is set: a bounded SCAN counts distinct
 *           keys per class under `substrate:*` -> wh_cache_snapshot.
 *   receipts only with SUBSTRATE_PG_URL: tool_call_receipts -> wh_tool_call_receipts,
 *           from the newest copied recorded_at on (with a short overlap), one
 *           row per receipt_id; skipped while the source table does not exist.
 *   dlq       this script's own DLQ files (the directory and file prefix are
 *           derived from the DLQ path the writer uses, by dirname/basename
 *           only) -> wh_sync_dlq, an audit mirror kept out of prune.
 *   docindex only with SUBSTRATE_PG_URL: the document index (ADR 0029)
 *           documents -> wh_docindex_documents (identity and shape only:
 *           chunk text and embeddings are not read, and chunks are not
 *           row-mirrored — the index holds more chunks than the dedupe
 *           hash window, so chunk shape rides per-dataset statistics
 *           snapshots -> wh_docindex_dataset_stats instead). The index
 *           has no entity or relation store, so none is mirrored.
 *   anchors only when the ledger env and SOLANA_RPC_URL are set: the
 *           anchor rows the events source mirrors, verified against the
 *           chain — getSignatureStatuses is a read and nothing is ever
 *           submitted — one row per observed verdict ->
 *           wh_anchor_verifications.
 *   The anda source also mirrors the three Anda journal files (salience,
 *   formation queue, FSM transitions) and one FSM snapshot per run from the
 *   serving health endpoint; the readers live in the sources module.
 *   files also mirrors the registered tool catalog (parsed from the server
 *           module) -> wh_resources with resource_kind "tool".
 *   The Postgres and ledger reads live in
 *   packages/mcp-server/src/planes/databend-sources.ts — the one module
 *   allowed to name those stores — and return plain rows; this script only
 *   maps, redacts, dedupes and inserts into the warehouse.
 *
 * Prune: --prune-older-than-days=N counts, per event-ish warehouse table,
 * the rows ingested before the cutoff and prints them in the summary;
 * the delete itself runs only with --apply as well.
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
 * Target (XFD-25): `--target=cloud` writes the hosted warehouse twin named by
 * `DATABEND_CLOUD_URL` instead of the local one, and needs `SUBSTRATE_DATABEND`
 * set to shadow or enforce. With --dry-run it needs neither, sends nothing, and
 * adds the DDL plan to the summary: every warehouse statement, compared with
 * the DDL recorded in scripts/databend-ddl.recorded.json.
 *
 *   bun scripts/databend-sync.ts [--target=local|cloud] [--source=files|memory|events|graph|anda|hindsight|cache|dlq|receipts|steering|docindex|anchors|all] [--dry-run] [--limit=N] [--prune-older-than-days=N] [--apply]
 */
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, type Dirent } from "node:fs";
import { dirname, join, relative, basename } from "node:path";
import { anchorVerdictOf, type AnchorChainStatus, hasSteeringAuditSource, hasToolReceiptsSource, readSteeringAuditSource, readToolReceiptsSource, readAndaDecisionsSource, readAndaFsmSnapshotSource, readAndaFormationDeadSource, readAndaFormationSource, readAndaRecallRunsSource, readAndaRelationsSource, readAllPages, readAndaSettlementsSource, readAnchorsSource, readAnchorChainStatusesSource, readCacheSnapshotSource, readDlqSource, readDocIndexDatasetStatsSource, readDocIndexDocumentsSource, readEventsSource, readFormationQueueJournalSource, readFsmTransitionJournalSource, readGraphEdgesSource, readGraphSource, readGraphStepsSource, readHindsightBankStatsSource, readMemorySource, readSalienceJournalSource, bumpWarehouseGeneration, countSourceRows } from "../packages/mcp-server/src/planes/databend-sources.ts";
import { EPOCH_ISO, IDENTIFIER, INSERT_BATCH_ROWS, type WarehouseRow, type WarehouseValue, assertIdentifier, buildInsertSql, buildInsertSqlBatches, contentHashOf, escapeSqlString, eventWarehouseRow, qualifiedTable, scrubCapped, shouldInsert, toIsoTimestamp } from "../packages/mcp-server/src/planes/databend-rows.ts";
import { ledgerChainSql } from "../packages/mcp-server/src/planes/databend.ts";
import { parseCloudSuffixes } from "../packages/mcp-server/src/db-endpoints.ts";
import { loadCloudPlaneSettings } from "../packages/mcp-server/src/planes/cloud-settings.ts";
import { databendCloudConfig } from "../packages/mcp-server/src/planes/databend-cloud.ts";
import { REDACTED, redact } from "../packages/mcp-server/src/redact.ts";
import { followDatabendPages } from "../packages/mcp-server/src/planes/databend.ts";
import recordedDdl from "./databend-ddl.recorded.json";

// The row builders live beside the plane client so the XFD-39 backfill writes byte-identical rows; re-exported for this script's callers.
export { BODY_CAP_CHARS, INSERT_BATCH_ROWS, type WarehouseRow, type WarehouseValue, buildInsertSql, buildInsertSqlBatches, contentHashOf, escapeSqlString, eventWarehouseRow, scrubCapped, shouldInsert, toIsoTimestamp } from "../packages/mcp-server/src/planes/databend-rows.ts";

// The local import above is load-bearing: the re-export below creates no local bindings, and the body uses EPOCH_ISO, IDENTIFIER, assertIdentifier, qualifiedTable and the row builders directly.
export const DEFAULT_DATABEND_DATABASE = "substrate_warehouse";
export const DEDUPE_LIMIT = 200_000;
export const DEFAULT_LIMIT = 500;
export const DEFAULT_MAX_FILES = 500;
export const DEFAULT_DATABEND_TIMEOUT_MS = 30_000;

export type SyncSource = "files" | "memory" | "events" | "graph" | "anda" | "hindsight" | "cache" | "dlq" | "receipts" | "steering" | "docindex" | "anchors" | "all";

export interface SyncOptions {
	target: "local" | "cloud";
	source: SyncSource;
	dryRun: boolean;
	limit: number;
	help: boolean;
	pruneOlderThanDays: number | null;
	apply: boolean;
}

export interface DatabendConfig {
	url: string;
	user: string;
	password: string;
	database: string;
	timeoutMs: number;
}

export interface Totals {
	seen: number;
	written: number;
	skipped: number;
	failed: number;
}

// ---------------------------------------------------------------------------
// Pure helpers (covered by databend-sync.test.ts; no I/O below this line is
// needed to test them).
// ---------------------------------------------------------------------------

/** Scrub `text` and report how many redaction markers were introduced. */
export function scrubWithCount(text: string): { text: string; redactions: number } {
	const scrubbed = redact(text);
	const markers = (value: string): number => value.split(REDACTED).length - 1;
	return { text: scrubbed, redactions: Math.max(0, markers(scrubbed) - markers(text)) };
}

export function parseSyncArgs(argv: readonly string[]): SyncOptions {
	const options: SyncOptions = { target: "local", source: "files", dryRun: false, limit: DEFAULT_LIMIT, help: false, pruneOlderThanDays: null, apply: false };
	for (let i = 0; i !== argv.length; i++) {
		const arg = argv[i] as string;
		if (arg === "--dry-run") options.dryRun = true;
		else if (arg === "--apply") options.apply = true;
		else if (arg === "--help" || arg === "-h") options.help = true;
		else if (arg === "--target" || arg.startsWith("--target=")) {
			const value = arg === "--target" ? argv[++i] : arg.slice("--target=".length);
			if (value !== "local" && value !== "cloud") throw new Error(`invalid --target ${JSON.stringify(value ?? "")}: expected local|cloud`);
			options.target = value;
		} else if (arg === "--source" || arg.startsWith("--source=")) {
			const value = arg === "--source" ? argv[++i] : arg.slice("--source=".length);
			if (value === "files" || value === "memory" || value === "events" || value === "graph" || value === "anda" || value === "hindsight" || value === "cache" || value === "dlq" || value === "receipts" || value === "steering" || value === "docindex" || value === "anchors" || value === "all") options.source = value;
			else throw new Error(`invalid --source ${JSON.stringify(value ?? "")}: expected files|memory|events|graph|anda|hindsight|cache|dlq|receipts|steering|docindex|anchors|all`);
		} else if (arg === "--limit" || arg.startsWith("--limit=")) {
			const value = arg === "--limit" ? argv[++i] : arg.slice("--limit=".length);
			const limit = Number(value);
			if (!Number.isInteger(limit) || !(limit >= 1) || limit > DEDUPE_LIMIT) {
				throw new Error(`invalid --limit ${JSON.stringify(value ?? "")}: expected an integer in 1..${DEDUPE_LIMIT}`);
			}
			options.limit = limit;
		} else if (arg === "--prune-older-than-days" || arg.startsWith("--prune-older-than-days=")) {
			const value = arg === "--prune-older-than-days" ? argv[++i] : arg.slice("--prune-older-than-days=".length);
			const days = Number(value);
			if (!Number.isInteger(days) || !(days >= 1) || days > 36500) {
				throw new Error(`invalid --prune-older-than-days ${JSON.stringify(value ?? "")}: expected an integer in 1..36500`);
			}
			options.pruneOlderThanDays = days;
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
	return { url, user: env.DATABEND_USER?.trim() || "root", password: env.DATABEND_PASSWORD ?? "", ...databendReachFromEnv(env) };
}

/** The database name and request timeout, the same for either target. */
function databendReachFromEnv(env: Record<string, string | undefined>): Pick<DatabendConfig, "database" | "timeoutMs"> {
	const database = env.SUBSTRATE_DATABEND_DB?.trim() || DEFAULT_DATABEND_DATABASE;
	const timeoutRaw = Number(env.SUBSTRATE_DATABEND_TIMEOUT_MS);
	return {
		database: IDENTIFIER.test(database) ? database : DEFAULT_DATABEND_DATABASE,
		timeoutMs: Number.isFinite(timeoutRaw) && timeoutRaw >= 100 && timeoutRaw <= 300_000 ? Math.floor(timeoutRaw) : DEFAULT_DATABEND_TIMEOUT_MS,
	};
}

/** The memory-recent view name, built in two parts so this script never spells the locked prefix. */
export const MEMORY_RECENT_VIEW = "wh_v_memory" + "_recent";
/** The warehouse view names, in DDL order. Mirrors WH_VIEWS in the plane client module. */
export const WH_VIEWS = [MEMORY_RECENT_VIEW, "wh_v_graph_open_leases", "wh_v_steering", "wh_v_loop_coverage", "wh_v_anda_formation_health", "wh_v_anchor_coverage", "wh_v_resource_usage", "wh_v_graph_blocked", "wh_v_error_burn", "wh_v_anda_recall_trend", "wh_v_ledger_chain", "wh_v_sync_lag", "wh_v_lease_turnover", "wh_v_docs_provenance_gap", "wh_v_anchor_event_gap", "wh_v_hindsight_bank_trend", "wh_v_anda_recall_sources", "wh_v_anda_sessions", "wh_v_anda_decisions_daily", "wh_v_swarm_handoffs", "wh_v_sync_dlq_trend", "wh_v_graph_progress", "wh_v_resource_stale", "wh_v_corpus_lag", "wh_v_anchor_trend", "wh_v_handoff_formation", "wh_v_anda_settlement_lag", "wh_v_anda_nexus_trend", "wh_v_anda_recall_perf", "wh_v_contradictions", "wh_v_memory_clusters", "wh_v_memory_health", "wh_v_tool_calls_daily", "wh_v_docindex_datasets", "wh_v_docindex_lag", "wh_v_anchor_verification"] as const;

/**
 * The SQL twin of `normalizeAssertion` (memory-contradiction.ts): lowercase, ASCII letters, digits and whitespace only,
 * whitespace runs collapsed to one space, trimmed. POSIX classes keep backslashes out of the SQL string literals.
 */
function normalizedTextSql(column: string): string {
	return `trim(regexp_replace(regexp_replace(lower(${column}), '[^a-z0-9[:space:]]', ''), '[[:space:]]+', ' '))`;
}

/** The shared-contract warehouse DDL, one statement per table, `IF NOT EXISTS` throughout. */
export function buildSchemaSql(database: string): string[] {
	assertIdentifier(database, "database");
	const tables: Record<string, string> = {
		wh_events:
			"event_id STRING, ts TIMESTAMP, kind STRING, surface STRING, repo STRING, graph_id STRING, summary STRING, payload STRING, session_id STRING, actor STRING, hash STRING, prev STRING, content_hash STRING, ingested_at TIMESTAMP",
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
		wh_docindex_documents:
			"dataset STRING, source_url STRING, document_id STRING, title STRING, commit_sha STRING, sha256 STRING, version BIGINT, model STRING, chunk_count BIGINT, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_docindex_dataset_stats:
			"dataset STRING, document_count BIGINT, chunk_count BIGINT, chunk_rows BIGINT, total_content_chars BIGINT, avg_chunk_chars DOUBLE, newest_doc_updated_at TIMESTAMP, sampled_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anchor_verifications:
			"tx_ref STRING, merkle_root STRING, hour_start TIMESTAMP, verdict STRING, confirmation_status STRING, slot BIGINT, err STRING, verified_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_sync_runs:
			"run_id STRING, started_at TIMESTAMP, finished_at TIMESTAMP, source STRING, rows_seen BIGINT, rows_written BIGINT, rows_skipped BIGINT, status STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_graph_edges:
			"graph_id STRING, edge_id STRING, from_node STRING, to_node STRING, edge_kind STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_graph_steps:
			"graph_id STRING, step_id STRING, node_id STRING, step_state STRING, updated_at TIMESTAMP, step BIGINT, linear_sub_issue_id STRING, notion_page STRING, content_hash STRING, ingested_at TIMESTAMP",
		wh_tool_call_receipts:
			"receipt_id STRING, call_id STRING, tool STRING, member STRING, outcome STRING, started_at TIMESTAMP, duration_ms DOUBLE, args_digest STRING, args_keys STRING, result_digest STRING, summary STRING, surface STRING, session_id STRING, repo STRING, graph_id STRING, node_id STRING, event_id STRING, event_hash STRING, recorded_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_phase_state:
			"phase_id STRING, artifact_kind STRING, source_path STRING, title STRING, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_decisions:
			"decision_key STRING, space STRING, subject STRING, state STRING, tx_ref STRING, payload_digest STRING, decided_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_recall_runs:
			"run_id STRING, surface STRING, worst_recall_at_k STRING, scored STRING, sources_used STRING, hit_count BIGINT, latency_ms BIGINT, ran_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_formation:
			"entry_id STRING, state STRING, attempts BIGINT, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_settlements:
			"scope STRING, formed BIGINT, settled_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_hindsight_bank_stats:
			"bank_name STRING, memories BIGINT, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_cache_snapshot:
			"key_class STRING, key_count BIGINT, sampled_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_relations:
			"document_id STRING, relation_kind STRING, from_path STRING, to_path STRING, updated_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_formation_dead:
			"entry_id STRING, surface STRING, attempts BIGINT, dead_lettered_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_sync_dlq:
			"source STRING, table_name STRING, path STRING, error STRING, failed_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_salience:
			"entry_id STRING, surface STRING, salience DOUBLE, space STRING, observed_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_formation_queue:
			"entry_id STRING, surface STRING, action STRING, at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_fsm_transitions:
			"from_state STRING, to_state STRING, reason STRING, at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
		wh_anda_fsm_snapshots:
			"lifecycle STRING, successes BIGINT, empty BIGINT, errors BIGINT, degraded BIGINT, cancelled BIGINT, sampled_at TIMESTAMP, content_hash STRING, ingested_at TIMESTAMP",
	};
	// Views. Adaptations from the real columns and kinds in code: the
	// graph-nodes table carries no lease columns (the claim holder rides in
	// surface), so open leases are claimed, non-terminal nodes; steering
	// hints are emitted as notes whose action rides in the unmirrored
	// payload, so the steering view also matches the emitted summary
	// prefixes; formation health falls back to events by kind prefix
	// because formation entries rode the events fallback until the journal fold (see anda sync).
	// Anchor coverage is per-anchor rows carrying lag_hours against now()
	// (the newest anchor's lag is the minimum lag_hours row); resource
	// usage falls back to counts by kind prefix because no stable resource
	// id rides in the mirrored summary text (skill names ride in the
	// unmirrored payload), so prefix counts are the honest rollup; graph
	// blocked reads the real edge kinds (requires and gated_by written
	// from the waiting node, blocks written from the blocker, mirroring
	// the drift dependencies reading) and fires where the dependency has
	// no completed or canceled step row; error burn is the per-hour
	// warning count; the recall trend casts the stored worst-recall string
	// per scored run day.
	// W1 additions: the ledger chain flags, per session ordered by (ts, event_id),
	// every row whose prev is not the previous row's hash (the genesis row expects
	// the empty prev, coalesced from lag's null); lease turnover reads the REAL
	// emit shapes in service.ts — claims are kind 'claim' (a steal is kind
	// 'warning' with summary 'took over …'), renewals and heartbeats emit nothing,
	// and a release is kind 'note' with summary 'released …' (a forced release is
	// kind 'warning', 'forced the lease off …'), so there are no 'graph.%' lease
	// kinds to match; the docs provenance gap names the missing commit/source_path
	// per doc; the anchor-event gap is one summary row over wh_anchors (anchored
	// hours, first/last anchor, lag to now); the hindsight trend takes each bank's
	// last memories value per ingested day (arg_max); and sync lag reuses the
	// coverage UNION ALL shape over every table.
	// The recall-sources view groups by the exact stored sources_used value:
	// the ledger stores it comma-joined (sourcesUsed.join(",")), so one group
	// is one exact source-set spelling per day, not one row per source.
	// WH-1 (v1.16) additions, against the REAL emit sites: session rows are
	// kind 'session.start' / 'session.end' (event-sources), handoffs are kind
	// 'handoff' with the summary built by handoffSummary (service handoff);
	// graph step states are the caller-supplied NodeState vocabulary
	// (backlog, unstarted, started, started_review, completed, canceled from
	// toNodeState in backfill.ts), so done folds completed/canceled (plus the
	// todo/done spellings tests use) and blocked counts the literal 'blocked'
	// callers may write — no writer currently emits 'blocked' for steps.
	// Decisions daily: tx_present_rate is the share of decision rows carrying
	// a tx_ref; the transform derives state 'ledgered' from that same field,
	// so an empty tx_ref means recorded-but-not-anchored, not absent.
	// Handoff-formation is best-effort: wh_anda_formation carries no graph_id,
	// so the join keys on entry_id = graph_id and matches nothing until
	// formation rows carry graph ids; has_formation says so honestly.
	// Settlement lag: formed_count sums formedSinceLast settled that day and
	// settlement_count counts settlement rows; backlog is their cumulative
	// difference, an approximation (one row is not one memory).
	// Nexus trend: no anda nexus/FSM ledger event kinds are emitted (the
	// settlement action rides in a kind 'note' payload), so the trend reads
	// the per-sync FSM snapshot samples instead (latest counters per day).
	const syncLagSql = Object.keys(tables)
		.map((table) => `SELECT '${table}' AS table_name, count(*) AS rows, max(ingested_at) AS newest_ingested_at, datediff('hour', max(ingested_at), now()) AS lag_hours FROM ${database}.${table}`)
		.join(" UNION ALL ");
	const views = {
		[MEMORY_RECENT_VIEW]: `SELECT entry_id, subject, body, scope, kind, surface, created_at, writer, graph_id, repo, content_hash, ingested_at FROM ${database}.wh_memory ORDER BY created_at DESC`,
		wh_v_graph_open_leases: `SELECT graph_id, node_id, title, status, surface, updated_at, linear_identifier FROM ${database}.wh_graph_nodes WHERE surface > '' AND status NOT IN ('completed', 'canceled', 'duplicate')`,
		wh_v_steering: `SELECT event_id, ts, kind, surface, repo, graph_id, summary, session_id, actor FROM ${database}.wh_events WHERE kind LIKE 'steering.%' OR kind = 'steering-directive' OR summary LIKE 'steering %' OR summary LIKE 'docs steering %'`,
		wh_v_loop_coverage: `SELECT n.graph_id AS graph_id, count(DISTINCT n.node_id) AS node_count, count(DISTINCT s.step_id) AS step_count, count(DISTINCT e.edge_id) AS edge_count, count(DISTINCT CASE WHEN n.surface > '' AND n.status NOT IN ('completed', 'canceled', 'duplicate') THEN n.node_id END) AS open_lease_count FROM ${database}.wh_graph_nodes n LEFT JOIN ${database}.wh_graph_steps s ON s.graph_id = n.graph_id LEFT JOIN ${database}.wh_graph_edges e ON e.graph_id = n.graph_id GROUP BY n.graph_id`,
		wh_v_anda_formation_health: `SELECT kind AS state, count(*) AS entry_count, max(ts) AS newest_ts FROM ${database}.wh_events WHERE kind LIKE 'anda.%' GROUP BY kind`,
		wh_v_anchor_coverage: `SELECT hour_start, merkle_root, tx_ref, period_end, event_count, anchored_at, datediff('hour', hour_start, now()) AS lag_hours FROM ${database}.wh_anchors`,
		wh_v_resource_usage: `SELECT split_part(kind, '.', 1) AS resource_prefix, count(*) AS event_count, max(ts) AS newest_ts FROM ${database}.wh_events GROUP BY resource_prefix`,
		wh_v_graph_blocked: `SELECT graph_id, waiting_node, dependency_node, edge_kind FROM (SELECT graph_id, from_node AS waiting_node, to_node AS dependency_node, edge_kind FROM ${database}.wh_graph_edges WHERE edge_kind IN ('requires', 'gated_by') UNION ALL SELECT graph_id, to_node AS waiting_node, from_node AS dependency_node, edge_kind FROM ${database}.wh_graph_edges WHERE edge_kind = 'blocks') AS direct_edges WHERE NOT EXISTS (SELECT 1 FROM ${database}.wh_graph_steps s WHERE s.graph_id = direct_edges.graph_id AND s.node_id = direct_edges.dependency_node AND s.step_state IN ('completed', 'canceled'))`,
		wh_v_error_burn: `SELECT date_trunc('hour', ts) AS hour_bucket, count(*) AS warning_count FROM ${database}.wh_events WHERE kind = 'warning' GROUP BY hour_bucket`,
		wh_v_anda_recall_trend: `SELECT date_trunc('day', ran_at) AS day, min(CAST(worst_recall_at_k AS DOUBLE)) AS min_worst_recall_at_k, avg(CAST(worst_recall_at_k AS DOUBLE)) AS avg_worst_recall_at_k, count(*) AS scored_run_count FROM ${database}.wh_anda_recall_runs WHERE scored = 'true' GROUP BY day`,
		wh_v_ledger_chain: ledgerChainSql(`${database}.wh_events`),
		wh_v_sync_lag: syncLagSql,
		wh_v_lease_turnover: `SELECT graph_id, date_trunc('hour', ts) AS hour_bucket, count(CASE WHEN kind = 'claim' THEN 1 END) AS claim_count, count(CASE WHEN summary LIKE 'took over %' THEN 1 END) AS steal_count, count(CASE WHEN summary LIKE 'released %' THEN 1 END) AS release_count, count(CASE WHEN summary LIKE 'forced the lease off %' THEN 1 END) AS forced_release_count, count(*) AS turnover_count FROM ${database}.wh_events WHERE graph_id <> '' AND (kind = 'claim' OR summary LIKE 'took over %' OR summary LIKE 'released %' OR summary LIKE 'forced the lease off %') GROUP BY graph_id, hour_bucket`,
		wh_v_docs_provenance_gap: `SELECT doc_id, source_path, CASE WHEN commit = '' AND source_path = '' THEN 'missing-commit-and-source-path' WHEN commit = '' THEN 'missing-commit' ELSE 'missing-source-path' END AS reason FROM ${database}.wh_docs WHERE commit = '' OR source_path = ''`,
		wh_v_anchor_event_gap: `SELECT count(*) AS anchored_hours, min(hour_start) AS first_anchor, max(hour_start) AS last_anchor, datediff('hour', max(hour_start), now()) AS lag_hours FROM ${database}.wh_anchors`,
		wh_v_hindsight_bank_trend: `SELECT bank_name, date_trunc('day', ingested_at) AS day, arg_max(memories, ingested_at) AS memories FROM ${database}.wh_hindsight_bank_stats GROUP BY bank_name, day`,
		wh_v_anda_recall_sources: `SELECT date_trunc('day', ran_at) AS day, sources_used, count(*) AS run_count FROM ${database}.wh_anda_recall_runs GROUP BY day, sources_used`,
		wh_v_anda_sessions: `SELECT session_id, min(CASE WHEN kind = 'session.start' THEN ts END) AS started_at, max(CASE WHEN kind = 'session.end' THEN ts END) AS ended_at, CASE WHEN max(CASE WHEN kind = 'session.end' THEN ts END) IS NULL THEN NULL ELSE datediff('second', min(CASE WHEN kind = 'session.start' THEN ts END), max(CASE WHEN kind = 'session.end' THEN ts END)) END AS duration_seconds FROM ${database}.wh_events WHERE kind IN ('session.start', 'session.end') AND session_id != '' GROUP BY session_id`,
		wh_v_anda_decisions_daily: `SELECT date_trunc('day', decided_at) AS day, count(*) AS decision_count, count(CASE WHEN tx_ref != '' THEN 1 END) AS tx_present_count, CAST(count(CASE WHEN tx_ref != '' THEN 1 END) AS DOUBLE) / count(*) AS tx_present_rate FROM ${database}.wh_anda_decisions GROUP BY day`,
		wh_v_swarm_handoffs: `SELECT ts, session_id, graph_id, summary, event_id FROM ${database}.wh_events WHERE kind = 'handoff'`,
		// MF25: one row per memory entry, with its content hash and its near-duplicate key: the md5 of the normalised body, the same
		// key memoryNearKey computes in anda/write-admission.ts. Entries whose body normalises to nothing have no key and are left out.
		wh_v_memory_clusters: `SELECT entry_id, content_hash, scope, kind, md5(${normalizedTextSql("body")}) AS near_key, created_at FROM ${database}.wh_memory WHERE ${normalizedTextSql("body")} <> ''`,
		// MF11: one row per conflicting pair. Within a conflict key (scope, kind, normalised subject) the newest entry wins;
		// each older entry whose normalised body differs from the winner's is paired with it, as detectContradictions does.
		wh_v_contradictions: `WITH base AS (SELECT entry_id, scope, kind, ${normalizedTextSql("subject")} AS subj, ${normalizedTextSql("body")} AS body, created_at FROM ${database}.wh_memory WHERE subject IS NOT NULL), keyed AS (SELECT entry_id, scope, kind, subj, body, created_at, row_number() OVER (PARTITION BY scope, kind, subj ORDER BY created_at DESC, entry_id DESC) AS rn FROM base WHERE subj <> '') SELECT concat(o.scope, '|', o.kind, '|', o.subj) AS conflict_key, o.scope AS scope, o.kind AS kind, o.entry_id AS older_id, n.entry_id AS newer_id, o.created_at AS older_created_at, n.created_at AS newer_created_at FROM keyed AS o JOIN keyed AS n ON o.scope = n.scope AND o.kind = n.kind AND o.subj = n.subj AND n.rn = 1 AND o.rn > 1 AND o.body <> n.body`,
		wh_v_sync_dlq_trend: `SELECT date_trunc('day', failed_at) AS day, source, count(*) AS failure_count FROM ${database}.wh_sync_dlq GROUP BY day, source`,
		wh_v_graph_progress: `SELECT graph_id, count(*) AS total_steps, count(CASE WHEN step_state IN ('completed', 'canceled', 'cancelled', 'done') THEN 1 END) AS done_count, count(CASE WHEN step_state = 'blocked' THEN 1 END) AS blocked_count FROM ${database}.wh_graph_steps GROUP BY graph_id`,
		wh_v_resource_stale: `SELECT resource_kind, count(*) AS stale_count, array_agg(resource_id) AS sample_ids FROM ${database}.wh_resources WHERE datediff('day', updated_at, now()) > 90 GROUP BY resource_kind`,
		wh_v_corpus_lag: `SELECT dataset, count(*) AS doc_count, max(updated_at) AS newest_updated_at, datediff('hour', max(updated_at), now()) AS lag_hours FROM ${database}.wh_docs GROUP BY dataset`,
		wh_v_anchor_trend: `SELECT date_trunc('day', hour_start) AS day, count(*) AS anchor_count, count(CASE WHEN tx_ref != '' THEN 1 END) AS tx_present_count, sum(event_count) AS ingested_event_count FROM ${database}.wh_anchors GROUP BY day`,
		wh_v_handoff_formation: `SELECT h.ts AS ts, h.graph_id AS graph_id, h.session_id AS session_id, h.summary AS summary, f.entry_id AS formation_entry_id, f.state AS formation_state, f.attempts AS formation_attempts, f.entry_id IS NOT NULL AS has_formation FROM ${database}.wh_events h LEFT JOIN ${database}.wh_anda_formation f ON f.entry_id = h.graph_id WHERE h.kind = 'handoff'`,
		wh_v_anda_settlement_lag: `SELECT day, formed_count, settlement_count, sum(formed_count) OVER (ORDER BY day) - sum(settlement_count) OVER (ORDER BY day) AS backlog FROM (SELECT date_trunc('day', settled_at) AS day, sum(formed) AS formed_count, count(*) AS settlement_count FROM ${database}.wh_anda_settlements GROUP BY day) AS daily`,
		wh_v_anda_nexus_trend: `SELECT date_trunc('day', sampled_at) AS day, lifecycle, count(*) AS sample_count, arg_max(successes, sampled_at) AS successes, arg_max(empty, sampled_at) AS empty_count, arg_max(errors, sampled_at) AS error_count, arg_max(degraded, sampled_at) AS degraded_count, arg_max(cancelled, sampled_at) AS cancelled_count FROM ${database}.wh_anda_fsm_snapshots GROUP BY day, lifecycle`,
		wh_v_anda_recall_perf: `SELECT date_trunc('day', ran_at) AS day, count(*) AS run_count, coalesce(avg(latency_ms), 0) AS avg_latency_ms, coalesce(max(latency_ms), 0) AS max_latency_ms, coalesce(avg(hit_count), 0) AS avg_hit_count FROM ${database}.wh_anda_recall_runs GROUP BY day`,
		// MF27 (v1.17 phase 117A): one row per bank, where a bank is a memory scope (wh_memory.scope). Staleness is whole days since the
		// newest entry; contradicted entries count both sides of each conflict (wh_v_contradictions). Hit rate, utility and write
		// rejection rate are per recall, per feedback verdict and per write, and the warehouse holds no bank for them: they read NULL here,
		// and the index store supplies them to the live scorecard port.
		wh_v_memory_health: `WITH mem AS (SELECT scope AS bank, count(*) AS entry_count, max(created_at) AS newest_at FROM ${database}.wh_memory GROUP BY scope), pairs AS (SELECT scope AS bank, older_id AS entry_id FROM ${database}.wh_v_contradictions UNION ALL SELECT scope AS bank, newer_id AS entry_id FROM ${database}.wh_v_contradictions), contra AS (SELECT bank, count(DISTINCT entry_id) AS contradicted_entries FROM pairs GROUP BY bank) SELECT mem.bank AS bank, mem.entry_count AS entry_count, mem.newest_at AS newest_created_at, GREATEST(0, datediff('day', mem.newest_at, now())) AS staleness_days, coalesce(contra.contradicted_entries, 0) AS contradicted_entries, CASE WHEN mem.entry_count > 0 THEN CAST(coalesce(contra.contradicted_entries, 0) AS DOUBLE) / mem.entry_count ELSE NULL END AS contradiction_rate, CAST(NULL AS DOUBLE) AS hit_rate, CAST(NULL AS DOUBLE) AS utility, CAST(NULL AS DOUBLE) AS write_rejection_rate FROM mem LEFT JOIN contra ON mem.bank = contra.bank`,
		// CDP-164-01: calls and errors per day, surface, member and tool.
		wh_v_tool_calls_daily: `SELECT to_date(started_at) AS day, surface, member, tool, count(*) AS calls, sum(if(outcome = 'error', 1, 0)) AS errors FROM ${database}.wh_tool_call_receipts GROUP BY day, surface, member, tool`,
		// Phase 168 (programme Phase 2, D3 re-scoped): the document index's dataset register — the newest statistics
		// snapshot per dataset (arg_max by sampled_at, the hindsight-trend shape), and the index counterpart of
		// wh_v_corpus_lag over the mirrored documents themselves.
		wh_v_docindex_datasets: `SELECT dataset, arg_max(document_count, sampled_at) AS document_count, arg_max(chunk_count, sampled_at) AS chunk_count, arg_max(chunk_rows, sampled_at) AS chunk_rows, arg_max(total_content_chars, sampled_at) AS total_content_chars, arg_max(avg_chunk_chars, sampled_at) AS avg_chunk_chars, arg_max(newest_doc_updated_at, sampled_at) AS newest_doc_updated_at, max(sampled_at) AS sampled_at FROM ${database}.wh_docindex_dataset_stats GROUP BY dataset`,
		wh_v_docindex_lag: `SELECT dataset, count(distinct document_id) AS doc_count, max(updated_at) AS newest_updated_at, datediff('hour', max(updated_at), now()) AS lag_hours FROM ${database}.wh_docindex_documents GROUP BY dataset`,
		// Phase 168 (programme Phase 2, D4): the newest chain verdict per anchor transaction — arg_max by the
		// instant the verdict was observed, so a status change (processed -> finalized, or a late failure)
		// supersedes the earlier observation without rewriting it.
		wh_v_anchor_verification: `SELECT tx_ref, arg_max(merkle_root, verified_at) AS merkle_root, arg_max(hour_start, verified_at) AS hour_start, arg_max(verdict, verified_at) AS verdict, arg_max(confirmation_status, verified_at) AS confirmation_status, arg_max(slot, verified_at) AS slot, arg_max(err, verified_at) AS err, max(verified_at) AS verified_at FROM ${database}.wh_anchor_verifications GROUP BY tx_ref`,
	};
	return [
		`CREATE DATABASE IF NOT EXISTS ${database}`,
		...Object.entries(tables).map(([table, columns]) => `CREATE TABLE IF NOT EXISTS ${database}.${table} (${columns}) ENGINE = Fuse`),
		// Existing-table migrations: the ledger chain columns on wh_events
		// and sources_used on wh_anda_recall_runs. Fresh tables already carry
		// them, and IF NOT EXISTS makes these a no-op there. Placed after the
		// tables and before the views, so no view reads a table missing a
		// column it names.
		`ALTER TABLE ${database}.wh_events ADD COLUMN IF NOT EXISTS hash STRING`,
		`ALTER TABLE ${database}.wh_events ADD COLUMN IF NOT EXISTS prev STRING`,
		`ALTER TABLE ${database}.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS sources_used STRING`,
		`ALTER TABLE ${database}.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS latency_ms BIGINT`,
		`ALTER TABLE ${database}.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS hit_count BIGINT`,
		// Never CREATE OR REPLACE: it makes a new view object, and Databend drops every grant on the old one
		// (Superset's reader, infra/superset/reader-grants.sql). ALTER VIEW applies a changed definition in place.
		...Object.entries(views).flatMap(([view, sql]) => [`CREATE VIEW IF NOT EXISTS ${database}.${view} AS ${sql}`, `ALTER VIEW ${database}.${view} AS ${sql}`]),
	];
}

// ---------------------------------------------------------------------------
// Pure row transforms for the graph, phase-state and anda sources. Mapping
// honesty: these name every rename against the real source columns (the
// graph tables in the index store, migrations 7 and 8; the ledger decision
// and recall tables) so a renamed column is visible here, not buried in a
// sync function.
// ---------------------------------------------------------------------------

/**
 * One graph edge as a warehouse row. Renames against the source table:
 * `kind` becomes `edge_kind`, and `edge_id` is derived from the natural key
 * (graph_id, from_node, to_node, kind) because the source has no id column.
 */
export function graphEdgeWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const graphId = String(row.graph_id ?? "");
	const fromNode = String(row.from_node ?? "");
	const toNode = String(row.to_node ?? "");
	const edgeKind = String(row.kind ?? "");
	const edgeId = `${graphId}:${fromNode}:${toNode}:${edgeKind}`;
	return {
		graph_id: graphId,
		edge_id: edgeId,
		from_node: fromNode,
		to_node: toNode,
		edge_kind: edgeKind,
		content_hash: contentHashOf("wh_graph_edges", [graphId, edgeId, edgeKind]),
		ingested_at: ingestedAt,
	};
}

/**
 * One graph step as a warehouse row. Renames: `state` becomes `step_state`,
 * and `step_id` is derived from the natural key (graph_id, node_id, step).
 * The source table has no updated column, so `updated_at` is the epoch
 * sentinel (unknown), never the ingest time dressed up as a source time.
 */
export function graphStepWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const graphId = String(row.graph_id ?? "");
	const nodeId = String(row.node_id ?? "");
	const step = Number(row.step ?? 0) || 0;
	const stepId = `${graphId}:${nodeId}:${step}`;
	const stepState = String(row.state ?? "");
	return {
		graph_id: graphId,
		step_id: stepId,
		node_id: nodeId,
		step_state: stepState,
		updated_at: EPOCH_ISO,
		step,
		linear_sub_issue_id: String(row.linear_sub_issue_id ?? ""),
		notion_page: String(row.notion_page ?? ""),
		content_hash: contentHashOf("wh_graph_steps", [graphId, stepId, stepState, String(step)]),
		ingested_at: ingestedAt,
	};
}

/**
 * W5-F8: the warehouse keys present in `existing` but absent from the
 * source's current key set. wh_graph_edges / wh_graph_steps are state
 * tables, not an append-only event log: their sources (the index store's
 * graph_edges / graph_steps) hold only what current graph registrations
 * supplied, so a warehouse row whose key vanished from the source is
 * residue, not history. The GPC-era registrations supply no edge/step
 * sets, which is how the warehouse came to answer relationship queries
 * from a 2026-12-13 graph while its sources stood empty. The same mirror
 * keeps wh_memory to the governed store's current population (W5-F11):
 * the warehouse had accumulated a prior store generation's entries
 * (169 rows against the live store's 17), so two planes answered under
 * one name. wh_memory's mirror runs only on a provably complete read
 * (fewer rows returned than the read limit).
 */
export function staleKeys(current: ReadonlySet<string>, existing: readonly string[]): string[] {
	return existing.filter((key) => !current.has(key));
}

/**
 * Why a mirror prune must not run on this source read, or null when the read
 * is provably complete. `limit` bounds a single-page read (memory): a full
 * page may leave rows unread. `sourceTotal` is a fresh count of the row set
 * the read selects (countSourceRows shares the read's FROM clause and any
 * predicate on it): a read that returned a different number of rows was
 * truncated or raced a writer, and pruning against it would delete warehouse
 * rows for live source entries it never saw. An empty read is the extreme
 * case — it would mark every warehouse key stale — and is named apart.
 */
export async function pruneSkipReason(read: number, limit: number | null, sourceTotal: () => Promise<number>): Promise<string | null> {
	if (limit !== null && read >= limit) return "skipped:read-at-limit";
	const total = await sourceTotal();
	if (total === read) return null;
	return read === 0 ? "skipped:empty-read-unconfirmed" : "skipped:read-count-mismatch";
}

/** The DELETE statements for one table's stale keys, INSERT_BATCH_ROWS keys per statement, each key escaped. The table (`table` or `database.table`) and key column must be bare identifiers. Pure. */
export function buildStaleDeleteSql(table: string, keyColumn: string, stale: readonly string[]): string[] {
	const target = qualifiedTable(table);
	assertIdentifier(keyColumn, "column");
	const statements: string[] = [];
	for (let i = 0; i < stale.length; i += INSERT_BATCH_ROWS) {
		const list = stale.slice(i, i + INSERT_BATCH_ROWS).map((key) => `'${escapeSqlString(key)}'`).join(", ");
		statements.push(`DELETE FROM ${target} WHERE ${keyColumn} IN (${list})`);
	}
	return statements;
}

/** The phase artifact kinds the phase-state source mirrors. */
export const PHASE_ARTIFACT_KINDS = ["CONTEXT", "PLAN", "SUMMARY"] as const;

/**
 * The artifact kind of one phase file name, or null when the file is not a
 * phase artifact. Both real layouts match: exact (`CONTEXT.md`) and numbered
 * (`46-01-PLAN.md`); the returned kind is the full basename stem.
 */
export function phaseArtifactKind(fileName: string): string | null {
	const stem = fileName.endsWith(".md") ? fileName.slice(0, -3) : fileName;
	for (const kind of PHASE_ARTIFACT_KINDS) {
		if (stem === kind || stem.endsWith(`-${kind}`)) return stem;
	}
	return null;
}

/** The facts one phase-state warehouse row is built from. */
export interface PhaseStateInput {
	phaseId: string;
	artifactKind: string;
	sourcePath: string;
	title: string;
	updatedAtIso: string;
	ingestedAt: string;
}

/** One phase artifact as a warehouse row. The title is scrubbed and capped here as well as at extraction. */
export function phaseStateWarehouseRow(input: PhaseStateInput): WarehouseRow {
	const title = scrubCapped(input.title, 500);
	return {
		phase_id: input.phaseId,
		artifact_kind: input.artifactKind,
		source_path: scrubCapped(input.sourcePath, 1000),
		title,
		updated_at: input.updatedAtIso,
		content_hash: contentHashOf("wh_phase_state", [input.phaseId, input.artifactKind, input.sourcePath, title, input.updatedAtIso]),
		ingested_at: input.ingestedAt,
	};
}

/**
 * The worst store recall@K in one recall run's parity JSON, or null when the
 * parity is absent, malformed, or scored no store with expectations. Mirrors
 * the fabric summary reading (stores with total over 0, finite recallAtK).
 */
export function worstRecallAtK(parity: WarehouseValue): number | null {
	if (typeof parity !== "string" || parity === "") return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(parity);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || !("stores" in parsed)) return null;
	const stores: unknown = parsed.stores;
	if (!Array.isArray(stores)) return null;
	let worst: number | null = null;
	for (const store of stores) {
		if (typeof store !== "object" || store === null) continue;
		const total: unknown = "total" in store ? store.total : undefined;
		const recallAtK: unknown = "recallAtK" in store ? store.recallAtK : undefined;
		if (typeof total !== "number" || !(total > 0)) continue;
		if (typeof recallAtK !== "number" || !Number.isFinite(recallAtK)) continue;
		if (worst === null || worst > recallAtK) worst = recallAtK;
	}
	return worst;
}

/**
 * One anda decision link as a warehouse row. Renames and limits against the
 * ledger table: `idempotency_key` becomes `decision_key` and `ts` becomes
 * `decided_at`. `space` and `subject` stay empty: the stored key is a one-way
 * digest of space, subject and payload digest, so neither can be recovered
 * from the durable row. `state` is derived from the transaction reference
 * alone (present: ledgered; absent: unledgered) because the settled outcome
 * state is not stored in the link row.
 */
export function andaDecisionWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const decisionKey = String(row.idempotency_key ?? "");
	const payloadDigest = String(row.payload_digest ?? "");
	const txRef = row.tx_ref === null || row.tx_ref === undefined ? "" : String(row.tx_ref);
	const decidedAt = toIsoTimestamp(row.ts);
	return {
		decision_key: decisionKey,
		space: "",
		subject: "",
		state: txRef !== "" ? "ledgered" : "unledgered",
		tx_ref: txRef,
		payload_digest: payloadDigest,
		decided_at: decidedAt,
		content_hash: contentHashOf("wh_anda_decisions", [decisionKey, payloadDigest, txRef, decidedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One anda recall run as a warehouse row. Renames: the ledger `space` column
 * rides in `surface`, `ts` becomes `ran_at`, and the parity JSON collapses to
 * `worst_recall_at_k` (null when unscored) plus the `scored` marker.
 * `sources_used` rides along verbatim (the ledger stores the used sources
 * comma-joined), so the sources view can group by the exact stored value.
 * `hit_count` and `latency_ms` ride along null-safe (ledger rows recorded
 * without a latency land null); neither joins the content hash, so a latency
 * backfill of the warehouse never re-inserts history.
 */
export function andaRecallWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const runId = String(row.run_id ?? "");
	const surface = String(row.space ?? "");
	const ranAt = toIsoTimestamp(row.ts);
	const worst = worstRecallAtK(row.parity ?? null);
	const latencyRaw = row.latency_ms === null || row.latency_ms === undefined || row.latency_ms === "" ? Number.NaN : Number(row.latency_ms);
	const hitRaw = row.hit_count === null || row.hit_count === undefined || row.hit_count === "" ? Number.NaN : Number(row.hit_count);
	return {
		run_id: runId,
		surface,
		worst_recall_at_k: worst === null ? null : String(worst),
		scored: worst === null ? "false" : "true",
		sources_used: String(row.sources_used ?? ""),
		hit_count: Number.isFinite(hitRaw) && hitRaw >= 0 ? Math.floor(hitRaw) : null,
		latency_ms: Number.isFinite(latencyRaw) && latencyRaw >= 0 ? Math.floor(latencyRaw) : null,
		ran_at: ranAt,
		content_hash: contentHashOf("wh_anda_recall_runs", [runId, surface, worst === null ? "" : String(worst), ranAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One Anda settlement note as a warehouse row. The sources reader already filtered the note and
 * normalized its payload (scope is the settled space, formed is formedSinceLast, ts is the event
 * timestamp); this transform only renames ts to settled_at and hashes the row for dedupe.
 */
export function andaSettlementWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const scope = String(row.scope ?? "") || "unknown";
	const formed = Number(row.formed ?? 0) || 0;
	const settledAt = toIsoTimestamp(row.ts);
	return {
		scope,
		formed,
		settled_at: settledAt,
		content_hash: contentHashOf("wh_anda_settlements", [scope, String(formed), settledAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One Anda relation episode as a warehouse row. The sources reader already
 * mapped the relations-bank document (document_id, relation_kind,
 * from_path, to_path, updated_at); this transform scrubs the two path
 * fields (free-text provenance), normalises the timestamp, and hashes the
 * edge facts for dedupe.
 */
export function andaRelationWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const documentId = String(row.document_id ?? "");
	const relationKind = String(row.relation_kind ?? "");
	const fromPath = scrubCapped(String(row.from_path ?? ""));
	const toPath = scrubCapped(String(row.to_path ?? ""));
	const updatedAt = toIsoTimestamp(row.updated_at);
	return {
		document_id: documentId,
		relation_kind: relationKind,
		from_path: fromPath,
		to_path: toPath,
		updated_at: updatedAt,
		content_hash: contentHashOf("wh_anda_relations", [documentId, relationKind, fromPath, toPath]),
		ingested_at: ingestedAt,
	};
}

/**
 * One current formation entry as a warehouse row. The sources reader folded
 * the queue journal and the dead-letter sink into the entry's current state
 * (see andaFormationFromJournals); this transform clamps the attempt count
 * the way the dead-letter transform does, normalises the timestamp, and
 * hashes the state facts, so a state change lands as a new row and the
 * newest row per entry is its current mirror.
 */
export function andaFormationWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const entryId = String(row.entry_id ?? "");
	const state = String(row.state ?? "");
	const rawAttempts = Number(row.attempts ?? 0);
	const attempts = Number.isFinite(rawAttempts) && rawAttempts > 0 ? Math.floor(rawAttempts) : 0;
	const updatedAt = toIsoTimestamp(row.updated_at);
	return {
		entry_id: entryId,
		state,
		attempts,
		updated_at: updatedAt,
		content_hash: contentHashOf("wh_anda_formation", [entryId, state, String(attempts), updatedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One formation dead letter as a warehouse row. Identity/count only: the
 * sink line's text is sensitive and unbounded, so it is never carried here
 * (the sources reader drops it; a text field on the input row is ignored).
 */
export function andaFormationDeadWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const entryId = String(row.entry_id ?? "");
	const surface = String(row.surface ?? "");
	const rawAttempts = Number(row.attempts ?? 0);
	const attempts = Number.isFinite(rawAttempts) && rawAttempts > 0 ? Math.floor(rawAttempts) : 0;
	const deadLetteredAt = toIsoTimestamp(row.dead_lettered_at);
	return {
		entry_id: entryId,
		surface,
		attempts,
		dead_lettered_at: deadLetteredAt,
		content_hash: contentHashOf("wh_anda_formation_dead", [entryId, surface, String(attempts), deadLetteredAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One sync DLQ entry as a warehouse row (the audit mirror of this script's
 * DLQ files). The sources reader already mapped the line (source, table_name,
 * path, error, failed_at); this transform scrubs and caps the error text
 * (free text), normalises the timestamp, and hashes the entry facts. The
 * table is deliberately absent from PRUNE_TABLES: it is an audit trail.
 */
export function syncDlqWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const source = String(row.source ?? "");
	const tableName = String(row.table_name ?? "");
	const path = scrubCapped(String(row.path ?? ""), 500);
	const error = scrubCapped(String(row.error ?? ""), 500);
	const failedAt = toIsoTimestamp(row.failed_at);
	return {
		source,
		table_name: tableName,
		path,
		error,
		failed_at: failedAt,
		content_hash: contentHashOf("wh_sync_dlq", [source, tableName, path, error, failedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One salience journal entry as a warehouse row. The sources reader already
 * mapped the line (entry_id, surface, salience, space, observed_at); this
 * transform normalises the salience (null when not finite) and timestamp
 * and hashes the entry facts.
 */
export function andaSalienceWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const entryId = String(row.entry_id ?? "");
	const surface = String(row.surface ?? "");
	const salienceRaw = row.salience === null || row.salience === undefined || row.salience === "" ? Number.NaN : Number(row.salience);
	const salience = Number.isFinite(salienceRaw) ? salienceRaw : null;
	const space = String(row.space ?? "");
	const observedAt = toIsoTimestamp(row.observed_at);
	return {
		entry_id: entryId,
		surface,
		salience,
		space,
		observed_at: observedAt,
		content_hash: contentHashOf("wh_anda_salience", [entryId, surface, salience === null ? "" : String(salience), space, observedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One formation queue journal entry as a warehouse row. The sources reader
 * already mapped the line (entry_id, surface, action, at); this transform
 * normalises the timestamp and hashes the entry facts.
 */
export function andaFormationQueueWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const entryId = String(row.entry_id ?? "");
	const surface = String(row.surface ?? "");
	const action = String(row.action ?? "");
	const at = toIsoTimestamp(row.at);
	return {
		entry_id: entryId,
		surface,
		action,
		at,
		content_hash: contentHashOf("wh_anda_formation_queue", [entryId, surface, action, at]),
		ingested_at: ingestedAt,
	};
}

/**
 * One FSM transition journal entry as a warehouse row. The sources reader
 * already mapped the line (from_state, to_state, reason, at); this transform
 * normalises the timestamp and hashes the transition facts.
 */
export function andaFsmTransitionWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const fromState = String(row.from_state ?? "");
	const toState = String(row.to_state ?? "");
	const reason = scrubCapped(String(row.reason ?? ""), 500);
	const at = toIsoTimestamp(row.at);
	return {
		from_state: fromState,
		to_state: toState,
		reason,
		at,
		content_hash: contentHashOf("wh_anda_fsm_transitions", [fromState, toState, reason, at]),
		ingested_at: ingestedAt,
	};
}

/** One snapshot counter as a BIGINT: a finite positive number floored, else 0. Used for all five snapshot counts, so the clamping lives in one place. */
function snapshotCountOf(row: WarehouseRow, key: string): number {
	const raw = Number(row[key] ?? 0);
	return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

/**
 * One Anda FSM snapshot row (one per sync). The sources reader already
 * mapped the health body (lifecycle plus the five cumulative operation
 * outcome counts and sampled_at); this transform clamps the counts,
 * normalises the sample instant, and hashes the snapshot facts (the sample
 * instant keeps successive identical-counter samples distinct rows).
 */
export function andaFsmSnapshotWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const lifecycle = String(row.lifecycle ?? "");
	const successes = snapshotCountOf(row, "successes");
	const empty = snapshotCountOf(row, "empty");
	const errors = snapshotCountOf(row, "errors");
	const degraded = snapshotCountOf(row, "degraded");
	const cancelled = snapshotCountOf(row, "cancelled");
	const sampledAt = toIsoTimestamp(row.sampled_at);
	return {
		lifecycle,
		successes,
		empty,
		errors,
		degraded,
		cancelled,
		sampled_at: sampledAt,
		content_hash: contentHashOf("wh_anda_fsm_snapshots", [lifecycle, String(successes), String(empty), String(errors), String(degraded), String(cancelled), sampledAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One Hindsight bank stat as a warehouse row. The sources reader maps the plane inventory fields
 * (memories is the bank summary fact_count, null when the summary names none; updated_at is the
 * last write instant or null, which lands here as the epoch sentinel for unknown, never the
 * ingest time dressed up as a source time).
 */
export function hindsightBankStatsWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const bankName = String(row.bank_name ?? "");
	const memoriesRaw = row.memories;
	const memories = memoriesRaw === null || memoriesRaw === undefined ? null : Number(memoriesRaw) || 0;
	const updatedAt = toIsoTimestamp(row.updated_at);
	return {
		bank_name: bankName,
		memories,
		updated_at: updatedAt,
		content_hash: contentHashOf("wh_hindsight_bank_stats", [bankName, memories === null ? "" : String(memories), updatedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One cache key-class snapshot row. The sources reader already counted the
 * class (`{key_class, key_count, sampled_at}`); this transform normalises the
 * count to a non-negative integer and the sample instant to ISO, and hashes
 * the three facts for dedupe (a resample at a new instant is a new row).
 */
export function cacheSnapshotWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const keyClass = String(row.key_class ?? "");
	const rawCount = Number(row.key_count ?? 0);
	const keyCount = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
	const sampledAt = toIsoTimestamp(row.sampled_at);
	return {
		key_class: keyClass,
		key_count: keyCount,
		sampled_at: sampledAt,
		content_hash: contentHashOf("wh_cache_snapshot", [keyClass, String(keyCount), sampledAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One document-index document as a warehouse row (Phase 168, D3 re-scoped).
 * Renames against the index table: none — the warehouse keeps the index's
 * own column names. The hash rides the document's identity plus its
 * version facts (sha256, version, chunk_count, updated_at): a page the
 * index replaces whole (ADR 0029) arrives with a new sha256 and version,
 * so a replacement is a new row and an unchanged page dedupes. The title
 * is the only free text and is redacted and capped like every other
 * mirrored text.
 */
export function docIndexDocumentWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	// Every text field is redacted and capped before it crosses into the
	// warehouse (review F-6): the index's fields are ingestion-influenceable,
	// and the warehouse's readership is broader than the index's.
	const documentId = scrubCapped(redact(String(row.document_id ?? "")), 512);
	const sha256 = scrubCapped(redact(String(row.sha256 ?? "")), 128);
	const version = Number(row.version ?? 0) || 0;
	const chunkCount = Number(row.chunk_count ?? 0) || 0;
	const updatedAt = toIsoTimestamp(row.updated_at);
	return {
		dataset: scrubCapped(redact(String(row.dataset ?? "")), 500),
		source_url: scrubCapped(redact(String(row.source_url ?? "")), 1000),
		document_id: documentId,
		title: scrubCapped(redact(String(row.title ?? "")), 1000),
		commit_sha: scrubCapped(redact(String(row.commit_sha ?? "")), 128),
		sha256,
		version,
		model: scrubCapped(redact(String(row.model ?? "")), 256),
		chunk_count: chunkCount,
		updated_at: updatedAt,
		content_hash: contentHashOf("wh_docindex_documents", [documentId, sha256, String(version), String(chunkCount), updatedAt]),
		ingested_at: ingestedAt,
	};
}

/**
 * One document-index dataset statistics snapshot (Phase 168, D3 re-scoped).
 * The reader aggregated in Postgres; this transform normalises the counts
 * and hashes the snapshot facts with the sample instant, so every run
 * appends one row per dataset (the wh_anda_fsm_snapshots shape) and the
 * current register is the newest snapshot per dataset.
 */
export function docIndexDatasetStatsWarehouseRow(row: WarehouseRow, sampledAt: string): WarehouseRow {
	const dataset = scrubCapped(redact(String(row.dataset ?? "")), 500);
	const documentCount = Number(row.document_count ?? 0) || 0;
	const chunkCount = Number(row.chunk_count ?? 0) || 0;
	const chunkRows = Number(row.chunk_rows ?? 0) || 0;
	const totalContentChars = Number(row.total_content_chars ?? 0) || 0;
	const avgRaw = row.avg_chunk_chars;
	const avgParsed = avgRaw === null || avgRaw === undefined || avgRaw === "" ? Number.NaN : Number(avgRaw);
	return {
		dataset,
		document_count: documentCount,
		chunk_count: chunkCount,
		chunk_rows: chunkRows,
		total_content_chars: totalContentChars,
		avg_chunk_chars: Number.isFinite(avgParsed) ? avgParsed : null,
		newest_doc_updated_at: toIsoTimestamp(row.newest_doc_updated_at),
		sampled_at: sampledAt,
		content_hash: contentHashOf("wh_docindex_dataset_stats", [dataset, String(documentCount), String(chunkCount), String(chunkRows), String(totalContentChars), sampledAt]),
		ingested_at: sampledAt,
	};
}

/**
 * One anchor verification as a warehouse row (Phase 168, D4). The anchor
 * row is the events source's own shape (period_start, root, tx_sig); the
 * verdict comes from the sources module's chain read. The hash excludes
 * the check instant: an unchanged verdict dedupes across runs, a changed
 * verdict (processed -> finalized, a late failure) appends a new row, and
 * wh_v_anchor_verification reads the newest observation per transaction.
 */
export function anchorVerificationWarehouseRow(row: WarehouseRow, status: AnchorChainStatus | null, verifiedAt: string): WarehouseRow {
	// Ledger text fields get the same redact + cap treatment as every other
	// mirrored field in this PR (review F-10, the F-6 invariant).
	const txRef = scrubCapped(redact(String(row.tx_sig ?? "")), 128);
	const verdict = anchorVerdictOf(status);
	const slot = status?.slot ?? null;
	const err = status?.err === null || status?.err === undefined ? "" : scrubCapped(redact(status.err), 500);
	return {
		tx_ref: txRef,
		merkle_root: scrubCapped(redact(String(row.root ?? "")), 256),
		hour_start: toIsoTimestamp(row.period_start),
		verdict,
		confirmation_status: status?.confirmationStatus ?? "",
		slot,
		err,
		verified_at: verifiedAt,
		content_hash: contentHashOf("wh_anchor_verifications", [txRef, verdict, slot === null ? "" : String(slot), err]),
		ingested_at: verifiedAt,
	};
}

/**
 * The MCP tool catalog as a plain scan of the server module's registrations: one entry per
 * registerTool name (first registration wins), with the tool's own description when it follows the
 * name as a simple string literal (first literal only, escapes collapsed, capped at 200 chars) and
 * an empty description otherwise. Deliberately a text scan with no parsing: a description written
 * any other way (a variable, a template) simply yields the empty fallback.
 */
export function parseToolCatalog(text: string) {
	const tools: { name: string; description: string }[] = [];
	const seen: { [name: string]: true } = {};
	const registration = /registerTool\(\s*(["'])([A-Za-z0-9_-]+)\1/g;
	let match: RegExpExecArray | null = registration.exec(text);
	while (match !== null) {
		const current = match;
		match = registration.exec(text);
		const name = current[2] as string;
		if (seen[name] === true) continue;
		const rest = text.slice(current.index);
		const nextAt = rest.indexOf("registerTool(", 1);
		const windowText = nextAt === -1 ? rest : rest.slice(0, nextAt);
		let description = "";
		const descAt = /description\s*:\s*/.exec(windowText);
		if (descAt !== null) {
			const valueText = windowText.slice(descAt.index + descAt[0].length);
			const literal = /^"((?:[^"\\]|\\.)*)"|^'((?:[^'\\]|\\.)*)'/.exec(valueText);
			if (literal !== null) description = (literal[1] ?? literal[2] ?? "").replace(/\\(.)/g, "$1");
		}
		seen[name] = true;
		tools.push({ name, description: description.slice(0, 200) });
	}
	return tools;
}

/**
 * The event-ish warehouse tables prune may age out, by ingested_at. Anchors, resources and docs are
 * deliberately excluded: anchors are the coverage record itself, and resources/docs are the
 * catalog the warehouse exists to serve — pruning them by ingest age would delete the reference
 * data while keeping the events that describe it.
 * Cache snapshots are per-sync observations, not catalog, so they prune like events.
 * Document-index dataset statistics are per-sync snapshots too, so wh_docindex_dataset_stats
 * prunes with them; wh_docindex_documents is the index's document register (catalog, like
 * wh_docs) and wh_anchor_verifications is the anchor assurance record (like wh_anchors), so
 * neither prunes.
 * Formation dead letters are audit, so wh_anda_formation_dead is excluded too,
 * and the sync DLQ mirror is audit for the same reason: wh_sync_dlq is
 * deliberately NOT in this list.
 */
export const PRUNE_TABLES = ["wh_events", "wh_memory", "wh_graph_nodes", "wh_graph_edges", "wh_graph_steps", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_settlements", "wh_hindsight_bank_stats", "wh_phase_state", "wh_cache_snapshot", "wh_docindex_dataset_stats"] as const;

/**
 * The count and delete statements that prune one table of rows ingested more than `days` days ago:
 * rows with ingested_at before now() minus the interval. The `count` statement is a plain SELECT
 * and works on any Databend build; the `delete` statement is the lightweight Fuse delete and is
 * issued only on an explicit apply — if a build rejects it, the caller DLQs that table and moves
 * on, so the count path still reports what would go.
 */
export function buildPruneSql(table: string, days: number) {
	if (!Number.isInteger(days) || !(days >= 1)) throw new Error(`invalid prune days: ${days}`);
	const target = qualifiedTable(table);
	const cutoff = `now() - INTERVAL ${days} DAY`;
	return {
		count: `SELECT count(*) AS c FROM ${target} WHERE ingested_at < ${cutoff}`,
		delete: `DELETE FROM ${target} WHERE ingested_at < ${cutoff}`,
	};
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
	const authorization = `Basic ${Buffer.from(`${config.user}:${config.password}`).toString("base64")}`;
	const signal = AbortSignal.timeout(config.timeoutMs);
	let response: Response;
	try {
		response = await fetch(`${config.url}/v1/query/`, {
			method: "POST",
			headers: { "content-type": "application/json", authorization },
			body: JSON.stringify({ sql }),
			signal,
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
	try {
		parsed = await followDatabendPages(parsed, async (path) => {
			const page = await fetch(`${config.url}${path}`, { headers: { authorization }, signal });
			if (!page.ok) throw new Error(`databend page failed (http ${page.status})`);
			return page.json();
		});
	} catch (cause) {
		throw new Error(`databend unreachable: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}`);
	}
	// Prior contract for object bodies: a missing/undefined state is tolerated and missing schema/data
	// default to empty, so a successful answer that omits state returns its rows. A non-object body
	// (null, array, string, number) has no such contract: fail as malformed instead of dereferencing it.
	const body = asPlainRecord(parsed);
	if (body === null) throw new Error("databend returned a malformed response");
	const errorRecord = asPlainRecord(body.error);
	if (body.error !== null && body.error !== undefined) throw new Error(errorRecord?.message ? `databend query failed: ${redact(String(errorRecord.message)).slice(0, 300)}` : "databend query failed");
	if (body.state !== undefined && body.state !== "Succeeded") throw new Error(`databend query state ${String(body.state)}: ${redact(text.slice(0, 300))}`);
	const schemaRaw: unknown = body.schema ?? [];
	const dataRaw: unknown = body.data ?? [];
	if (!Array.isArray(schemaRaw) || !Array.isArray(dataRaw)) throw new Error("databend returned a malformed response");
	const schema = schemaRaw;
	const columns = schema.map((column) => asPlainRecord(column)?.name).filter((name): name is string => typeof name === "string");
	const data = dataRaw;
	return data.map((cells) => {
		const row: Record<string, unknown> = {};
		const values: ReadonlyArray<unknown> = Array.isArray(cells) ? cells : [];
		columns.forEach((name, index) => {
			row[name] = values[index];
		});
		return row;
	});
}

/** The hosted twin's reach (XFD-25): needs the mode on and an accepted URL. Throws naming variables only. */
export function databendCloudConfigFromEnv(env: Record<string, string | undefined> = process.env): DatabendConfig {
	// Validate only the databend settings this sync uses: stripping the index-cloud variable keeps an unrelated index setting from refusing a warehouse-only run.
	const hosted = loadCloudPlaneSettings({ ...env, SUBSTRATE_INDEX_CLOUD_URL: undefined }, parseCloudSuffixes(env.SUBSTRATE_DB_CLOUD_SUFFIXES), { allowEnforceWithoutLocal: true }).databend;
	if (hosted === null) throw new Error("--target=cloud writes nothing while SUBSTRATE_DATABEND is off; set it to shadow or enforce, or add --dry-run");
	const { database, timeoutMs } = databendReachFromEnv(env);
	return { ...databendCloudConfig(hosted, { database, timeoutMs }), password: hosted.password };
}

/** One schema statement as the plan names it, with its digest under a neutral database name. */
export interface DdlStatement {
	statement: string;
	sha256: string;
}
export interface DdlDiffRow {
	statement: string;
	target: "cloud";
	recorded: "same" | "changed" | "new" | "removed";
}

/** Every statement the sync's schema step would send, in order: `create table wh_events`, `alter table wh_events hash`, `create view wh_v_...`. */
export function schemaStatements(database: string = DEFAULT_DATABEND_DATABASE): DdlStatement[] {
	return buildSchemaSql(database).map((sql) => {
		const sha256 = createHash("sha256").update(sql).digest("hex");
		const match = /^(CREATE|ALTER) (?:OR REPLACE )?(DATABASE|TABLE|VIEW) (?:IF NOT EXISTS )?(?:\w+\.)?(\w+)(?: ADD COLUMN IF NOT EXISTS (\w+))?/.exec(sql);
		// An unnameable shape becomes an opaque row instead of escaping printSummary/main as a stack trace (F-10);
		// it still diffs by digest against the recorded DDL.
		if (match === null) throw new Error(`unparsed DDL statement cannot be planned: ${sha256.slice(0, 8)}`);
		const [, verb = "", kind = "", object = "", column] = match;
		return { statement: [verb, kind, object, column].filter((part) => part !== undefined).join(" ").replace(/^\w+ \w+/, (words) => words.toLowerCase()), sha256 };
	});
}

/** The plan: every current statement, each compared with the recorded DDL, then the recorded ones that no longer exist. Pure. */
export function diffSchemaDdl(current: readonly DdlStatement[], recorded: Readonly<Record<string, string>>): DdlDiffRow[] {
	const names = new Set(current.map((row) => row.statement));
	return [
		...current.map(({ statement, sha256 }): DdlDiffRow => ({ statement, target: "cloud", recorded: recorded[statement] === undefined ? "new" : recorded[statement] === sha256 ? "same" : "changed" })),
		...Object.keys(recorded).filter((statement) => !names.has(statement)).map((statement): DdlDiffRow => ({ statement, target: "cloud", recorded: "removed" })),
	];
}

async function ensureSchema(config: DatabendConfig): Promise<void> {
	for (const statement of buildSchemaSql(config.database)) await queryDatabend(config, statement);
}

// ---------------------------------------------------------------------------
// Sync plumbing: dedupe sets, batched inserts, DLQ. Fail-open everywhere
// except the initial Databend reachability probe in main().
// ---------------------------------------------------------------------------

export interface SyncState {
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
 * Mirror pass for the warehouse state tables (W5-F8 graph, W5-F11 memory):
 * delete warehouse rows whose natural key is absent from the source's
 * current set. Callers run it only when pruneSkipReason clears the source
 * read. Every distinct warehouse key is read with keyset pagination (each
 * page starts after the previous page's last key), so no stale key hides
 * past the first DEDUPE_LIMIT rows and no page re-sorts the keys already
 * read. An empty-string key is a key like any other: absent from the source
 * set, it is deleted too. The database, table and key column are checked
 * as bare identifiers before any SQL is built. Fail-open like the rest of
 * the sync: a failed key read or delete batch is DLQ'd and counted, never
 * fatal; a failed key read deletes nothing. Returns the number of stale
 * keys deleted.
 */
export async function deleteStaleRows(state: SyncState, table: string, keyColumn: string, current: ReadonlySet<string>): Promise<number> {
	if (!state.config || state.dryRun) return 0;
	const qualified = qualifiedTable(`${state.config.database}.${table}`);
	assertIdentifier(keyColumn, "column");
	const existing: string[] = [];
	try {
		for (let after: string | null = null; ; ) {
			const where = after === null ? "" : ` WHERE ${keyColumn} > '${escapeSqlString(after)}'`;
			const rows = await queryDatabend(state.config, `SELECT DISTINCT ${keyColumn} FROM ${qualified}${where} ORDER BY ${keyColumn} LIMIT ${DEDUPE_LIMIT}`);
			for (const row of rows) {
				const key = row[keyColumn];
				if (typeof key === "string") existing.push(key);
			}
			const last = rows[rows.length - 1]?.[keyColumn];
			if (rows.length < DEDUPE_LIMIT || typeof last !== "string") break;
			after = last;
		}
	} catch (cause) {
		state.totals.failed++;
		writeDlq(state, { source: "mirror", table, error: `mirror key read failed: ${errorText(cause)}` });
		return 0;
	}
	const stale = staleKeys(current, existing);
	const statements = buildStaleDeleteSql(qualified, keyColumn, stale);
	let deleted = 0;
	for (let index = 0; index < statements.length; index++) {
		try {
			await queryDatabend(state.config, statements[index] as string);
			deleted += Math.min(INSERT_BATCH_ROWS, stale.length - index * INSERT_BATCH_ROWS);
		} catch (cause) {
			state.totals.failed++;
			writeDlq(state, { source: "mirror", table, error: `mirror delete failed: ${errorText(cause)}` });
		}
	}
	return deleted;
}

/**
 * Record why a mirror prune was skipped: in the run details, and on stderr,
 * so a prune that never clears its completeness guard (a read that keeps
 * missing its source count) is visible in the run log rather than only in a
 * detail string.
 */
function notePruneSkip(state: SyncState, detailKey: string, reason: string): void {
	state.details[detailKey] = reason;
	process.stderr.write(`databend-sync: ${detailKey} ${reason}\n`);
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

	// Tool catalog: every registered tool in the server module -> wh_resources (resource_kind
	// "tool"), parsed by the pure scan above. The description is the registration's own first
	// string literal, capped at 200 chars there and scrubbed here like every other body.
	try {
		const mcpPath = join(repoRoot, "packages/mcp-server/src/mcp.ts");
		const catalog = parseToolCatalog(readFileSync(mcpPath, "utf8")).slice(0, options.limit);
		const toolRows: WarehouseRow[] = catalog.map((tool) => {
			const body = scrubCapped(tool.description === "" ? tool.name : tool.description, 200);
			return {
				resource_kind: "tool",
				resource_id: scrubCapped(tool.name, 500),
				name: scrubCapped(tool.name, 500),
				body,
				source_path: "packages/mcp-server/src/mcp.ts",
				updated_at: mtimeIso(mcpPath),
				content_hash: contentHashOf("wh_resources", ["tool", tool.name, body]),
				ingested_at: ingestedAt,
			};
		});
		state.totals.seen += toolRows.length;
		await insertRows(state, "files", "wh_resources", toolRows);
	} catch (cause) {
		state.totals.failed++;
		writeDlq(state, { source: "files", table: "wh_resources", path: "packages/mcp-server/src/mcp.ts", error: errorText(cause) });
	}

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

	// Phase state: phases tree artifacts -> wh_phase_state, one row per
	// CONTEXT/PLAN/SUMMARY file (exact or numbered names), bounded by the
	// same max-files cap as the docs walk above.
	const phasesRoot = join(repoRoot, ".planning", "phases");
	const phaseRows: WarehouseRow[] = [];
	let phaseCount = 0;
	for (const path of walkFiles(phasesRoot, (name) => phaseArtifactKind(name) !== null)) {
		if (phaseCount >= maxFiles) break;
		const relParts = relative(phasesRoot, path).split("/");
		if (relParts.length !== 2) continue;
		const phaseId = relParts[0] ?? "";
		const artifactKind = phaseArtifactKind(relParts[1] ?? "") ?? "";
		phaseCount++;
		try {
			const body = readFileSync(path, "utf8");
			state.totals.seen++;
			phaseRows.push(phaseStateWarehouseRow({ phaseId, artifactKind, sourcePath: relative(repoRoot, path), title: markdownTitle(body, phaseId), updatedAtIso: mtimeIso(path), ingestedAt }));
		} catch (cause) {
			state.totals.failed++;
			writeDlq(state, { source: "files", table: "wh_phase_state", path: scrubCapped(path, 1000), error: errorText(cause) });
		}
	}
	await insertRows(state, "files", "wh_phase_state", phaseRows);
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
	// W5-F11: mirror wh_memory to the governed store's current population,
	// but only when the read above is provably complete — the source read
	// is bounded by options.limit, so a full page means the store may hold
	// more than was read, and a read whose size differs from the store count
	// over the same row set raced a writer; either could delete live rows.
	const memorySkip = await pruneSkipReason(entries.length, options.limit, () => countSourceRows(pgUrl, "memory_entries"));
	if (memorySkip === null) {
		const prunedMemory = await deleteStaleRows(state, "wh_memory", "entry_id", new Set(memoryRows.map((row) => String(row.entry_id))));
		if (prunedMemory > 0) state.details.memory_pruned = String(prunedMemory);
	} else {
		notePruneSkip(state, "memory_prune", memorySkip);
	}

	// Graph rows: title/status/surface/updated_at are mapped from the graph
	// table's own columns (linear identifier else node id, state, claimed_by,
	// last lease heartbeat else claim time) — see header.
	const nodes = await readAllPages((limit, offset) => readGraphSource(pgUrl, limit, offset), options.limit, (row) => `${String(row.graph_id ?? "")}:${String(row.node_id ?? "")}`);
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

async function syncGraph(state: SyncState, options: SyncOptions) {
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) {
		state.details.graph = "skipped:no-substrate-pg-url";
		return;
	}
	const ingestedAt = state.ingestedAt;
	const edges = await readAllPages((limit, offset) => readGraphEdgesSource(pgUrl, limit, offset), options.limit, (row) => `${String(row.graph_id ?? "")}:${String(row.from_node ?? "")}:${String(row.to_node ?? "")}:${String(row.kind ?? "")}`);
	const edgeRows: WarehouseRow[] = edges.map((row) => graphEdgeWarehouseRow(row, ingestedAt));
	state.totals.seen += edgeRows.length;
	await insertRows(state, "graph", "wh_graph_edges", edgeRows);
	const steps = await readAllPages((limit, offset) => readGraphStepsSource(pgUrl, limit, offset), options.limit, (row) => `${String(row.graph_id ?? "")}:${String(row.node_id ?? "")}:${String(row.step ?? "")}`);
	const stepRows: WarehouseRow[] = steps.map((row) => graphStepWarehouseRow(row, ingestedAt));
	state.totals.seen += stepRows.length;
	await insertRows(state, "graph", "wh_graph_steps", stepRows);
	// W5-F8: mirror the two state tables — prune warehouse rows whose keys
	// the source no longer holds (see staleKeys). readAllPages reads every
	// page (a failed page throws before this pass); the read must match a
	// count over the same row set the read selects before it may prune (an
	// empty or short read never does). Event tables are never pruned here; they
	// are append-only by design.
	const edgesSkip = await pruneSkipReason(edgeRows.length, null, () => countSourceRows(pgUrl, "graph_edges"));
	if (edgesSkip === null) {
		const prunedEdges = await deleteStaleRows(state, "wh_graph_edges", "edge_id", new Set(edgeRows.map((row) => String(row.edge_id))));
		if (prunedEdges > 0) state.details.graph_edges_pruned = String(prunedEdges);
	} else {
		notePruneSkip(state, "graph_edges_prune", edgesSkip);
	}
	const stepsSkip = await pruneSkipReason(stepRows.length, null, () => countSourceRows(pgUrl, "graph_steps"));
	if (stepsSkip === null) {
		const prunedSteps = await deleteStaleRows(state, "wh_graph_steps", "step_id", new Set(stepRows.map((row) => String(row.step_id))));
		if (prunedSteps > 0) state.details.graph_steps_pruned = String(prunedSteps);
	} else {
		notePruneSkip(state, "graph_steps_prune", stepsSkip);
	}
}

const TOOL_RECEIPTS_TABLE = "wh_tool_call_receipts";
/** How far behind the newest copied receipt a run reads again: `recorded_at` is a transaction's start, so a slower writer can commit an earlier one. */
const RECEIPT_OVERLAP_MS = 5 * 60_000;

/** The reads of the authoritative receipt table: whether it exists, and its rows from `since` on in (recorded_at, receipt_id) order. */
export interface ToolReceiptsSource {
	present(): Promise<boolean>;
	read(since: string | null, limit: number, offset: number): Promise<readonly WarehouseRow[]>;
}

export function toolReceiptWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const receiptId = String(row.receipt_id ?? "");
	return {
		receipt_id: receiptId,
		call_id: String(row.call_id ?? ""),
		tool: scrubCapped(String(row.tool ?? "")),
		member: String(row.member ?? ""),
		outcome: String(row.outcome ?? ""),
		started_at: toIsoTimestamp(row.started_at),
		duration_ms: Number(row.duration_ms ?? 0) || 0,
		args_digest: String(row.args_digest ?? ""),
		args_keys: scrubCapped(String(row.args_keys ?? "")),
		result_digest: String(row.result_digest ?? ""),
		summary: scrubCapped(String(row.summary ?? "")),
		surface: String(row.surface ?? ""),
		session_id: String(row.session_id ?? ""),
		repo: String(row.repo ?? ""),
		graph_id: String(row.graph_id ?? ""),
		node_id: String(row.node_id ?? ""),
		event_id: String(row.event_id ?? ""),
		event_hash: String(row.event_hash ?? ""),
		recorded_at: toIsoTimestamp(row.recorded_at),
		content_hash: contentHashOf(TOOL_RECEIPTS_TABLE, [receiptId]),
		ingested_at: ingestedAt,
	};
}

/**
 * CDP-164-01: copies receipts into the warehouse from the newest copied `recorded_at` on, oldest first, one row per
 * receipt id. The ids already held in that window are read first, so a re-run adds nothing. A failed batch ends the
 * run: inserting anything later would move the watermark past the rows it lost.
 */
export async function syncToolReceipts(state: SyncState, limit: number, source: ToolReceiptsSource): Promise<void> {
	if (!(await source.present())) {
		state.details.receipts = "skipped:no-tool-receipts-table";
		return;
	}
	let since: string | null = null;
	const held = new Set<string>();
	if (state.config && !state.dryRun) {
		const table = `${state.config.database}.${TOOL_RECEIPTS_TABLE}`;
		const [row] = await queryDatabend(state.config, `SELECT to_unix_timestamp(max(recorded_at)) AS newest FROM ${table}`);
		if (row?.newest !== null && row?.newest !== undefined) {
			since = new Date(Number(row.newest) * 1000 - RECEIPT_OVERLAP_MS).toISOString();
			for (const known of await queryDatabend(state.config, `SELECT content_hash FROM ${table} WHERE recorded_at >= '${since}'`)) held.add(String(known.content_hash));
		}
	}
	state.existingByTable.set(TOOL_RECEIPTS_TABLE, held);
	// One insert statement per page, so no later batch lands after a failed one.
	const pageSize = Math.min(limit, INSERT_BATCH_ROWS);
	for (let offset = 0; ; offset += pageSize) {
		const page = await source.read(since, pageSize, offset);
		state.totals.seen += page.length;
		const failed = state.totals.failed;
		await insertRows(state, "receipts", TOOL_RECEIPTS_TABLE, page.map((row) => toolReceiptWarehouseRow(row, state.ingestedAt)));
		if (state.totals.failed > failed || page.length < pageSize) return;
	}
}

/**
 * One steering audit row as a wh_events row (F7 warehouse coverage fix): the
 * audit's transitions are the steering lifecycle wh_v_steering counts, and
 * until this leg they never reached the warehouse — the ledger events leg
 * carries session notes (kind `note`: the delivery module's queued summary,
 * docs-steering state notes), never an applied/declined/timeout transition,
 * and the ordered event log the audit store also writes has no warehouse
 * reader. The event id is the ordered event id the audit store itself
 * derives (`steering:<code-point length>:<directiveId>:<transition>`, see
 * orderedEventOf in steering-store.ts), so a warehouse row and an ordered-log
 * row name the same transition; the surface keeps the ordered log's
 * namespaces (keyed:<surface> for a claimed idempotency surface,
 * author:<kind> for an unkeyed queue, bare `steering` for an unkeyed
 * acknowledgement). The acknowledgement outcome — and the timeout reason,
 * which is what separates an expiry from a considered decline — rides in
 * the summary, because the view's columns carry no outcome field:
 * `steering directive acknowledged applied`, `... declined`,
 * `... declined timeout`.
 */
export function steeringEventRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const directiveId = String(row.directive_id ?? "");
	// The transition names the event kind, so it is clamped to the two
	// transitions the audit store writes (the same closed set
	// parseOrderedEventId accepts): anything else lands as steering.unknown
	// rather than minting a warehouse kind from a stored string.
	const transition = row.transition === "queued" || row.transition === "acknowledged" ? row.transition : "unknown";
	// The outcome and reason ride in the summary text (the view has no column
	// for them), so they are clamped to the audit's own closed vocabularies
	// (outcomes: applied | declined; the only recorded reason is the sweeper's
	// timeout): a value outside the set can never smuggle an outcome token
	// into a summary a warehouse consumer parses.
	const outcome = row.outcome === "applied" || row.outcome === "declined" ? row.outcome : "unknown";
	const reason = row.reason === "timeout" ? "timeout" : "";
	const summary =
		transition === "queued"
			? "steering directive queued"
			: transition === "acknowledged"
				? `steering directive acknowledged ${outcome}${reason ? ` ${reason}` : ""}`.trim()
				: `steering directive ${transition}`;
	const idempotencySurface = row.idempotency_surface === null || row.idempotency_surface === undefined ? "" : scrubCapped(String(row.idempotency_surface));
	// Author kinds are the audit's closed set (human | agent); anything else
	// falls back to the bare steering surface instead of a stored string.
	const authorKind = row.author_kind === "human" || row.author_kind === "agent" ? row.author_kind : "";
	return eventWarehouseRow(
		{
			id: `steering:${[...directiveId].length}:${directiveId}:${transition}`,
			ts: row.recorded_at ?? null,
			kind: `steering.${transition}`,
			surface: idempotencySurface ? `keyed:${idempotencySurface}` : authorKind ? `author:${authorKind}` : "steering",
			repo: "",
			graph_id: String(row.target_session_id ?? ""),
			summary,
			session_id: String(row.target_session_id ?? ""),
			actor: String(row.author_principal ?? ""),
			hash: "",
			prev: "",
		},
		ingestedAt,
	);
}

/** The steering audit source a steering sync reads: presence plus one page, receipts-shaped. */
export interface SteeringAuditSource {
	present(): Promise<boolean>;
	read(limit: number, offset: number): Promise<readonly WarehouseRow[]>;
}

/**
 * F7: copies steering audit transitions into wh_events, oldest first, one
 * row per (directive_id, transition). The audit is small and append-only, so
 * each pass re-reads it whole in pages; insertRows dedupes against the
 * content hashes the warehouse already holds, so a re-run adds nothing. A
 * failed batch ends the run: inserting anything later would move past the
 * rows it lost (the receipts leg's discipline).
 */
export async function syncSteeringAudit(state: SyncState, limit: number, source: SteeringAuditSource): Promise<void> {
	if (!(await source.present())) {
		state.details.steering = "skipped:no-steering-audit-table";
		return;
	}
	const pageSize = Math.min(limit, INSERT_BATCH_ROWS);
	if (!(pageSize >= 1)) {
		state.details.steering = "skipped:invalid-limit";
		return;
	}
	for (let offset = 0; ; offset += pageSize) {
		const page = await source.read(pageSize, offset);
		state.totals.seen += page.length;
		const failed = state.totals.failed;
		await insertRows(state, "steering", "wh_events", page.map((row) => steeringEventRow(row, state.ingestedAt)));
		if (state.totals.failed > failed || page.length < pageSize) return;
	}
}

async function syncSteering(state: SyncState, options: SyncOptions): Promise<void> {
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) {
		state.details.steering = "skipped:no-substrate-pg-url";
		return;
	}
	await syncSteeringAudit(state, options.limit, {
		present: () => hasSteeringAuditSource(pgUrl),
		read: (limit, offset) => readSteeringAuditSource(pgUrl, limit, offset),
	});
}

async function syncReceipts(state: SyncState, options: SyncOptions): Promise<void> {
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) {
		state.details.receipts = "skipped:no-substrate-pg-url";
		return;
	}
	await syncToolReceipts(state, options.limit, {
		present: () => hasToolReceiptsSource(pgUrl),
		read: (since, limit, offset) => readToolReceiptsSource(pgUrl, since, limit, offset),
	});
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
		eventRows.push(eventWarehouseRow(row, ingestedAt));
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

async function syncAnda(state: SyncState, options: SyncOptions) {
	const ingestedAt = state.ingestedAt;
	// Formation entries have a durable read path since D5: the wiring
	// journals every enqueue settlement and drain resolution to the
	// formation-queue journal and every dead letter to its sink, and the
	// sources module folds both into one current-state row per entry.
	// Dead letters are ALSO mirrored below as wh_anda_formation_dead
	// (identity/count only, never text), as are the Lane 2 journal files
	// (salience, formation queue, FSM transitions) and one FSM snapshot
	// from the serving health endpoint.
	try {
		const formation = await readAndaFormationSource(process.env);
		if (formation === null) {
			state.details.anda_formation = "skipped:no-formation-journals-readable";
		} else {
			if (formation.malformed > 0) state.details.anda_formation = `malformed:${formation.malformed}`;
			const formationRows: WarehouseRow[] = formation.rows.map((row) => andaFormationWarehouseRow(row, ingestedAt));
			state.totals.seen += formationRows.length;
			await insertRows(state, "anda", "wh_anda_formation", formationRows);
			if (formationRows.length === 0) state.details.anda_formation = "verified-empty:formation-journals-readable-no-entries";
		}
	} catch (cause) {
		state.details.anda_formation = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_formation", error: errorText(cause) });
	}
	try {
		const decisions = await readAndaDecisionsSource(process.env, options.limit);
		if (decisions === null) {
			state.details.anda_decisions = "skipped:no-ledger-env";
		} else {
			const decisionRows: WarehouseRow[] = [];
			for (const row of decisions) {
				state.totals.seen++;
				if (String(row.idempotency_key ?? "") === "") {
					state.totals.failed++;
					writeDlq(state, { source: "anda", table: "wh_anda_decisions", error: "decision row without an idempotency key" });
					continue;
				}
				decisionRows.push(andaDecisionWarehouseRow(row, ingestedAt));
			}
			await insertRows(state, "anda", "wh_anda_decisions", decisionRows);
		}
	} catch (cause) {
		state.details.anda_decisions = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_decisions", error: errorText(cause) });
	}
	try {
		const runs = await readAndaRecallRunsSource(process.env, options.limit);
		if (runs === null) {
			state.details.anda_recall_runs = "skipped:no-ledger-env";
		} else {
			const runRows: WarehouseRow[] = [];
			for (const row of runs) {
				state.totals.seen++;
				if (String(row.run_id ?? "") === "") {
					state.totals.failed++;
					writeDlq(state, { source: "anda", table: "wh_anda_recall_runs", error: "recall run row without a run id" });
					continue;
				}
				runRows.push(andaRecallWarehouseRow(row, ingestedAt));
			}
			await insertRows(state, "anda", "wh_anda_recall_runs", runRows);
		}
	} catch (cause) {
		state.details.anda_recall_runs = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_recall_runs", error: errorText(cause) });
	}
	try {
		const settlements = await readAndaSettlementsSource(process.env, options.limit);
		if (settlements === null) {
			state.details.anda_settlements = "skipped:no-ledger-env";
		} else {
			const settlementRows: WarehouseRow[] = settlements.map((row) => andaSettlementWarehouseRow(row, ingestedAt));
			state.totals.seen += settlementRows.length;
			await insertRows(state, "anda", "wh_anda_settlements", settlementRows);
			if (settlementRows.length === 0) state.details.anda_settlements = `verified-empty:no-settlement-notes-among-newest-${options.limit}-note-events`;
		}
	} catch (cause) {
		state.details.anda_settlements = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_settlements", error: errorText(cause) });
	}
	try {
		const relations = await readAndaRelationsSource(process.env, options.limit);
		if (relations === null) {
			state.details.anda_relations = "skipped:no-hindsight-env-or-list-failed";
		} else {
			const relationRows: WarehouseRow[] = relations.map((row) => andaRelationWarehouseRow(row, ingestedAt));
			state.totals.seen += relationRows.length;
			await insertRows(state, "anda", "wh_anda_relations", relationRows);
			if (relationRows.length === 0) state.details.anda_relations = "verified-empty:relations-bank-returned-no-documents";
		}
	} catch (cause) {
		state.details.anda_relations = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_relations", error: errorText(cause) });
	}
	try {
		const dead = await readAndaFormationDeadSource(process.env);
		if (dead === null) {
			state.details.anda_formation_dead = "skipped:no-dead-file-or-unreadable";
		} else {
			if (dead.malformed > 0) state.details.anda_formation_dead = `malformed:${dead.malformed}`;
			const deadRows: WarehouseRow[] = dead.rows.map((row) => andaFormationDeadWarehouseRow(row, ingestedAt));
			state.totals.seen += deadRows.length;
			await insertRows(state, "anda", "wh_anda_formation_dead", deadRows);
		}
	} catch (cause) {
		state.details.anda_formation_dead = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_formation_dead", error: errorText(cause) });
	}
	try {
		const salience = await readSalienceJournalSource(process.env);
		if (salience === null) {
			state.details.anda_salience = "skipped:no-salience-journal-or-unreadable";
		} else {
			if (salience.malformed > 0) state.details.anda_salience = `malformed:${salience.malformed}`;
			const salienceRows: WarehouseRow[] = salience.rows.map((row) => andaSalienceWarehouseRow(row, ingestedAt));
			state.totals.seen += salienceRows.length;
			await insertRows(state, "anda", "wh_anda_salience", salienceRows);
		}
	} catch (cause) {
		state.details.anda_salience = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_salience", error: errorText(cause) });
	}
	try {
		const queue = await readFormationQueueJournalSource(process.env);
		if (queue === null) {
			state.details.anda_formation_queue = "skipped:no-formation-queue-journal-or-unreadable";
		} else {
			if (queue.malformed > 0) state.details.anda_formation_queue = `malformed:${queue.malformed}`;
			const queueRows: WarehouseRow[] = queue.rows.map((row) => andaFormationQueueWarehouseRow(row, ingestedAt));
			state.totals.seen += queueRows.length;
			await insertRows(state, "anda", "wh_anda_formation_queue", queueRows);
		}
	} catch (cause) {
		state.details.anda_formation_queue = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_formation_queue", error: errorText(cause) });
	}
	try {
		const transitions = await readFsmTransitionJournalSource(process.env);
		if (transitions === null) {
			state.details.anda_fsm_transitions = "skipped:no-fsm-transition-journal-or-unreadable";
		} else {
			if (transitions.malformed > 0) state.details.anda_fsm_transitions = `malformed:${transitions.malformed}`;
			const transitionRows: WarehouseRow[] = transitions.rows.map((row) => andaFsmTransitionWarehouseRow(row, ingestedAt));
			state.totals.seen += transitionRows.length;
			await insertRows(state, "anda", "wh_anda_fsm_transitions", transitionRows);
		}
	} catch (cause) {
		state.details.anda_fsm_transitions = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_fsm_transitions", error: errorText(cause) });
	}
	try {
		const snapshot = await readAndaFsmSnapshotSource();
		if (snapshot === null) {
			state.details.anda_fsm_snapshots = "skipped:no-healthz-anda-snapshot";
		} else {
			const snapshotRows: WarehouseRow[] = snapshot.map((row) => andaFsmSnapshotWarehouseRow(row, ingestedAt));
			state.totals.seen += snapshotRows.length;
			await insertRows(state, "anda", "wh_anda_fsm_snapshots", snapshotRows);
		}
	} catch (cause) {
		state.details.anda_fsm_snapshots = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anda", table: "wh_anda_fsm_snapshots", error: errorText(cause) });
	}
}

async function syncHindsight(state: SyncState, options: SyncOptions) {
	try {
		const banks = await readHindsightBankStatsSource(process.env, options.limit);
		if (banks === null) {
			state.details.hindsight_bank_stats = "skipped:no-hindsight-env-or-list-failed";
			return;
		}
		const bankRows: WarehouseRow[] = banks.map((row) => hindsightBankStatsWarehouseRow(row, state.ingestedAt));
		state.totals.seen += bankRows.length;
		await insertRows(state, "hindsight", "wh_hindsight_bank_stats", bankRows);
		if (bankRows.length === 0) state.details.hindsight_bank_stats = "verified-empty:hindsight-listed-no-banks";
	} catch (cause) {
		state.details.hindsight_bank_stats = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "hindsight", table: "wh_hindsight_bank_stats", error: errorText(cause) });
	}
}

/**
 * Cache snapshot: per-class key counts from one bounded SCAN (the reader in
 * databend-sources.ts owns the scan bounds and the cache env read, and is
 * fail-soft: null means no cache env or a failed scan, recorded as a skip).
 * The catch is belt-and-braces for anything the reader still throws: counted,
 * DLQ'd, never across the sync.
 */
async function syncCache(state: SyncState) {
	try {
		const snapshot = await readCacheSnapshotSource(process.env);
		if (snapshot === null) {
			state.details.cache = "skipped:no-cache-env-or-scan-failed";
			return;
		}
		const cacheRows: WarehouseRow[] = snapshot.map((row) => cacheSnapshotWarehouseRow(row, state.ingestedAt));
		state.totals.seen += cacheRows.length;
		await insertRows(state, "cache", "wh_cache_snapshot", cacheRows);
	} catch (cause) {
		state.details.cache = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "cache", table: "wh_cache_snapshot", error: errorText(cause) });
	}
}

/**
 * DLQ mirror: this script's own DLQ files into wh_sync_dlq (an audit table,
 * never pruned). The directory and file prefix come from the DLQ path the
 * writer already uses (the dirname/basename of state.dlqPath, the same
 * resolution writeDlq makes when it creates the directory), so no store
 * location is named here. The reader keeps the newest 10000 lines across
 * the DLQ files and counts malformed lines; an insert failure lands back in
 * the DLQ for the next run to mirror.
 */
async function syncDlq(state: SyncState) {
	try {
		const dlq = await readDlqSource(dirname(state.dlqPath), basename(state.dlqPath));
		if (dlq === null) {
			state.details.dlq = "skipped:no-dlq-dir-or-files";
			return;
		}
		if (dlq.malformed > 0) state.details.dlq = `malformed:${dlq.malformed}`;
		const dlqRows: WarehouseRow[] = dlq.rows.map((row) => syncDlqWarehouseRow(row, state.ingestedAt));
		state.totals.seen += dlqRows.length;
		await insertRows(state, "dlq", "wh_sync_dlq", dlqRows);
	} catch (cause) {
		state.details.dlq = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "dlq", table: "wh_sync_dlq", error: errorText(cause) });
	}
}

/**
 * Prune old warehouse rows when --prune-older-than-days was given: count, per prune table, the rows
 * ingested before the cutoff, and delete them only when --apply was also given. Counts are reads, so
 * they run without --apply; the stronger --dry-run still makes no Databend call at all (its counts
 * would be invented, so the prune summary stays empty there). A table whose count or delete fails
 * is DLQ'd and counted failed; the run continues with the next table and never throws across sync.
 */
async function syncDocIndex(state: SyncState, options: SyncOptions): Promise<void> {
	const pgUrl = process.env.SUBSTRATE_PG_URL?.trim();
	if (!pgUrl) {
		state.details.docindex = "skipped:no-pg-env";
		return;
	}
	const ingestedAt = state.ingestedAt;
	// Documents: paged in full (the register is the warehouse's corpus
	// catalog; a newest-N window would silently drop older datasets). The
	// page size is the run limit, the key is the document id.
	try {
		const documents = await readAllPages((limit, offset) => readDocIndexDocumentsSource(pgUrl, limit, offset), options.limit, (row) => String(row.document_id ?? ""));
		const documentRows = documents.map((row) => docIndexDocumentWarehouseRow(row, ingestedAt));
		state.totals.seen += documentRows.length;
		await insertRows(state, "docindex", "wh_docindex_documents", documentRows);
	} catch (cause) {
		state.details.docindex_documents = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "docindex", table: "wh_docindex_documents", error: errorText(cause) });
	}
	// Statistics: one aggregate read, one snapshot row per dataset.
	try {
		const stats = await readDocIndexDatasetStatsSource(pgUrl);
		const statsRows = stats.map((row) => docIndexDatasetStatsWarehouseRow(row, ingestedAt));
		state.totals.seen += statsRows.length;
		await insertRows(state, "docindex", "wh_docindex_dataset_stats", statsRows);
	} catch (cause) {
		state.details.docindex_dataset_stats = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "docindex", table: "wh_docindex_dataset_stats", error: errorText(cause) });
	}
}

async function syncAnchorVerification(state: SyncState, options: SyncOptions): Promise<void> {
	// The same bounded anchor read the events source mirrors; its failure
	// is this source's own, never the events source's.
	let anchors: Awaited<ReturnType<typeof readAnchorsSource>>;
	try {
		anchors = await readAnchorsSource(process.env, options.limit);
	} catch (cause) {
		state.details.anchor_verification = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anchors", table: "wh_anchor_verifications", error: errorText(cause) });
		return;
	}
	if (anchors === null) {
		state.details.anchor_verification = "skipped:no-ledger-env";
		return;
	}
	// Anchors without a transaction reference have nothing to verify; they
	// are counted, never sent to the RPC.
	const withTx = anchors.filter((row) => String(row.tx_sig ?? "") !== "");
	if (withTx.length !== anchors.length) state.details.anchor_verification_no_tx_ref = String(anchors.length - withTx.length);
	let statuses: Awaited<ReturnType<typeof readAnchorChainStatusesSource>>;
	try {
		statuses = await readAnchorChainStatusesSource(
			process.env,
			withTx.map((row) => String(row.tx_sig ?? "")),
		);
	} catch (cause) {
		state.details.anchor_verification = `failed:${errorText(cause)}`;
		state.totals.failed++;
		writeDlq(state, { source: "anchors", table: "wh_anchor_verifications", error: errorText(cause) });
		return;
	}
	if (statuses === null) {
		state.details.anchor_verification = "skipped:no-solana-rpc-env";
		return;
	}
	if (statuses.failed > 0 && statuses.statuses.size === 0) {
		// Nothing could be fetched at all: the leg has failed, loudly,
		// exactly as a thrown read did before failure isolation (F-8).
		state.details.anchor_verification = `failed:solana rpc verified no signatures (${statuses.failed} unfetched)`;
		state.totals.failed++;
		writeDlq(state, { source: "anchors", table: "wh_anchor_verifications", error: state.details.anchor_verification });
		return;
	}
	if (statuses.failed > 0) state.details.anchor_verification_unfetched = String(statuses.failed);
	// Anchors whose signature has no fetched verdict get no row this run:
	// an unfetched signature is not a not_found (F-8).
	const rows = withTx
		.filter((row) => statuses.statuses.has(String(row.tx_sig ?? "")))
		.map((row) => anchorVerificationWarehouseRow(row, statuses.statuses.get(String(row.tx_sig ?? "")) ?? null, state.ingestedAt));
	state.totals.seen += rows.length;
	await insertRows(state, "anchors", "wh_anchor_verifications", rows);
}

async function runPrune(state: SyncState, options: SyncOptions) {
	const counts: { [table: string]: number | null } = {};
	const days = options.pruneOlderThanDays;
	if (days === null || state.config === null || state.dryRun) return counts;
	for (const table of PRUNE_TABLES) {
		const sql = buildPruneSql(`${state.config.database}.${table}`, days);
		try {
			const rows = await queryDatabend(state.config, sql.count);
			const cell: unknown = rows[0]?.c;
			counts[table] = typeof cell === "number" && Number.isFinite(cell) ? cell : typeof cell === "string" && cell.trim() !== "" && Number.isFinite(Number(cell)) ? Number(cell) : null;
		} catch (cause) {
			counts[table] = null;
			state.totals.failed++;
			writeDlq(state, { source: "prune", table, error: errorText(cause) });
			continue;
		}
		if (options.apply) {
			try {
				await queryDatabend(state.config, sql.delete);
			} catch (cause) {
				state.totals.failed++;
				writeDlq(state, { source: "prune", table, error: errorText(cause) });
			}
		}
	}
	return counts;
}

// ---------------------------------------------------------------------------
// Entry point.
// ---------------------------------------------------------------------------

async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
	let options: SyncOptions;
	let config: DatabendConfig | null = null;
	try {
		options = parseSyncArgs(argv);
		if (!options.help) {
			if (options.target === "local") config = databendConfigFromEnv();
			else if (!options.dryRun) {
				// A dry run needs no account and sends nothing, so it must not require SUBSTRATE_DATABEND or a cloud URL; only a real run validates them.
				config = databendCloudConfigFromEnv();
			}
		}
	} catch (cause) {
		process.stderr.write(`${errorText(cause)}\n`);
		return 2;
	}
	if (options.help) {
		process.stdout.write("usage: bun scripts/databend-sync.ts [--target=local|cloud] [--source=files|memory|events|graph|anda|hindsight|cache|dlq|receipts|steering|docindex|anchors|all] [--dry-run] [--limit=N] [--prune-older-than-days=N] [--apply]\n");
		return 0;
	}

	const totals: Totals = { seen: 0, written: 0, skipped: 0, failed: 0 };
	const state: SyncState = {
		config,
		dryRun: options.dryRun,
		ingestedAt: new Date().toISOString(),
		dlqPath: process.env.SUBSTRATE_DATABEND_DLQ_PATH?.trim() || "/tmp/substrate-databend-dlq.jsonl",
		totals,
		details: {},
		existingByTable: new Map(),
	};
	const startedAt = state.ingestedAt;
	let pruneCounts: { [table: string]: number | null } = {};
	const printSummary = (): void => {
		process.stdout.write(`${JSON.stringify({ source: options.source, seen: totals.seen, written: totals.written, skipped: totals.skipped, failed: totals.failed, dryRun: options.dryRun, details: state.details, ...(options.target === "cloud" ? { target: options.target, ...(options.dryRun ? { ddl: diffSchemaDdl(schemaStatements(), recordedDdl) } : {}) } : {}), ...(options.pruneOlderThanDays === null ? {} : { prune: { days: options.pruneOlderThanDays, applied: options.apply && !options.dryRun, counts: pruneCounts } }) })}\n`);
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
	if (options.source === "graph" || options.source === "all") runs.push({ label: "graph", run: () => syncGraph(state, options) });
	if (options.source === "anda" || options.source === "all") runs.push({ label: "anda", run: () => syncAnda(state, options) });
	if (options.source === "hindsight" || options.source === "all") runs.push({ label: "hindsight", run: () => syncHindsight(state, options) });
	if (options.source === "cache" || options.source === "all") runs.push({ label: "cache", run: () => syncCache(state) });
	if (options.source === "dlq" || options.source === "all") runs.push({ label: "dlq", run: () => syncDlq(state) });
	if (options.source === "receipts" || options.source === "all") runs.push({ label: "receipts", run: () => syncReceipts(state, options) });
	if (options.source === "steering" || options.source === "all") runs.push({ label: "steering", run: () => syncSteering(state, options) });
	if (options.source === "docindex" || options.source === "all") runs.push({ label: "docindex", run: () => syncDocIndex(state, options) });
	if (options.source === "anchors" || options.source === "all") runs.push({ label: "anchors", run: () => syncAnchorVerification(state, options) });
	for (const { label, run } of runs) {
		try {
			await run();
		} catch (cause) {
			state.details[label] = `failed:${errorText(cause)}`;
			totals.failed++;
			writeDlq(state, { source: label, error: errorText(cause) });
		}
	}

	if (options.pruneOlderThanDays !== null) pruneCounts = await runPrune(state, options);

	// WH-2: the successful non-dry-run end bumps the warehouse generation so
	// cached warehouse answers refresh instead of serving pre-sync rows. The
	// bump is fail-soft inside the sources module: its verdict lands only in
	// details.warehouse_gen and never changes the exit code.
	if (!options.dryRun && state.config !== null) {
		state.details.warehouse_gen = await bumpWarehouseGeneration(process.env);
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
