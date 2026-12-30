/**
 * Read-only access to claude-mem's own SQLite database (`~/.claude-mem/claude-mem.db`).
 *
 * The collector reads the file instead of the worker's HTTP API, so there is no port to impersonate and no token
 * to send. The price is a dependency on claude-mem's tables: `open` checks every column used here and refuses a
 * database that lacks one. Nothing is ever written. Text columns are cut in SQL, so an oversized row never
 * reaches this process whole.
 */
import { Database } from "bun:sqlite";
import { type FeedName, isSensitiveType, LIST_COLUMNS, MAX_FIELD_CHARS, MAX_LIST_JSON_CHARS, MAX_TYPE_CHARS, TEXT_COLUMNS } from "./claude-mem-map.ts";

/** Every column this module reads, per table. */
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
	observations: ["id", "memory_session_id", "project", "merged_into_project", "type", "branch", "created_at_epoch", ...TEXT_COLUMNS.observations, ...LIST_COLUMNS.observations],
	session_summaries: ["id", "memory_session_id", "project", "merged_into_project", "branch", "created_at_epoch", "sync_rev", ...TEXT_COLUMNS.summaries, ...LIST_COLUMNS.summaries],
	sdk_sessions: ["memory_session_id", "content_session_id", "platform_source"],
	schema_versions: ["id", "applied_at"],
};

// Every statement is a fixed string: nothing read from anywhere becomes SQL text. Names are cut at 500 characters.
const OBSERVATION_HEADS = `SELECT t.id AS id, '1' AS rev, t.created_at_epoch AS created_at_epoch, substr(t.project, 1, 500) AS project,
	substr(t.merged_into_project, 1, 500) AS merged_into_project, substr(t.branch, 1, 500) AS branch, substr(t.type, 1, ${MAX_TYPE_CHARS + 1}) AS type,
	substr(t.memory_session_id, 1, 500) AS memory_session_id, substr(s.content_session_id, 1, 500) AS content_session_id, substr(s.platform_source, 1, 500) AS platform_source
	FROM observations t LEFT JOIN sdk_sessions s ON s.memory_session_id = t.memory_session_id`;

const SUMMARY_HEADS = `SELECT t.id AS id, CAST(t.sync_rev AS TEXT) AS rev, t.created_at_epoch AS created_at_epoch, substr(t.project, 1, 500) AS project,
	substr(t.merged_into_project, 1, 500) AS merged_into_project, substr(t.branch, 1, 500) AS branch, 'summary' AS type,
	substr(t.memory_session_id, 1, 500) AS memory_session_id, substr(s.content_session_id, 1, 500) AS content_session_id, substr(s.platform_source, 1, 500) AS platform_source
	FROM session_summaries t LEFT JOIN sdk_sessions s ON s.memory_session_id = t.memory_session_id`;

/** `$field` cuts a text column; a list cut in the middle would no longer parse, so one longer than `$list` is dropped whole. */
const OBSERVATION_CONTENT = `SELECT id, substr(title, 1, $field) AS title, substr(subtitle, 1, $field) AS subtitle,
	substr(narrative, 1, $field) AS narrative, substr(text, 1, $field) AS text,
	CASE WHEN length(facts) <= $list THEN facts END AS facts, CASE WHEN length(concepts) <= $list THEN concepts END AS concepts,
	CASE WHEN length(files_modified) <= $list THEN files_modified END AS files_modified, CASE WHEN length(files_read) <= $list THEN files_read END AS files_read
	FROM observations WHERE id IN (SELECT value FROM json_each($ids))`;

const SUMMARY_CONTENT = `SELECT id, substr(request, 1, $field) AS request, substr(investigated, 1, $field) AS investigated,
	substr(learned, 1, $field) AS learned, substr(completed, 1, $field) AS completed, substr(next_steps, 1, $field) AS next_steps,
	substr(notes, 1, $field) AS notes
	FROM session_summaries WHERE id IN (SELECT value FROM json_each($ids))`;

interface FeedQueries {
	maxId: string;
	headsAfter: string;
	headsByIds: string;
	content: string;
}

const QUERIES: Readonly<Record<FeedName, FeedQueries>> = {
	observations: {
		maxId: "SELECT COALESCE(MAX(id), 0) AS id FROM observations",
		headsAfter: OBSERVATION_HEADS + " WHERE t.id > ? ORDER BY t.id LIMIT ?",
		headsByIds: OBSERVATION_HEADS + " WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id",
		content: OBSERVATION_CONTENT,
	},
	summaries: {
		maxId: "SELECT COALESCE(MAX(id), 0) AS id FROM session_summaries",
		headsAfter: SUMMARY_HEADS + " WHERE t.id > ? ORDER BY t.id LIMIT ?",
		headsByIds: SUMMARY_HEADS + " WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id",
		content: SUMMARY_CONTENT,
	},
};

/** One row's routing columns: enough to decide whether its text may be read at all. */
export interface RowHead {
	id: number;
	/** claude-mem's revision counter for a summary, `1` until it is edited in place. Always `1` for an observation. */
	rev: string;
	/** The columns above under the names `parseRow` takes, the text columns not yet filled in. */
	record: Readonly<Record<string, unknown>>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const records = (rows: unknown[]): Record<string, unknown>[] => rows.filter(isRecord);

function toHeads(rows: unknown[]): RowHead[] {
	const heads: RowHead[] = [];
	for (const record of records(rows)) {
		const { id, rev } = record;
		if (typeof id === "number" && Number.isSafeInteger(id) && id > 0) heads.push({ id, rev: typeof rev === "string" ? rev : "1", record });
	}
	return heads;
}

export class ClaudeMemDb {
	private constructor(private readonly db: Database) {}

	/** Opens the database read-only, or throws saying why it cannot be read. */
	static open(path: string): ClaudeMemDb {
		const db = new Database(path, { readonly: true });
		try {
			db.run("PRAGMA busy_timeout = 5000");
			for (const [table, columns] of Object.entries(REQUIRED)) {
				const present = new Set(records(db.query("SELECT name FROM pragma_table_info(?)").all(table)).map((column) => column["name"]));
				const missing = columns.find((column) => !present.has(column));
				if (missing !== undefined) throw new Error(`claude-mem's database has no column ${table}.${missing}; this collector needs a current claude-mem`);
			}
		} catch (cause) {
			db.close();
			throw cause;
		}
		return new ClaudeMemDb(db);
	}

	close(): void {
		this.db.close();
	}

	/** Runs `read` against one snapshot, so what claude-mem changes meanwhile cannot fall between two of its queries. */
	snapshot<T>(read: () => T): T {
		return this.db.transaction(read)();
	}

	/** Which database this is: when claude-mem created it. A reinstall changes it, and row ids start over. */
	identity(): string {
		const [first] = records(this.db.query("SELECT applied_at FROM schema_versions ORDER BY id LIMIT 1").all());
		const applied = first?.["applied_at"];
		if (typeof applied !== "string" || applied === "") throw new Error("claude-mem's database has no schema history; has its worker run yet?");
		return applied;
	}

	maxId(feed: FeedName): number {
		const [row] = records(this.db.query(QUERIES[feed].maxId).all());
		const id = row?.["id"];
		return typeof id === "number" && Number.isSafeInteger(id) ? id : 0;
	}

	/** The next rows after `cursor`, lowest id first. */
	headsAfter(feed: FeedName, cursor: number, limit: number): RowHead[] {
		return toHeads(this.db.query(QUERIES[feed].headsAfter).all(cursor, limit));
	}

	/** The rows with these ids that still exist, lowest id first. */
	headsByIds(feed: FeedName, ids: readonly number[]): RowHead[] {
		if (ids.length === 0) return [];
		return toHeads(this.db.query(QUERIES[feed].headsByIds).all(JSON.stringify(ids)));
	}

	/**
	 * The revision of every summary up to `upTo` that claude-mem has edited in place: it grows a session's summary
	 * at each stop. It writes an observation once; a later revision of one is its own upkeep, not something new.
	 */
	editedRevisions(upTo: number): Map<number, string> {
		const rows = records(this.db.query("SELECT id, CAST(sync_rev AS TEXT) AS rev FROM session_summaries WHERE id <= ? AND CAST(sync_rev AS TEXT) <> '1' ORDER BY id").all(upTo));
		const revisions = new Map<number, string>();
		for (const { id, rev } of rows) if (typeof id === "number" && typeof rev === "string") revisions.set(id, rev);
		return revisions;
	}

	/** The text columns of these rows, by id. Ask only for rows that may be forwarded. */
	content(feed: FeedName, ids: readonly number[]): Map<number, Record<string, unknown>> {
		const found = new Map<number, Record<string, unknown>>();
		if (ids.length === 0) return found;
		const rows = records(this.db.query(QUERIES[feed].content).all({ $ids: JSON.stringify(ids), $field: MAX_FIELD_CHARS, ...(feed === "observations" ? { $list: MAX_LIST_JSON_CHARS } : {}) }));
		for (const row of rows) if (typeof row["id"] === "number") found.set(row["id"], row);
		return found;
	}

	/**
	 * Whether any observation of this session, however old, has a type that reads as `sensitive`. The test is the
	 * mapper's own, so both layers agree on a disguised spelling; SQL's `lower` folds ASCII only. No text is read.
	 */
	hasSensitive(contentSessionId: string, memorySessionId: string): boolean {
		const types = records(
			this.db
				.query(
					`SELECT DISTINCT substr(type, 1, ${MAX_TYPE_CHARS + 1}) AS type FROM observations WHERE memory_session_id IN
						(SELECT memory_session_id FROM sdk_sessions WHERE content_session_id = ? UNION SELECT ?)`,
				)
				.all(contentSessionId, memorySessionId),
		);
		return types.some(({ type }) => typeof type === "string" && isSensitiveType(type));
	}
}
