import { describe, expect, test } from "bun:test";
import { REDACTED } from "../packages/mcp-server/src/redact.ts";
import {
	MEMORY_RECENT_VIEW,
	WH_VIEWS,
	andaDecisionWarehouseRow,
	andaRecallWarehouseRow,
	buildInsertSql,
	buildInsertSqlBatches,
	buildSchemaSql,
	contentHashOf,
	databendConfigFromEnv,
	escapeSqlString,
	graphEdgeWarehouseRow,
	graphStepWarehouseRow,
	parseSyncArgs,
	phaseArtifactKind,
	phaseStateWarehouseRow,
	scrubCapped,
	scrubWithCount,
	shouldInsert,
	toIsoTimestamp,
	worstRecallAtK,
} from "./databend-sync.ts";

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
	test("creates the database, all thirteen warehouse tables and five views idempotently", () => {
		const statements = buildSchemaSql("substrate_warehouse");
		expect(statements[0]).toBe("CREATE DATABASE IF NOT EXISTS substrate_warehouse");
		expect(statements.length).toBe(19);
		for (const table of ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs", "wh_anchors", "wh_sync_runs", "wh_graph_edges", "wh_graph_steps", "wh_phase_state", "wh_anda_decisions", "wh_anda_recall_runs", "wh_anda_formation"]) {
			expect(statements.some((sql) => sql.startsWith(`CREATE TABLE IF NOT EXISTS substrate_warehouse.${table} (`))).toBe(true);
		}
		expect(WH_VIEWS).toHaveLength(5);
		expect(WH_VIEWS).toContain(MEMORY_RECENT_VIEW);
		for (const view of WH_VIEWS) {
			expect(statements.some((sql) => sql.startsWith(`CREATE OR REPLACE VIEW substrate_warehouse.${view} AS `))).toBe(true);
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
	test("defaults to files, live, limit 500", () => {
		expect(parseSyncArgs([])).toEqual({ source: "files", dryRun: false, limit: 500, help: false });
	});

	test("parses = and space forms for --source and --limit, plus --dry-run", () => {
		expect(parseSyncArgs(["--source=memory", "--dry-run", "--limit=7"])).toEqual({ source: "memory", dryRun: true, limit: 7, help: false });
		expect(parseSyncArgs(["--source", "events", "--limit", "9"])).toEqual({ source: "events", dryRun: false, limit: 9, help: false });
		expect(parseSyncArgs(["--source=all", "--help"]).help).toBe(true);
	});

	test("parses the graph and anda sources", () => {
		expect(parseSyncArgs(["--source=graph"]).source).toBe("graph");
		expect(parseSyncArgs(["--source", "anda"]).source).toBe("anda");
	});

	test("rejects unknown sources, bad limits and unknown flags", () => {
		for (const bad of [["--source=bogus"], ["--source"], ["--limit=0"], ["--limit=-1"], ["--limit=abc"], ["--limit=200001"], ["--nope"]]) {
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

	test("andaRecallWarehouseRow maps space to surface and collapses parity", () => {
		const scored = andaRecallWarehouseRow({ run_id: "run-1", space: "sub-claude-code", parity: JSON.stringify({ stores: [{ total: 1, recallAtK: 0.75 }] }), ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(scored).toMatchObject({ run_id: "run-1", surface: "sub-claude-code", worst_recall_at_k: "0.75", scored: "true", ran_at: "2026-01-01T00:00:00.000Z" });
		const unscored = andaRecallWarehouseRow({ run_id: "run-2", space: "sub-x", parity: null, ts: "2026-01-01T00:00:00Z" }, "2026-01-02T00:00:00.000Z");
		expect(unscored).toMatchObject({ run_id: "run-2", worst_recall_at_k: null, scored: "false" });
	});
});
