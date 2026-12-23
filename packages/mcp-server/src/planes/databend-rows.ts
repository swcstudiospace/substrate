/**
 * How one source row becomes one Databend warehouse row (ADR 0016): the content hash, the escaping and the INSERT text.
 * Shared by the scheduled sync (`scripts/databend-sync.ts`) and the resumable backfill (v1.19 phase 132, XFD-39), so a row
 * either one writes carries the same `content_hash` and is a duplicate to the other. Pure.
 */
import { createHash } from "node:crypto";
import { redact } from "../redact.ts";

/** Cap applied to every body/text field read from a source, after redaction. */
export const BODY_CAP_CHARS = 20_000;
export const INSERT_BATCH_ROWS = 500;
export const EPOCH_ISO = "1970-01-01T00:00:00.000Z";
export const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type WarehouseValue = string | number | null;
export type WarehouseRow = { [column: string]: WarehouseValue };

/**
 * Escape a string for a Databend single-quoted literal: backslash first
 * (`\` -> `\\`), then quote by doubling (`'` -> `''`). Doubling the quote (not
 * `\'`) is safe whether or not the dialect honours backslash escapes, so an
 * already-escaped quote in the input cannot close the literal early.
 */
export function escapeSqlString(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/'/g, "''");
}

/**
 * Content hash for one warehouse row: sha256 hex over the row kind/table and
 * its identifying parts, NUL-joined so part boundaries cannot collide
 * (["ab","c"] and ["a","bc"] hash differently).
 */
export function contentHashOf(kind: string, parts: readonly string[]): string {
	const hash = createHash("sha256");
	hash.update(kind);
	for (const part of parts) hash.update(`\u0000${part}`);
	return hash.digest("hex");
}

/** True when `hash` is not already in the warehouse (or this run's inserts). */
export function shouldInsert(existing: ReadonlySet<string>, hash: string): boolean {
	return !existing.has(hash);
}

export function assertIdentifier(name: string, what: string): void {
	// Fixed phrase only: the offending name is operator config or store content and must not reach an error surface.
	if (!IDENTIFIER.test(name)) throw new Error(`invalid ${what} identifier`);
}

/** A table reference may be `table` or `database.table`; every part must be a bare identifier, quoted on the way out. */
export function qualifiedTable(table: string): string {
	const parts = table.split(".");
	if (parts.length < 1 || parts.length > 2) throw new Error("invalid table reference");
	for (const part of parts) assertIdentifier(part, "table");
	return parts.map((part) => `\`${part}\``).join(".");
}

function sqlValue(value: WarehouseValue): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error(`non-finite numeric value cannot be inserted: ${value}`);
		return String(value);
	}
	return `'${escapeSqlString(value)}'`;
}

/**
 * One batched INSERT statement for `rows`, columns in first-row key order.
 * Empty rows yield null (no statement). Throws on a bad identifier, a
 * non-finite number, or rows whose key sets differ — a warehouse write must
 * never guess which column a value belongs to.
 */
export function buildInsertSql(table: string, rows: readonly WarehouseRow[]): string | null {
	if (rows.length === 0) return null;
	const target = qualifiedTable(table);
	const columns = Object.keys(rows[0] as WarehouseRow);
	if (columns.length === 0) throw new Error("cannot insert a row with no columns");
	for (const column of columns) assertIdentifier(column, "column");
	const tuples: string[] = [];
	for (const row of rows) {
		const keys = Object.keys(row);
		if (keys.length !== columns.length || columns.some((column) => !(column in row))) {
			throw new Error(`row keys [${keys.join(",")}] do not match insert columns [${columns.join(",")}]`);
		}
		tuples.push(`(${columns.map((column) => sqlValue(row[column] as WarehouseValue)).join(", ")})`);
	}
	return `INSERT INTO ${target} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`;
}

/** `buildInsertSql` chunked to at most `batchSize` rows per statement. */
export function buildInsertSqlBatches(table: string, rows: readonly WarehouseRow[], batchSize = INSERT_BATCH_ROWS): string[] {
	if (!Number.isInteger(batchSize) || batchSize < 1) throw new Error(`invalid batch size: ${batchSize}`);
	const statements: string[] = [];
	for (let start = 0; start < rows.length; start += batchSize) {
		const statement = buildInsertSql(table, rows.slice(start, start + batchSize));
		if (statement !== null) statements.push(statement);
	}
	return statements;
}

/** Scrub first (so no secret fragment survives the cut), then cap the length. */
export function scrubCapped(text: string, cap = BODY_CAP_CHARS): string {
	return redact(text).slice(0, cap);
}

/** Any source timestamp (Date, epoch millis, numeric or ISO string) as an ISO instant; garbage falls back to the epoch. */
export function toIsoTimestamp(value: unknown): string {
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? EPOCH_ISO : value.toISOString();
	if (typeof value === "number" && Number.isFinite(value)) return new Date(value).toISOString();
	if (typeof value === "string") {
		const trimmed = value.trim();
		if (/^\d+(\.\d+)?$/.test(trimmed)) return new Date(Number(trimmed)).toISOString();
		const parsed = Date.parse(trimmed);
		if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
	}
	return EPOCH_ISO;
}

/**
 * One ledger event as a warehouse row. The session hash chain rides along:
 * `hash`/`prev` from the source row, empty when absent (a pre-chain row, or a
 * genesis prev). The payload is never read from the ledger, so it lands null.
 * The content hash keeps its original parts (event id, ts, kind, summary), so
 * rows already mirrored are not re-inserted by the new columns.
 */
export function eventWarehouseRow(row: WarehouseRow, ingestedAt: string): WarehouseRow {
	const eventId = String(row.id ?? "");
	const ts = toIsoTimestamp(row.ts);
	const kind = String(row.kind ?? "");
	const summary = scrubCapped(String(row.summary ?? ""));
	return {
		event_id: eventId,
		ts,
		kind,
		surface: String(row.surface ?? ""),
		repo: String(row.repo ?? ""),
		graph_id: String(row.graph_id ?? ""),
		summary,
		payload: null,
		session_id: String(row.session_id ?? ""),
		actor: String(row.actor ?? ""),
		hash: String(row.hash ?? ""),
		prev: String(row.prev ?? ""),
		content_hash: contentHashOf("wh_events", [eventId, ts, kind, summary]),
		ingested_at: ingestedAt,
	};
}
