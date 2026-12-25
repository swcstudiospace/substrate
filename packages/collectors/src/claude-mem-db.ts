/**
 * Read-only access to claude-mem's own SQLite database (`~/.claude-mem/claude-mem.db`).
 *
 * The collector reads the file instead of the worker's HTTP API, so there is no port to impersonate and no token
 * to send. The price is a dependency on claude-mem's tables: `open` checks every column used here and refuses a
 * database that lacks one. Nothing is ever written. Text columns are cut in SQL, so an oversized row never
 * reaches this process whole.
 */
import { Database } from "bun:sqlite";
import { type FeedName, LIST_COLUMNS, MAX_FIELD_CHARS, MAX_LIST_JSON_CHARS, TEXT_COLUMNS } from "./claude-mem-map.ts";

const TABLES: Readonly<Record<FeedName, string>> = { observations: "observations", summaries: "session_summaries" };
const BUSY_TIMEOUT_MS = 5_000;
/** Longest project, platform, type or session name read. */
const MAX_NAME_CHARS = 500;

/** Every column this module reads, per table. */
const REQUIRED: Readonly<Record<string, readonly string[]>> = {
	observations: ["id", "memory_session_id", "project", "merged_into_project", "type", "branch", "created_at_epoch", ...TEXT_COLUMNS.observations, ...LIST_COLUMNS.observations],
	session_summaries: ["id", "memory_session_id", "project", "merged_into_project", "branch", "created_at_epoch", "sync_rev", ...TEXT_COLUMNS.summaries, ...LIST_COLUMNS.summaries],
	sdk_sessions: ["memory_session_id", "content_session_id", "platform_source"],
	schema_versions: ["id", "applied_at"],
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
			db.run(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
			for (const [table, columns] of Object.entries(REQUIRED)) {
				const present = new Set(records(db.query(`PRAGMA table_info(${table})`).all()).map((column) => column["name"]));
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

	/** Which database this is: when claude-mem created it. A reinstall changes it, and row ids start over. */
	identity(): string {
		const [first] = records(this.db.query("SELECT applied_at FROM schema_versions ORDER BY id LIMIT 1").all());
		const applied = first?.["applied_at"];
		if (typeof applied !== "string" || applied === "") throw new Error("claude-mem's database has no schema history; has its worker run yet?");
		return applied;
	}

	maxId(feed: FeedName): number {
		const [row] = records(this.db.query(`SELECT COALESCE(MAX(id), 0) AS id FROM ${TABLES[feed]}`).all());
		const id = row?.["id"];
		return typeof id === "number" && Number.isSafeInteger(id) ? id : 0;
	}

	/** The next rows after `cursor`, lowest id first. */
	headsAfter(feed: FeedName, cursor: number, limit: number): RowHead[] {
		return toHeads(this.db.query(`${this.headSelect(feed)} WHERE t.id > ? ORDER BY t.id LIMIT ?`).all(cursor, limit));
	}

	/** The rows with these ids that still exist, lowest id first. */
	headsByIds(feed: FeedName, ids: readonly number[]): RowHead[] {
		if (ids.length === 0) return [];
		return toHeads(this.db.query(`${this.headSelect(feed)} WHERE t.id IN (SELECT value FROM json_each(?)) ORDER BY t.id`).all(JSON.stringify(ids)));
	}

	/**
	 * The revision of every summary up to `upTo` that claude-mem has edited in place: it grows a session's summary
	 * at each stop. It writes an observation once; a later revision of one is its own upkeep, not something new.
	 */
	editedRevisions(upTo: number): Map<number, string> {
		const rows = records(this.db.query(`SELECT id, CAST(sync_rev AS TEXT) AS rev FROM ${TABLES.summaries} WHERE id <= ? AND sync_rev <> '1' ORDER BY id`).all(upTo));
		const revisions = new Map<number, string>();
		for (const { id, rev } of rows) if (typeof id === "number" && typeof rev === "string") revisions.set(id, rev);
		return revisions;
	}

	/** The text columns of these rows, by id. Ask only for rows that may be forwarded. */
	content(feed: FeedName, ids: readonly number[]): Map<number, Record<string, unknown>> {
		const found = new Map<number, Record<string, unknown>>();
		if (ids.length === 0) return found;
		const columns = [
			...TEXT_COLUMNS[feed].map((name) => `substr(${name}, 1, ${MAX_FIELD_CHARS}) AS ${name}`),
			// A list cut in the middle would no longer parse, so an oversized one is dropped whole.
			...LIST_COLUMNS[feed].map((name) => `CASE WHEN length(${name}) <= ${MAX_LIST_JSON_CHARS} THEN ${name} END AS ${name}`),
		];
		const rows = records(this.db.query(`SELECT id, ${columns.join(", ")} FROM ${TABLES[feed]} WHERE id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(ids)));
		for (const row of rows) if (typeof row["id"] === "number") found.set(row["id"], row);
		return found;
	}

	/** Whether any observation of this session, however old, is marked `sensitive`. No text is read. */
	hasSensitive(contentSessionId: string, memorySessionId: string): boolean {
		const found = this.db
			.query(
				`SELECT 1 AS found FROM observations WHERE lower(trim(type)) = 'sensitive' AND memory_session_id IN
					(SELECT memory_session_id FROM sdk_sessions WHERE content_session_id = ? UNION SELECT ?) LIMIT 1`,
			)
			.all(contentSessionId, memorySessionId);
		return found.length > 0;
	}

	private headSelect(feed: FeedName): string {
		const name = (column: string): string => `substr(${column}, 1, ${MAX_NAME_CHARS})`;
		const [type, rev] = feed === "observations" ? [name("t.type"), "'1'"] : ["'summary'", "CAST(t.sync_rev AS TEXT)"];
		return `SELECT t.id AS id, ${rev} AS rev, t.created_at_epoch AS created_at_epoch,
			${name("t.project")} AS project, ${name("t.merged_into_project")} AS merged_into_project, ${name("t.branch")} AS branch, ${type} AS type,
			${name("t.memory_session_id")} AS memory_session_id, ${name("s.content_session_id")} AS content_session_id, ${name("s.platform_source")} AS platform_source
			FROM ${TABLES[feed]} t LEFT JOIN sdk_sessions s ON s.memory_session_id = t.memory_session_id`;
	}
}
