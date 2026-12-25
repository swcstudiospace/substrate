/**
 * A scratch claude-mem database for tests: the columns the collector reads, declared as claude-mem declares them
 * (`src/services/sqlite/SessionStore.ts` at c16f5c82), and helpers to add rows. No claude-mem code is run.
 */
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCHEMA = [
	"CREATE TABLE schema_versions (id INTEGER PRIMARY KEY, version INTEGER UNIQUE NOT NULL, applied_at TEXT NOT NULL)",
	`CREATE TABLE sdk_sessions (id INTEGER PRIMARY KEY AUTOINCREMENT, content_session_id TEXT NOT NULL, memory_session_id TEXT UNIQUE,
		project TEXT NOT NULL, platform_source TEXT NOT NULL DEFAULT 'claude')`,
	`CREATE TABLE observations (id INTEGER PRIMARY KEY AUTOINCREMENT, memory_session_id TEXT NOT NULL, project TEXT NOT NULL,
		merged_into_project TEXT, type TEXT NOT NULL, title TEXT, subtitle TEXT, narrative TEXT, text TEXT, facts TEXT, concepts TEXT,
		files_read TEXT, files_modified TEXT, branch TEXT, created_at_epoch INTEGER NOT NULL, sync_rev TEXT NOT NULL DEFAULT '1')`,
	`CREATE TABLE session_summaries (id INTEGER PRIMARY KEY AUTOINCREMENT, memory_session_id TEXT NOT NULL, project TEXT NOT NULL,
		merged_into_project TEXT, request TEXT, investigated TEXT, learned TEXT, completed TEXT, next_steps TEXT, notes TEXT,
		branch TEXT, created_at_epoch INTEGER NOT NULL, sync_rev TEXT NOT NULL DEFAULT '1')`,
];

export interface SessionFixture {
	memory: string;
	content?: string;
	platform?: string;
}

export interface ScratchClaudeMem {
	path: string;
	db: Database;
	session: (fixture: SessionFixture) => void;
	/** Adds an observation and returns its id. Columns not named take the fixture's defaults. */
	observation: (over?: Record<string, SQLQueryBindings>) => number;
	summary: (over?: Record<string, SQLQueryBindings>) => number;
	remove: () => void;
}

export function scratchClaudeMem(createdAt = "2026-12-01T00:00:00.000Z"): ScratchClaudeMem {
	const dir = mkdtempSync(join(tmpdir(), "claude-mem-db-"));
	const path = join(dir, "claude-mem.db");
	const db = new Database(path, { create: true });
	db.run("PRAGMA journal_mode = WAL");
	for (const statement of SCHEMA) db.run(statement);
	db.query("INSERT INTO schema_versions (version, applied_at) VALUES (4, ?)").run(createdAt);

	const insert = (table: string, row: Record<string, SQLQueryBindings>): number => {
		const names = Object.keys(row);
		const result = db.query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...Object.values(row));
		return Number(result.lastInsertRowid);
	};

	return {
		path,
		db,
		session: ({ memory, content = memory, platform = "claude" }) => {
			insert("sdk_sessions", { memory_session_id: memory, content_session_id: content, project: "substrate", platform_source: platform });
		},
		observation: (over = {}) =>
			insert("observations", {
				memory_session_id: "mem-1",
				project: "substrate",
				type: "bugfix",
				title: "Lease expiry is now checked on heartbeat",
				narrative: "An expired lease was extended by a late heartbeat.",
				facts: '["heartbeat refuses an expired lease"]',
				concepts: '["leases"]',
				files_modified: '["src/lease.ts"]',
				branch: "fix/lease",
				created_at_epoch: Date.parse("2026-12-01T10:00:00.000Z"),
				...over,
			}),
		summary: (over = {}) =>
			insert("session_summaries", {
				memory_session_id: "mem-1",
				project: "substrate",
				request: "Fix the lease bug",
				learned: "Heartbeats did not check expiry.",
				completed: "Added the check.",
				created_at_epoch: Date.parse("2026-12-01T10:05:00.000Z"),
				...over,
			}),
		remove: () => {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}
