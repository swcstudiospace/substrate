import { describe, expect, test } from "bun:test";
import { REDACTED } from "../packages/mcp-server/src/redact.ts";
import {
	buildInsertSql,
	buildInsertSqlBatches,
	buildSchemaSql,
	contentHashOf,
	databendConfigFromEnv,
	escapeSqlString,
	parseSyncArgs,
	scrubCapped,
	scrubWithCount,
	shouldInsert,
	toIsoTimestamp,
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
	test("creates the database and all seven warehouse tables idempotently", () => {
		const statements = buildSchemaSql("substrate_warehouse");
		expect(statements[0]).toBe("CREATE DATABASE IF NOT EXISTS substrate_warehouse");
		expect(statements.length).toBe(8);
		for (const table of ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs", "wh_anchors", "wh_sync_runs"]) {
			expect(statements.some((sql) => sql.startsWith(`CREATE TABLE IF NOT EXISTS substrate_warehouse.${table} (`))).toBe(true);
		}
		const joined = statements.join("\n");
		expect(joined).toContain("content_hash STRING");
		expect(joined).toContain("ingested_at TIMESTAMP");
		expect(joined).toContain("rows_seen BIGINT");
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
