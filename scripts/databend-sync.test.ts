import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import recordedDdl from "./databend-ddl.recorded.json";
import { REDACTED } from "../packages/mcp-server/src/redact.ts";
import { andaFormationDeadFromLine, andaFormationFromJournals, andaFormationQueueFromLine, andaFsmSnapshotFromHealth, andaFsmTransitionFromLine, andaRelationFromDocument, andaSalienceFromLine, andaSettlementFromPayload, bumpWarehouseGeneration, cacheKeyClassOf, cacheSnapshotRowsFromKeys, readAllPages, readAndaFsmSnapshotSource, readAndaFormationDeadSource, readAndaFormationSource, readAndaRelationsSource, readCacheSnapshotSource, readDlqSource, readFsmTransitionJournalSource, readFormationQueueJournalSource, readSalienceJournalSource, syncDlqFromLine } from "../packages/mcp-server/src/planes/databend-sources.ts";
import {
	DEDUPE_LIMIT,
	INSERT_BATCH_ROWS,
	PRUNE_TABLES,
	WH_VIEWS,
	andaDecisionWarehouseRow,
	andaFormationDeadWarehouseRow,
	andaFormationQueueWarehouseRow,
	andaFormationWarehouseRow,
	andaFsmSnapshotWarehouseRow,
	andaFsmTransitionWarehouseRow,
	andaRecallWarehouseRow,
	andaRelationWarehouseRow,
	andaSalienceWarehouseRow,
	andaSettlementWarehouseRow,
	buildInsertSql,
	buildInsertSqlBatches,
	buildPruneSql,
	buildSchemaSql,
	buildStaleDeleteSql,
	cacheSnapshotWarehouseRow,
	docIndexDocumentWarehouseRow,
	docIndexDatasetStatsWarehouseRow,
	anchorVerificationWarehouseRow,
	contentHashOf,
	databendCloudConfigFromEnv,
	databendConfigFromEnv,
	deleteStaleRows,
	diffSchemaDdl,
	escapeSqlString,
	schemaStatements,
	eventWarehouseRow,
	graphEdgeWarehouseRow,
	graphStepWarehouseRow,
	hindsightBankStatsWarehouseRow,
	syncDlqWarehouseRow,
	parseSyncArgs,
	parseToolCatalog,
	phaseArtifactKind,
	phaseStateWarehouseRow,
	pruneSkipReason,
	scrubCapped,
	scrubWithCount,
	shouldInsert,
	staleKeys,
	type SyncState,
	toIsoTimestamp,
	worstRecallAtK,
	syncToolReceipts,
	type ToolReceiptsSource,
	steeringEventRow,
	syncSteeringAudit,
	type SteeringAuditSource,
} from "./databend-sync.ts";
import { WAREHOUSE_TABLES, WAREHOUSE_VIEWS } from "../packages/cli/src/warehouse.ts";
import { WH_TABLES, WH_VIEWS as PLANE_WH_VIEWS } from "../packages/mcp-server/src/planes/databend.ts";

describe("escapeSqlString", () => {
	test("escapes backslashes and single quotes", () => {
		expect(escapeSqlString("plain")).toBe("plain");
		expect(escapeSqlString("it's")).toBe("it\\'s");
		expect(escapeSqlString(String.raw`C:\new\table`)).toBe(String.raw`C:\\new\\table`);
		expect(escapeSqlString("")).toBe("");
	});

	test("escapes the backslash first, so an escaped quote cannot close the literal", () => {
		// Input is backslash + quote. Backslash-first yields \\ + \' (4 chars);
		// quote-first would wrongly produce \\\\' or let the pair read as one escape.
		expect(escapeSqlString("\\'")).toBe("\\\\\\'");
		expect(escapeSqlString("\\'").length).toBe(4);
	});
});

describe("contentHashOf", () => {
	test("is a deterministic 64-char lowercase sha256 hex", () => {
		const hash = contentHashOf("wh_docs", ["docs/a.md", "body"]);
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
		expect(contentHashOf("wh_docs", ["docs/a.md", "body"])).toBe(hash);
	});

	test("separates kind and part boundaries", () => {
		expect(contentHashOf("wh_docs", ["a"])).not.toBe(contentHashOf("wh_memory", ["a"]));
		expect(contentHashOf("k", ["ab", "c"])).not.toBe(contentHashOf("k", ["a", "bc"]));
		expect(contentHashOf("k", [])).not.toBe(contentHashOf("k", [""]));
	});
});

describe("shouldInsert", () => {
	test("inserts only hashes not already present", () => {
		const existing = new Set(["seen"]);
		expect(shouldInsert(existing, "seen")).toBe(false);
		expect(shouldInsert(existing, "fresh")).toBe(true);
		expect(shouldInsert(new Set(), "fresh")).toBe(true);
	});
});

describe("buildInsertSql / buildInsertSqlBatches", () => {
	test("builds one batched VALUES statement with escaped strings, numbers and NULL", () => {
		const sql = buildInsertSql("substrate_warehouse.wh_docs", [
			{ doc_id: "a.md", rows_seen: 3, commit: null, title: "it's fine" },
			{ doc_id: "b.md", rows_seen: 0, commit: "", title: String.raw`C:\x` },
		]);
		expect(sql).toBe(
			"INSERT INTO substrate_warehouse.wh_docs (doc_id, rows_seen, commit, title) VALUES ('a.md', 3, NULL, 'it\\'s fine'), ('b.md', 0, '', 'C:\\\\x')",
		);
	});

	test("empty rows yield no statement", () => {
		expect(buildInsertSql("wh_docs", [])).toBeNull();
		expect(buildInsertSqlBatches("wh_docs", [])).toEqual([]);
	});

	test("refuses bad identifiers, non-finite numbers and mismatched row keys", () => {
		expect(() => buildInsertSql("wh_docs; DROP TABLE x", [{ a: "1" }])).toThrow();
		expect(() => buildInsertSql("wh-docs", [{ a: "1" }])).toThrow();
		expect(() => buildInsertSql("db.wh_docs.extra", [{ a: "1" }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{ "a b": "1" }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{ a: Number.NaN }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{ a: Number.POSITIVE_INFINITY }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{ a: "1" }, { a: "1", b: "2" }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{ a: "1" }, { b: "2" }])).toThrow();
		expect(() => buildInsertSql("wh_docs", [{}])).toThrow();
	});

	test("batches respect the row bound, including the exact-boundary case", () => {
		const rows = Array.from({ length: 5 }, (_, i) => ({ doc_id: `d${i}` }));
		const batches = buildInsertSqlBatches("wh_docs", rows, 2);
		expect(batches.length).toBe(3);
		expect(batches.map((sql) => sql.split("), (").length)).toEqual([2, 2, 1]);
		expect(buildInsertSqlBatches("wh_docs", rows, 5).length).toBe(1);
		expect(buildInsertSqlBatches("wh_docs", rows, 6).length).toBe(1);
		for (const bad of [0, -1, 1.5, Number.NaN]) {
			expect(() => buildInsertSqlBatches("wh_docs", rows, bad)).toThrow();
		}
	});

	test("the default batch bound keeps every statement at or under 500 rows", () => {
		const rows = Array.from({ length: 501 }, (_, i) => ({ doc_id: `d${i}` }));
		const batches = buildInsertSqlBatches("wh_docs", rows);
		expect(batches.length).toBe(2);
		expect(batches[0]?.split("), (").length).toBe(500);
	});
});

describe("buildSchemaSql", () => {
	test("creates the database, all twenty-seven warehouse tables, the column ALTERs and thirty-six views idempotently", () => {
		const statements = buildSchemaSql("substrate_warehouse");
		expect(statements[0]).toBe("CREATE DATABASE IF NOT EXISTS substrate_warehouse");
		expect(statements.length).toBe(105);
		for (const table of ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs", "wh_anchors", "wh_sync_runs", "wh_graph_edges", "wh_graph_steps", "wh_phase_state", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_formation", "wh_anda_settlements", "wh_hindsight_bank_stats", "wh_cache_snapshot", "wh_anda_relations", "wh_anda_formation_dead", "wh_sync_dlq", "wh_anda_salience", "wh_anda_formation_queue", "wh_anda_fsm_transitions", "wh_anda_fsm_snapshots", "wh_tool_call_receipts", "wh_docindex_documents", "wh_docindex_dataset_stats", "wh_anchor_verifications"]) {
			expect(statements.some((sql) => sql.startsWith(`CREATE TABLE IF NOT EXISTS substrate_warehouse.${table} (`))).toBe(true);
		}
		expect(WH_VIEWS).toHaveLength(36);
		for (const view of WH_VIEWS) {
			expect(statements.some((sql) => sql.startsWith(`CREATE VIEW IF NOT EXISTS substrate_warehouse.${view} AS `))).toBe(true);
			expect(statements.some((sql) => sql.startsWith(`ALTER VIEW substrate_warehouse.${view} AS `))).toBe(true);
		}
		const joined = statements.join("\n");
		expect(joined).toContain("content_hash STRING");
		expect(joined).toContain("ingested_at TIMESTAMP");
		expect(joined).toContain("rows_seen BIGINT");
		expect(joined).toContain("edge_kind STRING");
		expect(joined).toContain("worst_recall_at_k STRING");
		expect(joined).toContain("kind LIKE 'steering.%'");
		expect(joined).toContain("kind LIKE 'anda.%'");
		expect(joined).toContain("count(DISTINCT s.step_id) AS step_count");
		expect(joined).toContain("datediff('hour', hour_start, now()) AS lag_hours");
		expect(joined).toContain("split_part(kind, '.', 1) AS resource_prefix");
		expect(joined).toContain("edge_kind IN ('requires', 'gated_by')");
		expect(joined).toContain("s.step_state IN ('completed', 'canceled')");
		expect(joined).toContain("date_trunc('hour', ts) AS hour_bucket");
		expect(joined).toContain("date_trunc('day', ran_at) AS day");
		expect(joined).toContain("min_worst_recall_at_k");
		expect(joined).toContain("hash STRING, prev STRING");
		expect(joined).toContain("key_class STRING, key_count BIGINT, sampled_at TIMESTAMP");
		expect(joined).toContain("lag(hash) OVER (PARTITION BY session_id ORDER BY ts, event_id)");
		expect(joined).toContain("expected_prev");
		expect(joined).toContain("WHERE hash <> ''");
		expect(joined).toContain("'wh_cache_snapshot' AS table_name");
		expect(joined).toContain("AS lag_hours FROM substrate_warehouse.wh_events");
		expect(joined).toContain("kind = 'claim'");
		expect(joined).toContain("summary LIKE 'released %'");
		expect(joined).toContain("summary LIKE 'forced the lease off %'");
		expect(joined).toContain("summary LIKE 'took over %'");
		expect(joined).toContain("'missing-commit-and-source-path'");
		expect(joined).toContain("count(*) AS anchored_hours");
		expect(joined).toContain("datediff('hour', max(hour_start), now()) AS lag_hours");
		expect(joined).toContain("arg_max(memories, ingested_at) AS memories");
		expect(joined).toContain("date_trunc('day', ingested_at) AS day");
		expect(joined).toContain("document_id STRING, relation_kind STRING, from_path STRING, to_path STRING");
		expect(joined).toContain("entry_id STRING, surface STRING, attempts BIGINT, dead_lettered_at TIMESTAMP");
		expect(joined).toContain("sources_used STRING");
		expect(joined).toContain("ran_at TIMESTAMP");
		expect(joined).toContain("latency_ms BIGINT");
		expect(joined).toContain("hit_count BIGINT");
		expect(joined).toContain("sources_used, count(*) AS run_count");
		expect(joined).toContain("GROUP BY day, sources_used");
		expect(joined).toContain("source STRING, table_name STRING, path STRING, error STRING, failed_at TIMESTAMP");
		expect(joined).toContain("entry_id STRING, surface STRING, salience DOUBLE, space STRING, observed_at TIMESTAMP");
		expect(joined).toContain("entry_id STRING, surface STRING, action STRING, at TIMESTAMP");
		expect(joined).toContain("from_state STRING, to_state STRING, reason STRING, at TIMESTAMP");
		expect(joined).toContain("lifecycle STRING, successes BIGINT, empty BIGINT, errors BIGINT, degraded BIGINT, cancelled BIGINT, sampled_at TIMESTAMP");
		expect(joined).toContain("hit_count BIGINT, latency_ms BIGINT");
		expect(joined).toContain("kind IN ('session.start', 'session.end')");
		expect(joined).toContain("duration_seconds");
		expect(joined).toContain("tx_present_rate");
		expect(joined).toContain("kind = 'handoff'");
		expect(joined).toContain("wh_sync_dlq GROUP BY day, source");
		expect(joined).toContain("step_state IN ('completed', 'canceled', 'cancelled', 'done')");
		expect(joined).toContain("blocked_count");
		expect(joined).toContain("datediff('day', updated_at, now()) > 90");
		expect(joined).toContain("array_agg(resource_id) AS sample_ids");
		expect(joined).toContain("FROM substrate_warehouse.wh_docs GROUP BY dataset");
		expect(joined).toContain("sum(event_count) AS ingested_event_count");
		expect(joined).toContain("LEFT JOIN substrate_warehouse.wh_anda_formation f ON f.entry_id = h.graph_id");
		expect(joined).toContain("AS backlog");
		expect(joined).toContain("FROM substrate_warehouse.wh_anda_fsm_snapshots GROUP BY day, lifecycle");
		expect(joined).toContain("coalesce(avg(latency_ms), 0) AS avg_latency_ms");
		expect(joined).toContain("coalesce(avg(hit_count), 0) AS avg_hit_count");
		expect(joined).toContain("GREATEST(0, datediff('day', mem.newest_at, now())) AS staleness_days");
		expect(joined).toContain("dataset STRING, source_url STRING, document_id STRING, title STRING, commit_sha STRING");
		expect(joined).toContain("total_content_chars BIGINT, avg_chunk_chars DOUBLE");
		expect(joined).toContain("verdict STRING, confirmation_status STRING, slot BIGINT, err STRING");
		expect(joined).toContain("arg_max(verdict, verified_at) AS verdict");
		expect(joined).toContain("arg_max(document_count, sampled_at) AS document_count");
		expect(joined).toContain("count(distinct document_id) AS doc_count");
		expect(joined).toContain("FROM substrate_warehouse.wh_docindex_documents GROUP BY dataset");
		expect(joined).toContain("ADD COLUMN IF NOT EXISTS latency_ms BIGINT");
		expect(joined).toContain("ADD COLUMN IF NOT EXISTS hit_count BIGINT");
		const alterAt = statements.findIndex((sql) => sql.startsWith("ALTER TABLE substrate_warehouse.wh_events ADD COLUMN IF NOT EXISTS hash STRING"));
		const prevAlterAt = statements.findIndex((sql) => sql.startsWith("ALTER TABLE substrate_warehouse.wh_events ADD COLUMN IF NOT EXISTS prev STRING"));
		const sourcesAlterAt = statements.findIndex((sql) => sql.startsWith("ALTER TABLE substrate_warehouse.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS sources_used STRING"));
		const latencyAlterAt = statements.findIndex((sql) => sql.startsWith("ALTER TABLE substrate_warehouse.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS latency_ms BIGINT"));
		const hitAlterAt = statements.findIndex((sql) => sql.startsWith("ALTER TABLE substrate_warehouse.wh_anda_recall_runs ADD COLUMN IF NOT EXISTS hit_count BIGINT"));
		const firstViewAt = statements.findIndex((sql) => sql.startsWith("CREATE VIEW"));
		expect(alterAt).toBeGreaterThan(0);
		expect(prevAlterAt).toBe(alterAt + 1);
		expect(sourcesAlterAt).toBe(prevAlterAt + 1);
		expect(latencyAlterAt).toBe(sourcesAlterAt + 1);
		expect(hitAlterAt).toBe(latencyAlterAt + 1);
		expect(firstViewAt).toBeGreaterThan(hitAlterAt);
		expect(joined).not.toMatch(/\b(DROP|DELETE|TRUNCATE)\b/);
	});

	test("refuses a database name that is not a bare identifier", () => {
		expect(() => buildSchemaSql("db; DROP TABLE x")).toThrow();
		expect(() => buildSchemaSql("db-name")).toThrow();
	});
});

describe("redaction", () => {
	// Assembled at runtime so no token-shaped string sits in git (same pattern as greptime-smoke).
	const DECOY = `ghp_${"A".repeat(36)}`;

	test("scrubWithCount strips the secret and counts the marker it introduced", () => {
		const { text, redactions } = scrubWithCount(`pushed with ${DECOY} and a clean tail`);
		expect(text).not.toContain(DECOY);
		expect(text).toContain(REDACTED);
		expect(redactions).toBeGreaterThanOrEqual(1);
	});

	test("clean text is unchanged and counts zero redactions", () => {
		const { text, redactions } = scrubWithCount("an ordinary summary line");
		expect(text).toBe("an ordinary summary line");
		expect(redactions).toBe(0);
	});

	test("scrubCapped scrubs before capping, so no secret fragment survives the cut", () => {
		const capped = scrubCapped(`${"x".repeat(50)} ${DECOY} ${"y".repeat(50)}`, 60);
		expect(capped.length).toBeLessThanOrEqual(60);
		expect(capped).not.toContain(DECOY);
		expect(capped).not.toContain("ghp_");
	});
});

describe("toIsoTimestamp", () => {
	test("normalizes Date, epoch millis, numeric strings and ISO strings", () => {
		expect(toIsoTimestamp(new Date("2026-01-02T03:04:05.000Z"))).toBe("2026-01-02T03:04:05.000Z");
		expect(toIsoTimestamp(0)).toBe("1970-01-01T00:00:00.000Z");
		expect(toIsoTimestamp("1735689600000")).toBe("2025-01-01T00:00:00.000Z");
		expect(toIsoTimestamp("2025-01-01T00:00:00Z")).toBe("2025-01-01T00:00:00.000Z");
	});

	test("falls back to the epoch for garbage instead of throwing mid-sync", () => {
		for (const bad of [null, undefined, "not a time", "", {}, Number.NaN]) {
			expect(toIsoTimestamp(bad)).toBe("1970-01-01T00:00:00.000Z");
		}
	});
});

describe("parseSyncArgs", () => {
	test("defaults to files, live, limit 500, prune off", () => {
		expect(parseSyncArgs([])).toEqual({ target: "local", source: "files", dryRun: false, limit: 500, help: false, pruneOlderThanDays: null, apply: false });
	});

	test("parses = and space forms for --source and --limit, plus --dry-run", () => {
		expect(parseSyncArgs(["--source=memory", "--dry-run", "--limit=7"])).toEqual({ target: "local", source: "memory", dryRun: true, limit: 7, help: false, pruneOlderThanDays: null, apply: false });
		expect(parseSyncArgs(["--source", "events", "--limit", "9"])).toEqual({ target: "local", source: "events", dryRun: false, limit: 9, help: false, pruneOlderThanDays: null, apply: false });
		expect(parseSyncArgs(["--source=all", "--help"]).help).toBe(true);
	});

	test("parses the graph, anda, hindsight, cache and dlq sources", () => {
		expect(parseSyncArgs(["--source=graph"]).source).toBe("graph");
		expect(parseSyncArgs(["--source", "anda"]).source).toBe("anda");
		expect(parseSyncArgs(["--source=hindsight"]).source).toBe("hindsight");
		expect(parseSyncArgs(["--source=cache"]).source).toBe("cache");
		expect(parseSyncArgs(["--source=dlq"]).source).toBe("dlq");
		expect(parseSyncArgs(["--source", "dlq"]).source).toBe("dlq");
	});

	test("parses prune days in = and space forms, with --apply", () => {
		expect(parseSyncArgs(["--prune-older-than-days=30"])).toMatchObject({ pruneOlderThanDays: 30, apply: false });
		expect(parseSyncArgs(["--prune-older-than-days", "7", "--apply"])).toMatchObject({ pruneOlderThanDays: 7, apply: true });
	});

	test("rejects unknown sources, bad limits and unknown flags", () => {
		for (const bad of [["--source=bogus"], ["--source"], ["--limit=0"], ["--limit=-1"], ["--limit=abc"], ["--limit=200001"], ["--prune-older-than-days=0"], ["--prune-older-than-days=abc"], ["--prune-older-than-days"], ["--nope"]]) {
			expect(() => parseSyncArgs(bad)).toThrow();
		}
	});
});

describe("databendConfigFromEnv", () => {
	test("is null when DATABEND_URL is unset or blank", () => {
		expect(databendConfigFromEnv({})).toBeNull();
		expect(databendConfigFromEnv({ DATABEND_URL: "  " })).toBeNull();
	});

	test("defaults user to root and database to substrate_warehouse; empty password is kept", () => {
		const config = databendConfigFromEnv({ DATABEND_URL: "http://127.0.0.1:18000///" });
		expect(config?.url).toBe("http://127.0.0.1:18000");
		expect(config?.user).toBe("root");
		expect(config?.password).toBe("");
		expect(config?.database).toBe("substrate_warehouse");
	});

	test("honors explicit user/password/database/timeout; a non-identifier database falls back", () => {
		const config = databendConfigFromEnv({
			DATABEND_URL: "http://db:8000",
			DATABEND_USER: "reader",
			DATABEND_PASSWORD: "hunter2",
			SUBSTRATE_DATABEND_DB: "wh2",
			SUBSTRATE_DATABEND_TIMEOUT_MS: "4500",
		});
		expect(config).toMatchObject({ user: "reader", password: "hunter2", database: "wh2", timeoutMs: 4500 });
		expect(databendConfigFromEnv({ DATABEND_URL: "http://db:8000", SUBSTRATE_DATABEND_DB: "db;evil" })?.database).toBe("substrate_warehouse");
		expect(databendConfigFromEnv({ DATABEND_URL: "http://db:8000", SUBSTRATE_DATABEND_TIMEOUT_MS: "nope" })?.timeoutMs).toBeGreaterThan(0);
	});
});

describe("graph warehouse rows", () => {
	test("graphEdgeWarehouseRow renames kind and derives the edge id", () => {
		const row = graphEdgeWarehouseRow({ graph_id: "g1", from_node: "n1", to_node: "n2", kind: "blocks" }, "2026-01-01T00:00:00.000Z");
		expect(row).toMatchObject({ graph_id: "g1", edge_id: "g1:n1:n2:blocks", from_node: "n1", to_node: "n2", edge_kind: "blocks", ingested_at: "2026-01-01T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("graphStepWarehouseRow renames state, derives the step id and marks updated unknown", () => {
		const row = graphStepWarehouseRow({ graph_id: "g1", node_id: "n1", step: 2, state: "started", linear_sub_issue_id: "sub-9", notion_page: null }, "2026-01-01T00:00:00.000Z");
		expect(row).toMatchObject({ graph_id: "g1", step_id: "g1:n1:2", node_id: "n1", step_state: "started", updated_at: "1970-01-01T00:00:00.000Z", step: 2, linear_sub_issue_id: "sub-9", notion_page: "" });
	});
});

describe("phase state rows", () => {
	test("phaseArtifactKind matches exact and numbered phase files only", () => {
		expect(phaseArtifactKind("CONTEXT.md")).toBe("CONTEXT");
		expect(phaseArtifactKind("46-01-PLAN.md")).toBe("46-01-PLAN");
		expect(phaseArtifactKind("SUMMARY.md")).toBe("SUMMARY");
		expect(phaseArtifactKind("README.md")).toBeNull();
		expect(phaseArtifactKind("01-CONTEXT.txt")).toBeNull();
	});

	test("phaseStateWarehouseRow scrubs the title and hashes its parts", () => {
		const decoy = `ghp_${"B".repeat(36)}`;
		const row = phaseStateWarehouseRow({ phaseId: "07-warehouse", artifactKind: "PLAN", sourcePath: ".planning/phases/07-warehouse/PLAN.md", title: `Plan ${decoy} title`, updatedAtIso: "2026-01-02T00:00:00.000Z", ingestedAt: "2026-01-03T00:00:00.000Z" });
		expect(String(row.title)).not.toContain(decoy);
		expect(row).toMatchObject({ phase_id: "07-warehouse", artifact_kind: "PLAN", source_path: ".planning/phases/07-warehouse/PLAN.md", updated_at: "2026-01-02T00:00:00.000Z", ingested_at: "2026-01-03T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("anda warehouse rows", () => {
	test("andaDecisionWarehouseRow derives state from the transaction reference", () => {
		const ledgered = andaDecisionWarehouseRow({ idempotency_key: "key-1", payload_digest: "dig-1", tx_ref: "tx-9", ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(ledgered).toMatchObject({ decision_key: "key-1", space: "", subject: "", state: "ledgered", tx_ref: "tx-9", payload_digest: "dig-1", decided_at: "2026-01-01T00:00:00.000Z" });
		const recorded = andaDecisionWarehouseRow({ idempotency_key: "key-2", payload_digest: "dig-2", tx_ref: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(recorded).toMatchObject({ decision_key: "key-2", state: "unledgered", tx_ref: "" });
	});

	test("worstRecallAtK reads the worst scored store and nulls unscored parity", () => {
		expect(worstRecallAtK(JSON.stringify({ stores: [{ total: 3, recallAtK: 0.8 }, { total: 2, recallAtK: 0.5 }, { total: 0, recallAtK: 0.1 }] }))).toBe(0.5);
		expect(worstRecallAtK(null)).toBeNull();
		expect(worstRecallAtK("not json")).toBeNull();
		expect(worstRecallAtK(JSON.stringify({ stores: [{ total: 0, recallAtK: 0.9 }] }))).toBeNull();
	});

	test("andaRecallWarehouseRow maps space to surface, collapses parity and carries sources_used", () => {
		const scored = andaRecallWarehouseRow({ run_id: "run-1", space: "sub-claude-code", sources_used: "memory,docs", parity: JSON.stringify({ stores: [{ total: 1, recallAtK: 0.75 }] }), ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(scored).toMatchObject({ run_id: "run-1", surface: "sub-claude-code", worst_recall_at_k: "0.75", scored: "true", sources_used: "memory,docs", ran_at: "2026-01-01T00:00:00.000Z" });
		const unscored = andaRecallWarehouseRow({ run_id: "run-2", space: "sub-x", parity: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(unscored).toMatchObject({ run_id: "run-2", worst_recall_at_k: null, scored: "false", sources_used: "" });
	});

	test("andaRecallWarehouseRow carries hit_count and latency_ms null-safe", () => {
		const withFacts = andaRecallWarehouseRow({ run_id: "run-3", space: "sub-x", hit_count: 7, latency_ms: 42.9, parity: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(withFacts).toMatchObject({ hit_count: 7, latency_ms: 42 });
		const absent = andaRecallWarehouseRow({ run_id: "run-4", space: "sub-x", parity: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(absent).toMatchObject({ hit_count: null, latency_ms: null });
		const garbage = andaRecallWarehouseRow({ run_id: "run-5", space: "sub-x", hit_count: "nope", latency_ms: -3, parity: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(garbage).toMatchObject({ hit_count: null, latency_ms: null });
	});
});

describe("anda settlements (F5)", () => {
	test("andaSettlementFromPayload reads the action shape and the payload-only shape", () => {
		expect(
			andaSettlementFromPayload(JSON.stringify({ action: "anda.settlement", space: "sub-shared", scope: "quick", formedSinceLast: 42 })),
		).toEqual({ scope: "sub-shared", formed: 42 });
		expect(andaSettlementFromPayload({ space: "sub-x", scope: "full", formedSinceLast: 3 })).toEqual({ scope: "sub-x", formed: 3 });
		expect(andaSettlementFromPayload({ action: "anda.settlement", formedSinceLast: 0 })).toEqual({ scope: "unknown", formed: 0 });
	});

	test("andaSettlementFromPayload skips other actions and malformed payloads", () => {
		expect(andaSettlementFromPayload(JSON.stringify({ action: "docs.search", space: "sub-x", scope: "quick", formedSinceLast: 1 }))).toBeNull();
		expect(andaSettlementFromPayload("not json")).toBeNull();
		expect(andaSettlementFromPayload(null)).toBeNull();
		expect(andaSettlementFromPayload({ action: "anda.settlement", space: "sub-x", formedSinceLast: -1 })).toBeNull();
		expect(andaSettlementFromPayload({ space: "sub-x", scope: "deep", formedSinceLast: 1 })).toBeNull();
		expect(andaSettlementFromPayload({ space: "sub-x", scope: "quick" })).toBeNull();
	});

	test("andaSettlementWarehouseRow renames ts and hashes for dedupe", () => {
		const row = andaSettlementWarehouseRow({ scope: "sub-shared", formed: 42, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ scope: "sub-shared", formed: 42, settled_at: "2026-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("anda relations rows (join)", () => {
	test("andaRelationFromDocument maps the retain metadata shape", () => {
		expect(
			andaRelationFromDocument({
				document_id: "rel:import:a.ts:b.ts",
				metadata: { relation_kind: "import", from: "a.ts", to: "b.ts", source_path: "a.ts", commit: "abc123" },
				updated_at: "2026-01-01T00:00:00Z",
			}),
		).toEqual({ document_id: "rel:import:a.ts:b.ts", relation_kind: "import", from_path: "a.ts", to_path: "b.ts", updated_at: "2026-01-01T00:00:00Z" });
	});

	test("andaRelationFromDocument falls back to id, relation tag, source_path and created_at", () => {
		expect(
			andaRelationFromDocument({
				id: "doc-1",
				tags: ["relation", "relation:md-link"],
				metadata: { source_path: "x.md", to: "y.md" },
				created_at: "2026-01-02T00:00:00Z",
			}),
		).toEqual({ document_id: "doc-1", relation_kind: "md-link", from_path: "x.md", to_path: "y.md", updated_at: "2026-01-02T00:00:00Z" });
	});

	test("andaRelationFromDocument skips items without a document identity", () => {
		expect(andaRelationFromDocument({ metadata: { relation_kind: "import", from: "a", to: "b" } })).toBeNull();
		expect(andaRelationFromDocument({})).toBeNull();
		expect(andaRelationFromDocument(null)).toBeNull();
		expect(andaRelationFromDocument("junk")).toBeNull();
	});

	test("andaRelationWarehouseRow scrubs paths, normalises the stamp and hashes", () => {
		const row = andaRelationWarehouseRow({ document_id: "rel:import:a:b", relation_kind: "import", from_path: "a.ts", to_path: "b.ts", updated_at: null }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ document_id: "rel:import:a:b", relation_kind: "import", from_path: "a.ts", to_path: "b.ts", updated_at: "1970-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("readAndaRelationsSource is null (a skip, never a throw) when Hindsight is unconfigured", async () => {
		expect(await readAndaRelationsSource({}, 10)).toBeNull();
		expect(await readAndaRelationsSource({ ["HIND" + "SIGHT_URL"]: "http://127.0.0.1:9" }, 10)).toBeNull();
	});
});

describe("anda formation dead rows (join)", () => {
	test("andaFormationDeadFromLine keeps identity/count and drops the text", () => {
		const row = andaFormationDeadFromLine(JSON.stringify({ id: "e1", surface: "sub-x", text: "sensitive body", attempts: 3, deadLetteredAt: "2026-01-01T00:00:00Z" }));
		expect(row).toEqual({ entry_id: "e1", surface: "sub-x", attempts: 3, dead_lettered_at: "2026-01-01T00:00:00Z" });
		expect(row).not.toHaveProperty("text");
	});

	test("andaFormationDeadFromLine rejects malformed lines", () => {
		expect(andaFormationDeadFromLine("not json")).toBeNull();
		expect(andaFormationDeadFromLine(JSON.stringify({ surface: "x", attempts: 1 }))).toBeNull();
		expect(andaFormationDeadFromLine(JSON.stringify(["e1"]))).toBeNull();
	});

	test("andaFormationDeadWarehouseRow never carries a text field", () => {
		const row = andaFormationDeadWarehouseRow({ entry_id: "e1", surface: "sub-x", attempts: 2, dead_lettered_at: "2026-01-01T00:00:00Z", text: "sensitive body" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ entry_id: "e1", surface: "sub-x", attempts: 2, dead_lettered_at: "2026-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(Object.keys(row)).not.toContain("text");
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("readAndaFormationDeadSource reads the sink file, counts malformed lines, and skips a missing file", async () => {
		const dir = mkdtempSync(join(tmpdir(), "substrate-formation-dead-"));
		try {
			const path = join(dir, "dead.jsonl");
			writeFileSync(
				path,
				[
					JSON.stringify({ id: "e1", surface: "sub-x", text: "sensitive body", attempts: 3, deadLetteredAt: "2026-01-01T00:00:00Z" }),
					"not json",
					"",
					JSON.stringify({ surface: "orphan" }),
				].join("\n") + "\n",
			);
			expect(await readAndaFormationDeadSource({ SUBSTRATE_ANDA_FORMATION_DEAD_PATH: path })).toEqual({
				rows: [{ entry_id: "e1", surface: "sub-x", attempts: 3, dead_lettered_at: "2026-01-01T00:00:00Z" }],
				malformed: 2,
			});
			expect(await readAndaFormationDeadSource({ SUBSTRATE_ANDA_FORMATION_DEAD_PATH: join(dir, "missing.jsonl") })).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("hindsight bank stats rows (F6)", () => {
	test("hindsightBankStatsWarehouseRow carries count and last write; unknowns stay honest", () => {
		const row = hindsightBankStatsWarehouseRow({ bank_name: "sub-claude-code", memories: 123, updated_at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ bank_name: "sub-claude-code", memories: 123, updated_at: "2026-01-01T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
		const unknown = hindsightBankStatsWarehouseRow({ bank_name: "sub-x", memories: null, updated_at: null }, "2026-01-02T00:00:00.000Z");
		expect(unknown).toMatchObject({ bank_name: "sub-x", memories: null, updated_at: "1970-01-01T00:00:00.000Z" });
	});
});

describe("event warehouse rows (W1 ledger chain)", () => {
	test("eventWarehouseRow carries hash and prev, empty when absent or null", () => {
		const chained = eventWarehouseRow({ id: "evt_1", ts: "2026-01-01T00:00:00Z", kind: "claim", surface: "s", repo: "r", graph_id: "g", summary: "claimed X", session_id: "sess", actor: "a", hash: "hash-1", prev: "hash-0" }, "2026-01-02T00:00:00.000Z");
		expect(chained).toMatchObject({ event_id: "evt_1", kind: "claim", hash: "hash-1", prev: "hash-0", payload: null, ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(chained.content_hash)).toMatch(/^[0-9a-f]{64}$/);
		const genesis = eventWarehouseRow({ id: "evt_0", ts: "2026-01-01T00:00:00Z", kind: "note", summary: "first", hash: null, prev: null }, "2026-01-02T00:00:00.000Z");
		expect(genesis).toMatchObject({ hash: "", prev: "" });
		const preChain = eventWarehouseRow({ id: "evt_old", ts: "2026-01-01T00:00:00Z", kind: "note", summary: "old" }, "2026-01-02T00:00:00.000Z");
		expect(preChain).toMatchObject({ hash: "", prev: "" });
	});
});

describe("cache snapshot rows (W1)", () => {
	test("cacheKeyClassOf reads the segment after substrate:v1:, with fallbacks", () => {
		expect(cacheKeyClassOf("substrate:v1:brief:abc")).toBe("brief");
		expect(cacheKeyClassOf("substrate:v1:gen:graph:g1")).toBe("gen");
		expect(cacheKeyClassOf("substrate:v1:emb")).toBe("emb");
		expect(cacheKeyClassOf("substrate:other:x")).toBe("substrate");
	});

	test("cacheSnapshotRowsFromKeys counts distinct keys per class in class order", () => {
		const rows = cacheSnapshotRowsFromKeys(["substrate:v1:brief:a", "substrate:v1:brief:b", "substrate:v1:brief:a", "substrate:v1:gen:graph:g1", "substrate:v1:emb", ""], "2026-01-02T00:00:00.000Z");
		expect(rows).toEqual([
			{ key_class: "brief", key_count: 2, sampled_at: "2026-01-02T00:00:00.000Z" },
			{ key_class: "emb", key_count: 1, sampled_at: "2026-01-02T00:00:00.000Z" },
			{ key_class: "gen", key_count: 1, sampled_at: "2026-01-02T00:00:00.000Z" },
		]);
	});

	test("cacheSnapshotWarehouseRow normalises count, sample instant and hash", () => {
		const row = cacheSnapshotWarehouseRow({ key_class: "brief", key_count: 42, sampled_at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ key_class: "brief", key_count: 42, sampled_at: "2026-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
		const bad = cacheSnapshotWarehouseRow({ key_class: "gen", key_count: Number.NaN, sampled_at: null }, "2026-01-02T00:00:00.000Z");
		expect(bad).toMatchObject({ key_count: 0, sampled_at: "1970-01-01T00:00:00.000Z" });
	});

	test("readCacheSnapshotSource is null (a skip, never a throw) when DRAGONFLY_URL is unset", async () => {
		expect(await readCacheSnapshotSource({})).toBeNull();
		expect(await readCacheSnapshotSource({ DRAGONFLY_URL: "  " })).toBeNull();
	});
});

describe("Phase 2 warehouse sources — D3 docindex rows, D4 anchor verification rows (Phase 168)", () => {
	test("docIndexDocumentWarehouseRow maps the index's own columns and hashes the version facts", () => {
		const row = docIndexDocumentWarehouseRow(
			{ dataset: "agent-substrate", source_url: "docs/adr/0029.md", document_id: "doc-1", title: "ADR 0029", commit_sha: null, sha256: "abc123", version: 3, model: "bge-small-en-v1.5", chunk_count: 12, updated_at: "2026-01-01T00:00:00Z" },
			"2026-01-02T00:00:00.000Z",
		);
		expect(row).toMatchObject({ dataset: "agent-substrate", document_id: "doc-1", commit_sha: "", sha256: "abc123", version: 3, chunk_count: 12, updated_at: "2026-01-01T00:00:00.000Z" });
		// An unchanged page dedupes across runs: the hash excludes the ingest instant.
		const again = docIndexDocumentWarehouseRow(
			{ dataset: "agent-substrate", source_url: "docs/adr/0029.md", document_id: "doc-1", title: "ADR 0029", commit_sha: null, sha256: "abc123", version: 3, model: "bge-small-en-v1.5", chunk_count: 12, updated_at: "2026-01-01T00:00:00Z" },
			"2026-01-03T00:00:00.000Z",
		);
		expect(again.content_hash).toBe(row.content_hash);
		// A replaced page (new sha256 / version) is a new row.
		const replaced = docIndexDocumentWarehouseRow(
			{ dataset: "agent-substrate", source_url: "docs/adr/0029.md", document_id: "doc-1", title: "ADR 0029", commit_sha: "deadbeef", sha256: "def456", version: 4, model: "bge-small-en-v1.5", chunk_count: 13, updated_at: "2026-01-04T00:00:00Z" },
			"2026-01-05T00:00:00.000Z",
		);
		expect(replaced.content_hash).not.toBe(row.content_hash);
	});

	test("docIndexDatasetStatsWarehouseRow keeps the two chunk counts apart and tolerates a null average", () => {
		const row = docIndexDatasetStatsWarehouseRow(
			{ dataset: "corpus", document_count: 528, chunk_count: 9000, chunk_rows: 8995, total_content_chars: 4500000, avg_chunk_chars: null, newest_doc_updated_at: "2026-01-01T00:00:00Z" },
			"2026-01-02T00:00:00.000Z",
		);
		expect(row).toMatchObject({ dataset: "corpus", document_count: 528, chunk_count: 9000, chunk_rows: 8995, avg_chunk_chars: null, sampled_at: "2026-01-02T00:00:00.000Z" });
		const withAvg = docIndexDatasetStatsWarehouseRow(
			{ dataset: "corpus", document_count: 528, chunk_count: 9000, chunk_rows: 9000, total_content_chars: 4500000, avg_chunk_chars: "500.5", newest_doc_updated_at: "2026-01-01T00:00:00Z" },
			"2026-01-02T00:00:00.000Z",
		);
		expect(withAvg.avg_chunk_chars).toBe(500.5);
		// A new sample instant is a new snapshot row even for identical counts.
		const later = docIndexDatasetStatsWarehouseRow(
			{ dataset: "corpus", document_count: 528, chunk_count: 9000, chunk_rows: 8995, total_content_chars: 4500000, avg_chunk_chars: null, newest_doc_updated_at: "2026-01-01T00:00:00Z" },
			"2026-01-02T00:15:00.000Z",
		);
		expect(later.content_hash).not.toBe(row.content_hash);
	});

	test("anchorVerificationWarehouseRow: an unseen signature is not_found, an errored transaction failed, a clean finalized one finalized", () => {
		const anchor = { period_start: "2026-01-01T00:00:00Z", period_end: "2026-01-01T01:00:00Z", root: "root-1", tx_sig: "sig-1", event_count: 10, anchored_at: "2026-01-01T01:05:00Z" };
		const unseen = anchorVerificationWarehouseRow(anchor, null, "2026-01-02T00:00:00.000Z");
		expect(unseen).toMatchObject({ tx_ref: "sig-1", merkle_root: "root-1", verdict: "not_found", confirmation_status: "", slot: null, err: "" });
		const failed = anchorVerificationWarehouseRow(anchor, { slot: 123, confirmationStatus: "finalized", err: '{"InstructionError":[0,"Custom"]}' }, "2026-01-02T00:00:00.000Z");
		expect(failed).toMatchObject({ verdict: "failed", confirmation_status: "finalized", slot: 123 });
		const finalized = anchorVerificationWarehouseRow(anchor, { slot: 124, confirmationStatus: "finalized", err: null }, "2026-01-02T00:00:00.000Z");
		expect(finalized).toMatchObject({ verdict: "finalized", slot: 124, err: "" });
		// The same verdict observed again later dedupes: the hash excludes the check instant.
		const rechecked = anchorVerificationWarehouseRow(anchor, { slot: 124, confirmationStatus: "finalized", err: null }, "2026-01-02T01:00:00.000Z");
		expect(rechecked.content_hash).toBe(finalized.content_hash);
		// A status change appends a new row.
		const progressed = anchorVerificationWarehouseRow(anchor, { slot: 124, confirmationStatus: "finalized", err: null }, "2026-01-02T01:00:00.000Z");
		const earlier = anchorVerificationWarehouseRow(anchor, { slot: 124, confirmationStatus: "confirmed", err: null }, "2026-01-02T00:30:00.000Z");
		expect(progressed.content_hash).not.toBe(earlier.content_hash);
	});

	test("docindex rows redact secret-shaped text in every field before mirroring (F-6)", () => {
		const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart123";
		const row = docIndexDocumentWarehouseRow({ dataset: "ds", source_url: `https://example.test/doc?key=${jwt}`, document_id: "doc-9", title: "Clean title", commit_sha: "abc123", sha256: "f".repeat(64), version: 1, model: jwt, chunk_count: 2, updated_at: "2026-12-20T00:00:00.000Z" }, "2026-12-21T00:00:00.000Z");
		expect(String(row.source_url)).not.toContain(jwt);
		expect(String(row.source_url)).toContain("[REDACTED]");
		expect(String(row.model)).toBe("[REDACTED]");
		expect(row.document_id).toBe("doc-9");
		expect(row.title).toBe("Clean title");
	});

	test("parseSyncArgs accepts the docindex and anchors sources", () => {
		expect(parseSyncArgs(["--source=docindex"]).source).toBe("docindex");
		expect(parseSyncArgs(["--source=anchors"]).source).toBe("anchors");
	});

	test("prune keeps the document register and the anchor assurance record, prunes the statistics snapshots", () => {
		expect(PRUNE_TABLES).toContain("wh_docindex_dataset_stats");
		expect(PRUNE_TABLES).not.toContain("wh_docindex_documents");
		expect(PRUNE_TABLES).not.toContain("wh_anchor_verifications");
	});
});

describe("prune (F11)", () => {
	test("buildPruneSql builds the count and delete for one cutoff", () => {
		const sql = buildPruneSql("substrate_warehouse.wh_events", 30);
		expect(sql.count.startsWith("SELECT count(*) AS c FROM substrate_warehouse.wh_events WHERE ingested_at ")).toBe(true);
		expect(sql.delete.startsWith("DELETE FROM substrate_warehouse.wh_events WHERE ingested_at ")).toBe(true);
		expect(sql.count).toContain("now() - INTERVAL 30 DAY");
		expect(sql.delete).toContain("now() - INTERVAL 30 DAY");
	});

	test("buildPruneSql refuses bad tables and bad day counts", () => {
		expect(() => buildPruneSql("wh_events; DROP TABLE x", 30)).toThrow();
		expect(() => buildPruneSql("wh_events", 0)).toThrow();
		expect(() => buildPruneSql("wh_events", 1.5)).toThrow();
	});

	test("the prune table list is the event-ish tables only", () => {
		expect(PRUNE_TABLES).toEqual(["wh_events", "wh_memory", "wh_graph_nodes", "wh_graph_edges", "wh_graph_steps", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_settlements", "wh_hindsight_bank_stats", "wh_phase_state", "wh_cache_snapshot", "wh_docindex_dataset_stats"]);
		expect(PRUNE_TABLES).not.toContain("wh_anchors");
		expect(PRUNE_TABLES).not.toContain("wh_resources");
		expect(PRUNE_TABLES).not.toContain("wh_docs");
		expect(PRUNE_TABLES).not.toContain("wh_anda_formation_dead");
		// The DLQ mirror is an audit trail, excluded from prune like the dead letters.
		expect(PRUNE_TABLES).not.toContain("wh_sync_dlq");
		// Phase 168: the document register is catalog and the verification record is assurance; neither prunes.
		expect(PRUNE_TABLES).not.toContain("wh_docindex_documents");
		expect(PRUNE_TABLES).not.toContain("wh_anchor_verifications");
	});
});

describe("tool catalog scan (F17)", () => {
	test("parseToolCatalog reads names and first-literal descriptions, first registration wins", () => {
		const text = [
			"server.registerTool(",
			'  "alpha_tool",',
			"  {",
			'    title: "Alpha",',
			"    description:",
			'      "The alpha tool does things. " +',
			'      "More alpha detail follows here.",',
			"    inputSchema: {},",
			"  },",
			");",
			'server.registerTool("beta_tool", { description: "Beta description", inputSchema: {} });',
			"server.registerTool(",
			'  "gamma_tool",',
			"  { description: GAMMA_DESC, inputSchema: {} },",
			");",
			'server.registerTool("alpha_tool", { description: "duplicate registration", inputSchema: {} });',
		].join("\n");
		expect(parseToolCatalog(text)).toEqual([
			{ name: "alpha_tool", description: "The alpha tool does things. " },
			{ name: "beta_tool", description: "Beta description" },
			{ name: "gamma_tool", description: "" },
		]);
	});

	test("parseToolCatalog caps descriptions at 200 chars and finds none in empty text", () => {
		expect(parseToolCatalog("")).toEqual([]);
		const long = "x".repeat(300);
		const catalog = parseToolCatalog(`server.registerTool("delta_tool", { description: "${long}", inputSchema: {} });`);
		expect(catalog).toHaveLength(1);
		expect(catalog[0]?.description).toHaveLength(200);
	});
});

describe("WH-1 journal rows (salience, formation queue, FSM transitions)", () => {
	test("andaSalienceFromLine maps the journal line and rejects malformed ones", () => {
		expect(andaSalienceFromLine(JSON.stringify({ id: "s1", surface: "sub-x", salience: 0.75, space: "sub-x", at: "2026-01-01T00:00:00Z" }))).toEqual({ entry_id: "s1", surface: "sub-x", salience: 0.75, space: "sub-x", observed_at: "2026-01-01T00:00:00Z" });
		expect(andaSalienceFromLine(JSON.stringify({ id: "s1", salience: "high" }))).toBeNull();
		expect(andaSalienceFromLine(JSON.stringify({ surface: "sub-x", salience: 1 }))).toBeNull();
		expect(andaSalienceFromLine("not json")).toBeNull();
		const row = andaSalienceWarehouseRow({ entry_id: "s1", surface: "sub-x", salience: 0.75, space: "sub-x", observed_at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ entry_id: "s1", salience: 0.75, space: "sub-x", observed_at: "2026-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("andaFormationQueueFromLine and andaFsmTransitionFromLine map their lines", () => {
		expect(andaFormationQueueFromLine(JSON.stringify({ id: "q1", surface: "sub-x", action: "ingest", at: "2026-01-01T00:00:00Z" }))).toEqual({ entry_id: "q1", surface: "sub-x", action: "ingest", at: "2026-01-01T00:00:00Z" });
		expect(andaFormationQueueFromLine(JSON.stringify({ surface: "sub-x" }))).toBeNull();
		expect(andaFsmTransitionFromLine(JSON.stringify({ from: "ready", to: "degraded", reason: "probe failed", at: "2026-01-01T00:00:00Z" }))).toEqual({ from_state: "ready", to_state: "degraded", reason: "probe failed", at: "2026-01-01T00:00:00Z" });
		expect(andaFsmTransitionFromLine(JSON.stringify({ from: "ready", reason: "x" }))).toBeNull();
		const queueRow = andaFormationQueueWarehouseRow({ entry_id: "q1", surface: "sub-x", action: "ingest", at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(queueRow).toMatchObject({ entry_id: "q1", action: "ingest", at: "2026-01-01T00:00:00.000Z" });
		const transitionRow = andaFsmTransitionWarehouseRow({ from_state: "ready", to_state: "degraded", reason: "probe failed", at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(transitionRow).toMatchObject({ from_state: "ready", to_state: "degraded", at: "2026-01-01T00:00:00.000Z" });
		expect(String(transitionRow.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("the journal readers read their files, count malformed lines, and skip missing files", async () => {
		const dir = mkdtempSync(join(tmpdir(), "substrate-journals-"));
		try {
			const saliencePath = join(dir, "salience.jsonl");
			writeFileSync(saliencePath, [JSON.stringify({ id: "s1", surface: "sub-x", salience: 2, space: "sub-x", at: "2026-01-01T00:00:00Z" }), "not json", ""].join("\n") + "\n");
			expect(await readSalienceJournalSource({ SUBSTRATE_ANDA_SALIENCE_PATH: saliencePath })).toEqual({ rows: [{ entry_id: "s1", surface: "sub-x", salience: 2, space: "sub-x", observed_at: "2026-01-01T00:00:00Z" }], malformed: 1 });
			expect(await readSalienceJournalSource({ SUBSTRATE_ANDA_SALIENCE_PATH: join(dir, "missing.jsonl") })).toBeNull();
			const queuePath = join(dir, "queue.jsonl");
			writeFileSync(queuePath, JSON.stringify({ id: "q1", surface: "sub-x", action: "ingest", at: "2026-01-01T00:00:00Z" }) + "\n");
			expect(await readFormationQueueJournalSource({ SUBSTRATE_ANDA_FORMATION_QUEUE_PATH: queuePath })).toEqual({ rows: [{ entry_id: "q1", surface: "sub-x", action: "ingest", at: "2026-01-01T00:00:00Z" }], malformed: 0 });
			const fsmPath = join(dir, "fsm.jsonl");
			writeFileSync(fsmPath, [JSON.stringify({ from: "connecting", to: "ready", reason: "probe ok", at: "2026-01-01T00:00:00Z" }), "{}"].join("\n") + "\n");
			expect(await readFsmTransitionJournalSource({ SUBSTRATE_ANDA_FSM_TRANSITION_PATH: fsmPath })).toEqual({ rows: [{ from_state: "connecting", to_state: "ready", reason: "probe ok", at: "2026-01-01T00:00:00Z" }], malformed: 1 });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("WH-1 sync DLQ mirror", () => {
	test("syncDlqFromLine adapts the writeDlq entry shape and rejects malformed lines", () => {
		expect(syncDlqFromLine(JSON.stringify({ ts: "2026-01-01T00:00:00Z", source: "anda", table: "wh_anda_decisions", rows: 3, error: "boom" }), "/tmp/dlq.jsonl")).toEqual({ source: "anda", table_name: "wh_anda_decisions", path: "/tmp/dlq.jsonl", error: "boom", failed_at: "2026-01-01T00:00:00Z" });
		expect(syncDlqFromLine("not json", "/tmp/dlq.jsonl")).toBeNull();
		expect(syncDlqFromLine(JSON.stringify({ rows: 1 }), "/tmp/dlq.jsonl")).toBeNull();
		const row = syncDlqWarehouseRow({ source: "anda", table_name: "wh_anda_decisions", path: "/tmp/dlq.jsonl", error: "boom", failed_at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ source: "anda", table_name: "wh_anda_decisions", error: "boom", failed_at: "2026-01-01T00:00:00.000Z", ingested_at: "2026-01-02T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("readDlqSource reads every prefixed file, counts malformed lines, and skips a missing dir", async () => {
		const dir = mkdtempSync(join(tmpdir(), "substrate-dlq-"));
		try {
			writeFileSync(join(dir, "substrate-databend-dlq.jsonl"), [JSON.stringify({ ts: "2026-01-01T00:00:00Z", source: "anda", table: "wh_anda_decisions", error: "boom" }), "not json"].join("\n") + "\n");
			writeFileSync(join(dir, "substrate-databend-dlq.jsonl.1"), JSON.stringify({ ts: "2026-01-01T01:00:00Z", source: "cache", error: "down" }) + "\n");
			writeFileSync(join(dir, "unrelated.txt"), JSON.stringify({ source: "nope", error: "ignored" }) + "\n");
			const read = await readDlqSource(dir, "substrate-databend-dlq.jsonl");
			expect(read?.malformed).toBe(1);
			expect(read?.rows.map((row) => row.source).sort()).toEqual(["anda", "cache"]);
			expect(await readDlqSource(join(dir, "missing-dir"), "substrate-databend-dlq.jsonl")).toBeNull();
			expect(await readDlqSource(dir, "no-such-prefix")).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("WH-1 Anda FSM snapshot", () => {
	test("andaFsmSnapshotFromHealth reads the anda block, the fabric nesting, and nulls lifecycle-less bodies", () => {
		expect(andaFsmSnapshotFromHealth({ anda: { lifecycle: "ready", operations: { success: 3, empty: 1, error: 2, degraded: 1, cancelled: 0 } } }, "2026-01-02T00:00:00.000Z")).toEqual({ lifecycle: "ready", successes: 3, empty: 1, errors: 2, degraded: 1, cancelled: 0, sampled_at: "2026-01-02T00:00:00.000Z" });
		expect(andaFsmSnapshotFromHealth({ fabric: { anda: { lifecycle: "degraded", operations: { success: 1 } } } }, "2026-01-02T00:00:00.000Z")).toMatchObject({ lifecycle: "degraded", successes: 1, errors: 0 });
		expect(andaFsmSnapshotFromHealth({ anda: { operations: { success: 1 } } }, "2026-01-02T00:00:00.000Z")).toBeNull();
		expect(andaFsmSnapshotFromHealth("junk", "2026-01-02T00:00:00.000Z")).toBeNull();
		expect(andaFsmSnapshotFromHealth(null, "2026-01-02T00:00:00.000Z")).toBeNull();
	});

	test("readAndaFsmSnapshotSource rows one snapshot and nulls every failure mode", async () => {
		const okFetch = (async () => new Response(JSON.stringify({ anda: { lifecycle: "ready", operations: { success: 3, empty: 1, error: 0, degraded: 2, cancelled: 0 } } }), { status: 200 })) as unknown as typeof fetch;
		const rows = await readAndaFsmSnapshotSource(okFetch);
		expect(rows).toHaveLength(1);
		expect(rows?.[0]).toMatchObject({ lifecycle: "ready", successes: 3, empty: 1, errors: 0, degraded: 2, cancelled: 0 });
		expect(typeof rows?.[0]?.sampled_at).toBe("string");
		const downFetch = (async () => { throw new Error("down"); }) as unknown as typeof fetch;
		expect(await readAndaFsmSnapshotSource(downFetch)).toBeNull();
		const badFetch = (async () => new Response("{}", { status: 503 })) as unknown as typeof fetch;
		expect(await readAndaFsmSnapshotSource(badFetch)).toBeNull();
	});

	test("andaFsmSnapshotWarehouseRow clamps counts and hashes the sample", () => {
		const row = andaFsmSnapshotWarehouseRow({ lifecycle: "ready", successes: 3.9, empty: "x", errors: -1, degraded: 2, cancelled: 0, sampled_at: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ lifecycle: "ready", successes: 3, empty: 0, errors: 0, degraded: 2, cancelled: 0, sampled_at: "2026-01-01T00:00:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("bumpWarehouseGeneration is skipped without a cache env and never throws", async () => {
		expect(await bumpWarehouseGeneration({})).toBe("skipped:no-cache-env");
	});
});

describe("Phase 1 warehouse contract — D1 coverage drift, D2 pagination, D5 formation fold", () => {
	test("D1: plane and CLI coverage lists equal the sync DDL estate", () => {
		const ddlText = buildSchemaSql("substrate_warehouse").join("\n");
		const namesOf = (pattern: RegExp): Set<string> => {
			const names = new Set<string>();
			for (const match of ddlText.matchAll(pattern)) {
				if (match[1] !== undefined) names.add(match[1]);
			}
			return names;
		};
		const tables = namesOf(/CREATE TABLE IF NOT EXISTS \w+\.(\w+)/g);
		const views = namesOf(/CREATE VIEW IF NOT EXISTS \w+\.(\w+)/g);
		expect(tables.size).toBe(27);
		expect(views.size).toBe(36);
		expect([...WH_TABLES].sort() as string[]).toEqual([...tables].sort());
		expect([...WAREHOUSE_TABLES].sort() as string[]).toEqual([...tables].sort());
		expect([...PLANE_WH_VIEWS].sort() as string[]).toEqual([...views].sort());
		expect([...WH_VIEWS].sort() as string[]).toEqual([...views].sort());
		expect([...WAREHOUSE_VIEWS].sort() as string[]).toEqual([...views].sort());
	});

	test("D2: readAllPages walks to a short page, terminates on an exact multiple, and dedupes overlaps", async () => {
		const rows = Array.from({ length: 12 }, (_, i) => ({ id: `r${i}` }));
		const calls: Array<[number, number]> = [];
		const fetchPage = async (limit: number, offset: number) => {
			calls.push([limit, offset]);
			return rows.slice(offset, offset + limit);
		};
		const all = await readAllPages(fetchPage, 5, (row) => row.id);
		expect(all.map((row) => row.id)).toEqual(rows.map((row) => row.id));
		expect(calls).toEqual([
			[5, 0],
			[5, 5],
			[5, 10],
		]);
		const ten = rows.slice(0, 10);
		const offsets: number[] = [];
		const allTen = await readAllPages(
			async (limit: number, offset: number) => {
				offsets.push(offset);
				return ten.slice(offset, offset + limit);
			},
			5,
			(row) => row.id,
		);
		expect(allTen).toHaveLength(10);
		expect(offsets).toEqual([0, 5, 10]);
		const overlapping = async (limit: number, offset: number) => rows.slice(offset === 0 ? 0 : offset - 1, (offset === 0 ? 0 : offset - 1) + limit);
		const deduped = await readAllPages(overlapping, 5, (row) => row.id);
		expect(deduped.map((row) => row.id)).toEqual(rows.map((row) => row.id));
		expect(await readAllPages(async () => [], 5, (row: { id: string }) => row.id)).toEqual([]);
		let threw = false;
		try {
			await readAllPages(fetchPage, 0, (row) => row.id);
		} catch {
			threw = true;
		}
		expect(threw).toBe(true);
	});

	test("D5: andaFormationFromJournals folds the latest action per entry and dead-letter attempts", () => {
		const queue = [
			{ entry_id: "e1", surface: "s", action: "enqueued", at: "2026-01-01T00:00:00Z" },
			{ entry_id: "e2", surface: "s", action: "enqueued", at: "2026-01-01T00:01:00Z" },
			{ entry_id: "e1", surface: "s", action: "resolved", at: "2026-01-01T00:02:00Z" },
			{ entry_id: "e3", surface: "s", action: "full", at: "2026-01-01T00:03:00Z" },
			{ entry_id: "e4", surface: "s", action: "enqueued", at: "2026-01-01T00:04:00Z" },
			{ entry_id: "e4", surface: "s", action: "dead", at: "2026-01-01T00:05:00Z" },
		];
		const dead = [{ entry_id: "e4", surface: "s", attempts: 5, dead_lettered_at: "2026-01-01T00:05:30Z" }];
		expect(andaFormationFromJournals(queue, dead)).toEqual([
			{ entry_id: "e1", surface: "s", state: "formed", attempts: 0, updated_at: "2026-01-01T00:02:00Z" },
			{ entry_id: "e2", surface: "s", state: "queued", attempts: 0, updated_at: "2026-01-01T00:01:00Z" },
			{ entry_id: "e3", surface: "s", state: "refused-full", attempts: 0, updated_at: "2026-01-01T00:03:00Z" },
			{ entry_id: "e4", surface: "s", state: "dead", attempts: 5, updated_at: "2026-01-01T00:05:30Z" },
		]);
		expect(andaFormationFromJournals([], [])).toEqual([]);
	});

	test("D5: readAndaFormationSource folds both journals and nulls when neither is readable", async () => {
		const dir = mkdtempSync(join(tmpdir(), "formation-source-"));
		try {
			const queuePath = join(dir, "queue.jsonl");
			const deadPath = join(dir, "dead.jsonl");
			writeFileSync(queuePath, '{"id":"e1","surface":"s","action":"enqueued","at":"2026-01-01T00:00:00Z"}\nnot json\n');
			writeFileSync(deadPath, '{"id":"e2","surface":"s","text":"never mirrored","attempts":5,"deadLetteredAt":"2026-01-01T00:09:00Z"}\n');
			const got = await readAndaFormationSource({ SUBSTRATE_ANDA_FORMATION_QUEUE_PATH: queuePath, SUBSTRATE_ANDA_FORMATION_DEAD_PATH: deadPath });
			expect(got?.malformed).toBe(1);
			expect(got?.rows).toEqual([
				{ entry_id: "e1", surface: "s", state: "queued", attempts: 0, updated_at: "2026-01-01T00:00:00Z" },
				{ entry_id: "e2", surface: "s", state: "dead", attempts: 5, updated_at: "2026-01-01T00:09:00Z" },
			]);
			expect(await readAndaFormationSource({ SUBSTRATE_ANDA_FORMATION_QUEUE_PATH: join(dir, "nope.jsonl"), SUBSTRATE_ANDA_FORMATION_DEAD_PATH: join(dir, "nope2.jsonl") })).toBeNull();
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("D5: andaFormationWarehouseRow clamps attempts and hashes the state facts", () => {
		const row = andaFormationWarehouseRow({ entry_id: "e1", state: "formed", attempts: 2.9, updated_at: "2026-01-01T00:02:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(row).toMatchObject({ entry_id: "e1", state: "formed", attempts: 2, updated_at: "2026-01-01T00:02:00.000Z" });
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("--target cloud (XFD-25)", () => {
	const SCRIPT = join(import.meta.dir, "databend-sync.ts");

	/** Runs the script with only the given environment, against two counting loopback servers. */
	async function run(args: string[], env: (cloud: string) => Record<string, string>) {
		const bodies: { local: string[]; cloud: string[] } = { local: [], cloud: [] };
		const serve = (into: string[]) =>
			Bun.serve({
				hostname: "127.0.0.1",
				port: 0,
				fetch: async (request) => {
					into.push(await request.text());
					return Response.json({ state: "Succeeded", schema: [], data: [], error: null });
				},
			});
		const local = serve(bodies.local);
		const cloud = serve(bodies.cloud);
		const dir = mkdtempSync(join(tmpdir(), "xfd131-sync-"));
		try {
			const child = Bun.spawn([process.execPath, "--no-env-file", SCRIPT, ...args], {
				env: { PATH: process.env.PATH ?? "", HOME: dir, SUBSTRATE_AGENT_SKILLS_ROOT: dir, SUBSTRATE_DATABEND_DLQ_PATH: join(dir, "dlq.jsonl"), DATABEND_URL: `http://127.0.0.1:${local.port}`, ...env(`http://127.0.0.1:${cloud.port}`) },
				stdout: "pipe",
				stderr: "pipe",
			});
			const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()]);
			return { code, stdout, stderr, bodies };
		} finally {
			local.stop(true);
			cloud.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	}

	test("--dry-run lists every warehouse statement for cloud and sends nothing to either warehouse", async () => {
		const { code, stdout, bodies } = await run(["--target=cloud", "--dry-run", "--source=dlq"], (url) => ({ DATABEND_CLOUD_URL: url }));
		expect(code).toBe(0);
		expect(bodies).toEqual({ local: [], cloud: [] });
		const summary: { target: string; ddl: { statement: string; target: string; recorded: string }[] } = JSON.parse(stdout);
		expect(summary.target).toBe("cloud");
		expect(summary.ddl.every((row) => row.recorded === "same")).toBe(true);
		expect(summary.ddl.filter((row) => row.recorded !== "removed").map((row) => row.statement)).toEqual(schemaStatements().map((row) => row.statement));
		const listed = summary.ddl.map((row) => row.statement).join("\n");
		for (const name of new Set(buildSchemaSql("d").join("\n").match(/\bwh_\w+/g))) expect(listed).toContain(name);
		expect(summary.ddl.every((row) => row.target === "cloud")).toBe(true);
	}, 30_000);

	test("the diff against the recorded DDL marks what changed, what is new and what is gone", () => {
		const current = schemaStatements();
		expect(new Set(current.map((row) => row.statement)).size).toBe(current.length);
		expect(Object.keys(recordedDdl).length).toBeGreaterThan(50);
		// Built from the committed recorded file, not from schemaStatements(): a stale or incomplete file must fail here.
		const recorded: Record<string, string> = { ...recordedDdl };
		expect(new Set(Object.keys(recorded))).toEqual(new Set(current.map((row) => row.statement)));
		expect(diffSchemaDdl(current, recorded).every((row) => row.recorded === "same")).toBe(true);
		recorded["create table wh_events"] = "0";
		delete recorded["create view wh_v_steering"];
		recorded["create table wh_retired"] = "1";
		expect(diffSchemaDdl(current, recorded).filter((row) => row.recorded !== "same")).toEqual([
			{ statement: "create table wh_events", target: "cloud", recorded: "changed" },
			{ statement: "create view wh_v_steering", target: "cloud", recorded: "new" },
			{ statement: "create table wh_retired", target: "cloud", recorded: "removed" },
		]);
	});

	test("a real cloud run is refused while the flag is off, before any request", async () => {
		const { code, stderr, bodies } = await run(["--target=cloud", "--source=dlq"], (url) => ({ DATABEND_CLOUD_URL: url }));
		expect(code).toBe(2);
		expect(stderr).toContain("SUBSTRATE_DATABEND");
		expect(bodies).toEqual({ local: [], cloud: [] });
	}, 30_000);

	test("with the flag on, a local twin gets the schema and the local warehouse gets nothing", async () => {
		const { code, bodies } = await run(["--target=cloud", "--source=dlq"], (url) => ({ DATABEND_CLOUD_URL: url, SUBSTRATE_DATABEND: "shadow" }));
		expect(code).toBe(0);
		expect(bodies.local).toEqual([]);
		expect(bodies.cloud.filter((body) => body.includes("CREATE ")).length).toBeGreaterThan(50);
	}, 30_000);

	test("a later run applies changed view definitions and leaves the reader's SELECT in place", async () => {
		// Databend's semantics: a grant binds to the view object. CREATE OR REPLACE makes a new one; ALTER VIEW keeps it.
		const views = new Map<string, { definition: string; readerMaySelect: boolean }>();
		const server = Bun.serve({
			hostname: "127.0.0.1",
			port: 0,
			fetch: async (request) => {
				const { sql } = (await request.json()) as { sql: string };
				const [, verb, name = "", definition = ""] = /^(CREATE OR REPLACE|CREATE|ALTER) VIEW (?:IF NOT EXISTS )?\w+\.(\w+) AS (.+)$/s.exec(sql) ?? [];
				const view = views.get(name);
				if (verb === "CREATE OR REPLACE" || (verb === "CREATE" && view === undefined)) views.set(name, { definition, readerMaySelect: false });
				else if (verb === "ALTER" && view !== undefined) view.definition = definition;
				const error = verb === "ALTER" && view === undefined ? { message: `Unknown view ${name}` } : null;
				return Response.json({ state: error === null ? "Succeeded" : "Failed", schema: [], data: [], error });
			},
		});
		const dir = mkdtempSync(join(tmpdir(), "wh-grants-"));
		const sync = async () => {
			const child = Bun.spawn([process.execPath, "--no-env-file", SCRIPT, "--source=dlq"], {
				env: { PATH: process.env.PATH ?? "", HOME: dir, SUBSTRATE_DATABEND_DLQ_PATH: join(dir, "dlq.jsonl"), DATABEND_URL: `http://127.0.0.1:${server.port}` },
				stdout: "ignore",
				stderr: "ignore",
			});
			expect(await child.exited).toBe(0);
		};
		try {
			await sync();
			const current = views.get("wh_v_sync_lag")?.definition ?? "";
			views.set("wh_v_sync_lag", { definition: "SELECT 1 AS stale", readerMaySelect: true });
			await sync();
			expect(views.get("wh_v_sync_lag")).toEqual({ definition: current, readerMaySelect: true });
		} finally {
			server.stop(true);
			rmSync(dir, { recursive: true, force: true });
		}
	}, 30_000);

	test("the default target is untouched: no target key and no plan in the summary", async () => {
		const { stdout, bodies } = await run(["--dry-run", "--source=dlq"], () => ({}));
		expect(Object.keys(JSON.parse(stdout))).toEqual(["source", "seen", "written", "skipped", "failed", "dryRun", "details"]);
		expect(bodies).toEqual({ local: [], cloud: [] });
	}, 30_000);

	test("arguments and the twin's reach", () => {
		expect(parseSyncArgs(["--target", "cloud"]).target).toBe("cloud");
		expect(() => parseSyncArgs(["--target=elsewhere"])).toThrow("local|cloud");
		const env = { SUBSTRATE_DATABEND: "shadow", DATABEND_CLOUD_USER: "sync", SUBSTRATE_DB_CLOUD_SUFFIXES: "cloud.invalid" };
		expect(databendCloudConfigFromEnv({ ...env, DATABEND_CLOUD_URL: "https://t.cloud.invalid/" })).toMatchObject({ url: "https://t.cloud.invalid", user: "sync", database: "substrate_warehouse" });
		expect(() => databendCloudConfigFromEnv({ ...env, DATABEND_CLOUD_URL: "http://t.cloud.invalid" })).toThrow("DATABEND_CLOUD_URL");
	});
});

describe("tool receipts sync (CDP-164-01)", () => {
	/** A warehouse that keeps the receipt rows inserted into it and answers the watermark and held-hash reads from them. */
	async function sync(runs: number, source: ToolReceiptsSource) {
		const held: { hash: string }[] = [];
		const statements: string[] = [];
		const original = globalThis.fetch;
		const dir = mkdtempSync(join(tmpdir(), "databend-receipts-"));
		globalThis.fetch = (async (_url: string, init: RequestInit) => {
			const body: unknown = JSON.parse(String(init.body));
			const sql = typeof body === "object" && body !== null && "sql" in body ? String(body.sql) : "";
			statements.push(sql);
			let column = "newest";
			let data: unknown[][] = [];
			if (sql.startsWith("INSERT ")) for (const hash of sql.match(/\b[0-9a-f]{64}\b(?=', '2026-12-27)/g) ?? []) held.push({ hash });
			else if (sql.startsWith("SELECT to_unix_timestamp")) data = [[held.length === 0 ? null : "1798452000"]];
			else {
				column = "content_hash";
				data = held.map((row) => [row.hash]);
			}
			return Response.json({ state: "Succeeded", schema: [{ name: column }], data, error: null });
		}) as unknown as typeof fetch;
		const totals: SyncState["totals"][] = [];
		try {
			for (let run = 0; run < runs; run += 1) {
				const state: SyncState = {
					config: { url: "http://databend.invalid", user: "sync", password: "unused", database: "wh", timeoutMs: 5_000 },
					dryRun: false,
					ingestedAt: "2026-12-27T00:00:00.000Z",
					dlqPath: join(dir, "dlq.jsonl"),
					totals: { seen: 0, written: 0, skipped: 0, failed: 0 },
					details: {},
					existingByTable: new Map(),
				};
				await syncToolReceipts(state, 500, source);
				totals.push(state.totals);
			}
			return { held, statements, totals };
		} finally {
			globalThis.fetch = original;
			rmSync(dir, { recursive: true, force: true });
		}
	}

	const rows = ["tcr_a", "tcr_b"].map((receipt_id) => ({ receipt_id, tool: "bash", outcome: "ok", started_at: "2026-12-28T10:00:00.000Z", recorded_at: "2026-12-28T10:00:00.000Z" }));

	test("a re-run adds no duplicate and reads only from the watermark less the overlap", async () => {
		const since: (string | null)[] = [];
		const { held, totals } = await sync(2, {
			present: async () => true,
			read: async (from, limit, offset) => {
				since.push(from);
				return rows.slice(offset, offset + limit);
			},
		});
		expect(held.length).toBe(2);
		expect(totals.map((t) => [t.written, t.skipped, t.failed])).toEqual([
			[2, 0, 0],
			[0, 2, 0],
		]);
		expect(since).toEqual([null, new Date(1798452000_000 - 300_000).toISOString()]);
	});

	test("a missing source table is skipped without touching the warehouse", async () => {
		const { statements, totals } = await sync(1, {
			present: async () => false,
			read: async () => {
				throw new Error("relation does not exist");
			},
		});
		expect(statements).toEqual([]);
		expect(totals[0]).toEqual({ seen: 0, written: 0, skipped: 0, failed: 0 });
	});
});

describe("W5-F8 staleKeys (graph state-table mirror)", () => {
	test("keys absent from the current source set are stale; present keys are kept", () => {
		expect(staleKeys(new Set(["a:1", "b:2"]), ["a:1", "b:2", "c:3"])).toEqual(["c:3"]);
	});
	test("an empty source set makes every warehouse key stale", () => {
		expect(staleKeys(new Set(), ["x", "y"])).toEqual(["x", "y"]);
	});
	test("an empty warehouse has nothing stale", () => {
		expect(staleKeys(new Set(["a"]), [])).toEqual([]);
	});
});

describe("W5-F8/F11 pruneSkipReason (mirror completeness guard)", () => {
	const never = async () => {
		throw new Error("recheck must not run");
	};
	test("a single-page read that fills its limit may leave rows unread, so it never prunes", async () => {
		expect(await pruneSkipReason(500, 500, never)).toBe("skipped:read-at-limit");
		expect(await pruneSkipReason(0, 0, never)).toBe("skipped:read-at-limit");
	});
	test("a non-empty read prunes only when it matches the unfiltered source count", async () => {
		expect(await pruneSkipReason(3, 500, async () => 3)).toBeNull();
		expect(await pruneSkipReason(3, null, async () => 3)).toBeNull();
	});
	test("a read smaller than the unfiltered source count (filtered or truncated) never prunes", async () => {
		expect(await pruneSkipReason(3, null, async () => 5)).toBe("skipped:read-count-mismatch");
		expect(await pruneSkipReason(3, 500, async () => 5)).toBe("skipped:read-count-mismatch");
	});
	test("an empty read prunes only when a fresh count confirms the source is empty", async () => {
		expect(await pruneSkipReason(0, null, async () => 1)).toBe("skipped:empty-read-unconfirmed");
		expect(await pruneSkipReason(0, 500, async () => 1)).toBe("skipped:empty-read-unconfirmed");
		expect(await pruneSkipReason(0, null, async () => 0)).toBeNull();
	});
	test("a failing recheck propagates instead of clearing the prune", async () => {
		await expect(pruneSkipReason(0, null, async () => Promise.reject(new Error("pg down")))).rejects.toThrow("pg down");
	});
});

describe("W5-F8 deleteStaleRows (warehouse mirror delete)", () => {
	/** A fake Databend query API holding one sorted key column: answers keyset-paged SELECTs, records every statement. */
	function fakeDatabend(keys: readonly string[], failDelete: (index: number) => boolean = () => false, failSelect = false) {
		const statements: string[] = [];
		let deletes = 0;
		const fake = (async (_url: unknown, init?: RequestInit) => {
			const body: unknown = JSON.parse(String(init?.body));
			const sql = typeof body === "object" && body !== null && "sql" in body ? String(body.sql) : "";
			statements.push(sql);
			if (sql.startsWith("DELETE ")) {
				if (failDelete(deletes++)) return new Response("boom", { status: 500 });
				return Response.json({ state: "Succeeded", schema: [], data: [] });
			}
			if (failSelect) return new Response("boom", { status: 500 });
			const [, limit = "0"] = /LIMIT (\d+)$/.exec(sql) ?? [];
			const [, column = ""] = /^SELECT DISTINCT (\w+) /.exec(sql) ?? [];
			const after = / > '([^']*)' /.exec(sql)?.[1];
			const page = keys.filter((key) => after === undefined || key > after).slice(0, Number(limit));
			return Response.json({ state: "Succeeded", schema: [{ name: column }], data: page.map((key) => [key]) });
		}) as unknown as typeof fetch;
		return { statements, fake };
	}
	function stateFor(dlqDir: string, overrides: Partial<SyncState> = {}): SyncState {
		return {
			config: { url: "http://databend.invalid", user: "sync", password: "unused", database: "wh", timeoutMs: 5_000 },
			dryRun: false,
			ingestedAt: "2026-12-27T00:00:00.000Z",
			dlqPath: join(dlqDir, "dlq.jsonl"),
			totals: { seen: 0, written: 0, skipped: 0, failed: 0 },
			details: {},
			existingByTable: new Map(),
			...overrides,
		};
	}
	async function withFetch<T>(fake: typeof fetch, run: (dlqDir: string) => Promise<T>): Promise<T> {
		const original = globalThis.fetch;
		const dlqDir = mkdtempSync(join(tmpdir(), "databend-mirror-"));
		globalThis.fetch = fake;
		try {
			return await run(dlqDir);
		} finally {
			globalThis.fetch = original;
			rmSync(dlqDir, { recursive: true, force: true });
		}
	}

	test("reads every warehouse key page, so a stale key past the first DEDUPE_LIMIT rows is still deleted", async () => {
		const keys = Array.from({ length: DEDUPE_LIMIT + 1 }, (_, i) => `k${String(i).padStart(7, "0")}`);
		const current = new Set(keys);
		current.delete("k0000005");
		current.delete(keys[DEDUPE_LIMIT] as string);
		const { statements, fake } = fakeDatabend(keys);
		const deleted = await withFetch(fake, (dir) => deleteStaleRows(stateFor(dir), "wh_graph_edges", "edge_id", current));
		expect(deleted).toBe(2);
		expect(statements).toEqual([
			`SELECT DISTINCT edge_id FROM wh.wh_graph_edges ORDER BY edge_id LIMIT ${DEDUPE_LIMIT}`,
			`SELECT DISTINCT edge_id FROM wh.wh_graph_edges WHERE edge_id > '${keys[DEDUPE_LIMIT - 1]}' ORDER BY edge_id LIMIT ${DEDUPE_LIMIT}`,
			`DELETE FROM wh.wh_graph_edges WHERE edge_id IN ('k0000005', '${keys[DEDUPE_LIMIT]}')`,
		]);
	});

	test("escapes every key and batches the IN list at INSERT_BATCH_ROWS keys", async () => {
		const hostile = ["it's", String.raw`C:\new`, "x') OR 1=1 --"];
		const filler = Array.from({ length: INSERT_BATCH_ROWS - hostile.length + 1 }, (_, i) => `f${i}`);
		const { statements, fake } = fakeDatabend([...hostile, ...filler]);
		const state = await withFetch(fake, async (dir) => {
			const s = stateFor(dir);
			expect(await deleteStaleRows(s, "wh_graph_edges", "edge_id", new Set())).toBe(INSERT_BATCH_ROWS + 1);
			return s;
		});
		const deletes = statements.filter((sql) => sql.startsWith("DELETE "));
		expect(deletes).toEqual(buildStaleDeleteSql("wh.wh_graph_edges", "edge_id", [...hostile, ...filler]));
		expect(deletes).toHaveLength(2);
		expect(deletes[0]).toStartWith(String.raw`DELETE FROM wh.wh_graph_edges WHERE edge_id IN ('it\'s', 'C:\\new', 'x\') OR 1=1 --', 'f0'`);
		expect(deletes[1]).toBe(`DELETE FROM wh.wh_graph_edges WHERE edge_id IN ('f${filler.length - 1}')`);
		expect(state.totals.failed).toBe(0);
	});

	test("a failed delete batch is counted and DLQ'd, and the next batch still runs", async () => {
		const keys = Array.from({ length: INSERT_BATCH_ROWS + 2 }, (_, i) => `s${i}`);
		const { statements, fake } = fakeDatabend(keys, (index) => index === 0);
		await withFetch(fake, async (dir) => {
			const state = stateFor(dir);
			expect(await deleteStaleRows(state, "wh_graph_steps", "step_id", new Set())).toBe(2);
			expect(state.totals.failed).toBe(1);
			expect(readFileSync(state.dlqPath, "utf8")).toContain("mirror delete failed");
		});
		expect(statements.filter((sql) => sql.startsWith("DELETE "))).toHaveLength(2);
	});

	test("a failed key read is counted and DLQ'd, deletes nothing, and does not throw", async () => {
		const { statements, fake } = fakeDatabend(["a", "b"], () => false, true);
		await withFetch(fake, async (dir) => {
			const state = stateFor(dir);
			expect(await deleteStaleRows(state, "wh_memory", "entry_id", new Set())).toBe(0);
			expect(state.totals.failed).toBe(1);
			expect(readFileSync(state.dlqPath, "utf8")).toContain("mirror key read failed");
		});
		expect(statements.filter((sql) => sql.startsWith("DELETE "))).toEqual([]);
	});

	test("an empty-string warehouse key absent from the source set is deleted, not silently kept", async () => {
		const { statements, fake } = fakeDatabend(["", "a"]);
		const deleted = await withFetch(fake, (dir) => deleteStaleRows(stateFor(dir), "wh_memory", "entry_id", new Set(["a"])));
		expect(deleted).toBe(1);
		expect(statements.filter((sql) => sql.startsWith("DELETE "))).toEqual(["DELETE FROM wh.wh_memory WHERE entry_id IN ('')"]);
	});

	test("a non-identifier database, table or key column is refused before any SQL is sent", async () => {
		const { statements, fake } = fakeDatabend(["a"]);
		await withFetch(fake, async (dir) => {
			await expect(deleteStaleRows(stateFor(dir, { config: { url: "http://databend.invalid", user: "sync", password: "unused", database: "wh; DROP DATABASE wh", timeoutMs: 5_000 } }), "wh_memory", "entry_id", new Set())).rejects.toThrow("invalid table identifier");
			await expect(deleteStaleRows(stateFor(dir), "wh_memory WHERE 1=1", "entry_id", new Set())).rejects.toThrow("invalid table identifier");
			await expect(deleteStaleRows(stateFor(dir), "wh_memory", "entry_id) OR (1=1", new Set())).rejects.toThrow("invalid column identifier");
		});
		expect(statements).toEqual([]);
		expect(() => buildStaleDeleteSql("wh.wh_memory", "entry_id; --", ["a"])).toThrow("invalid column identifier");
	});

	test("a dry run or a run without Databend config sends nothing and deletes nothing", async () => {
		const { statements, fake } = fakeDatabend(["a", "b"]);
		await withFetch(fake, async (dir) => {
			expect(await deleteStaleRows(stateFor(dir, { dryRun: true }), "wh_memory", "entry_id", new Set())).toBe(0);
			expect(await deleteStaleRows(stateFor(dir, { config: null }), "wh_memory", "entry_id", new Set())).toBe(0);
		});
		expect(statements).toEqual([]);
	});
});

describe("steering audit rows (F7 warehouse coverage)", () => {
	const ingestedAt = "2026-12-30T00:00:00.000Z";
	const queuedRow = {
		directive_id: "idem-abc",
		transition: "queued",
		outcome: null,
		reason: null,
		author_principal: "muse",
		author_kind: "human",
		target_session_id: "ls_target",
		idempotency_surface: null,
		recorded_at: "2026-12-29T00:00:00.000Z",
	};

	test("a queued audit row becomes a steering.queued event under the ordered event id", () => {
		const row = steeringEventRow(queuedRow, ingestedAt);
		expect(row).toMatchObject({
			event_id: "steering:8:idem-abc:queued",
			kind: "steering.queued",
			surface: "author:human",
			graph_id: "ls_target",
			session_id: "ls_target",
			actor: "muse",
			summary: "steering directive queued",
			ingested_at: ingestedAt,
		});
		expect(String(row.content_hash)).toMatch(/^[0-9a-f]{64}$/);
	});

	test("an acknowledged row carries its outcome (and timeout reason) in the summary, with the bare steering surface", () => {
		const applied = steeringEventRow({ ...queuedRow, transition: "acknowledged", outcome: "applied", author_principal: null, author_kind: null }, ingestedAt);
		expect(applied).toMatchObject({ event_id: "steering:8:idem-abc:acknowledged", kind: "steering.acknowledged", surface: "steering", actor: "", summary: "steering directive acknowledged applied" });
		const timeout = steeringEventRow({ ...queuedRow, transition: "acknowledged", outcome: "declined", reason: "timeout", author_principal: null, author_kind: null }, ingestedAt);
		expect(timeout.summary).toBe("steering directive acknowledged declined timeout");
		const declined = steeringEventRow({ ...queuedRow, transition: "acknowledged", outcome: "declined", author_principal: null, author_kind: null }, ingestedAt);
		expect(declined.summary).toBe("steering directive acknowledged declined");
	});

	test("the event id length prefix counts code points, and a claimed idempotency surface is keyed, never bare", () => {
		const row = steeringEventRow({ ...queuedRow, directive_id: "x\u{1F680}y", idempotency_surface: "muse" }, ingestedAt);
		expect(row.event_id).toBe("steering:3:x\u{1F680}y:queued");
		expect(row.surface).toBe("keyed:muse");
	});

	test("outcome and reason are clamped to the audit's closed vocabularies before riding in the summary", () => {
		const smuggled = steeringEventRow({ ...queuedRow, transition: "acknowledged", outcome: "declined", reason: "applied", author_principal: null, author_kind: null }, ingestedAt);
		expect(smuggled.summary).toBe("steering directive acknowledged declined");
		const bogus = steeringEventRow({ ...queuedRow, transition: "acknowledged", outcome: "applied-ish", author_principal: null, author_kind: null }, ingestedAt);
		expect(bogus.summary).toBe("steering directive acknowledged unknown");
	});

	test("a transition outside queued/acknowledged is clamped to steering.unknown, never a stored-string kind", () => {
		const row = steeringEventRow({ ...queuedRow, transition: "superseded" }, ingestedAt);
		expect(row.kind).toBe("steering.unknown");
		expect(row.summary).toBe("steering directive unknown");
		const oddAuthor = steeringEventRow({ ...queuedRow, author_kind: "applied", author_principal: null }, ingestedAt);
		expect(oddAuthor.surface).toBe("steering");
	});

	test("parseSyncArgs accepts the steering source", () => {
		expect(parseSyncArgs(["--source=steering"]).source).toBe("steering");
		expect(parseSyncArgs(["--source", "steering"]).source).toBe("steering");
	});

	test("syncSteeringAudit writes one row per audit row in dry-run, and skips when the audit table is absent", async () => {
		const dir = mkdtempSync(join(tmpdir(), "databend-steering-"));
		try {
			const state: SyncState = {
				config: null,
				dryRun: true,
				ingestedAt,
				dlqPath: join(dir, "dlq.jsonl"),
				totals: { seen: 0, written: 0, skipped: 0, failed: 0 },
				details: {},
				existingByTable: new Map(),
			};
			const all = [queuedRow, { ...queuedRow, transition: "acknowledged", outcome: "applied", author_principal: null, author_kind: null }];
			const source: SteeringAuditSource = {
				present: async () => true,
				read: async (limit, offset) => all.slice(offset, offset + limit),
			};
			await syncSteeringAudit(state, 500, source);
			expect(state.totals).toEqual({ seen: 2, written: 2, skipped: 0, failed: 0 });

			const absent: SyncState = { ...state, totals: { seen: 0, written: 0, skipped: 0, failed: 0 }, details: {}, existingByTable: new Map() };
			await syncSteeringAudit(absent, 500, { present: async () => false, read: async () => [] });
			expect(absent.totals.seen).toBe(0);
			expect(absent.details.steering).toBe("skipped:no-steering-audit-table");
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
