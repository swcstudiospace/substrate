/** `tool_call_receipts` as the lakehouse holds it (CF-LAKEHOUSE-02, -03, -09): one row per receipt, read the same way from both sides. */
import type { SQL } from "bun";
import { createHash } from "node:crypto";
import { canonicalJson } from "../../../event.ts";
import type { Column, ColumnType, Row } from "../../../planes/iceberg-format.ts";
import type { IcebergTable } from "../../../planes/iceberg-schema.ts";
import type { Lakehouse } from "../../../planes/iceberg.ts";

const columns = (...defs: (readonly [name: string, type: ColumnType, optional?: "optional"])[]): Column[] => defs.map(([name, type, optional], i) => ({ id: i + 1, name, type, required: optional === undefined }));

export const TOOL_RECEIPTS: IcebergTable = {
	name: "tool_receipts",
	columns: columns(
		["receipt_id", "string"],
		["call_id", "string"],
		["tool", "string"],
		["member", "string", "optional"],
		["outcome", "string"],
		["started_at", "timestamptz"],
		["duration_ms", "long"],
		["args_digest", "string"],
		["args_keys", "string"],
		["result_digest", "string", "optional"],
		["summary", "string", "optional"],
		["surface", "string"],
		["session_id", "string"],
		["repo", "string", "optional"],
		["graph_id", "string", "optional"],
		["node_id", "string", "optional"],
		["event_id", "string"],
		["event_hash", "string"],
	),
};

/** The most receipts one chunk-hour may hold; a larger one is refused rather than archived in part. */
export const MAX_CHUNK_ROWS = 20_000;
export const FAR_FUTURE = "9999-12-31T00:00:00.000Z";
export const EMPTY_DIGEST = createHash("sha256").digest("hex");

/** A source or lakehouse record in one spelling, so equal receipts hash equally wherever they were read. */
export function receiptRow(record: Readonly<Record<string, unknown>>): Row {
	const row: Record<string, string | number | null> = {};
	for (const column of TOOL_RECEIPTS.columns) {
		const value = record[column.name];
		if (value === null || value === undefined) row[column.name] = null;
		else if (column.type === "timestamptz") row[column.name] = new Date(value as string | Date).toISOString();
		else if (column.type === "long") row[column.name] = Math.round(Number(value));
		else row[column.name] = String(value);
	}
	return row;
}

const byId = (a: Row, b: Row): number => (String(a.receipt_id) < String(b.receipt_id) ? -1 : String(a.receipt_id) > String(b.receipt_id) ? 1 : 0);

export function rowsDigest(rows: readonly Row[]): string {
	const sha = createHash("sha256");
	for (const row of [...rows].sort(byId)) sha.update(`${canonicalJson(row)}\n`);
	return sha.digest("hex");
}

/** The receipts that started in `[start, end)` and were recorded in `(after, upTo]`, ordered by id. */
export async function sourceReceipts(sql: SQL, window: { start: string; end: string; after: string; upTo: string }): Promise<Row[]> {
	const found = (await sql`
		select receipt_id, call_id, tool, member, outcome, started_at, duration_ms, args_digest, to_jsonb(args_keys)::text as args_keys,
			result_digest, summary, surface, session_id, repo, graph_id, node_id, event_id, event_hash
		from tool_call_receipts
		where started_at >= ${window.start}::timestamptz and started_at < ${window.end}::timestamptz
			and recorded_at > ${window.after}::timestamptz and recorded_at <= ${window.upTo}::timestamptz
		order by receipt_id limit ${MAX_CHUNK_ROWS + 1}`) as Record<string, unknown>[];
	if (found.length > MAX_CHUNK_ROWS) throw new RangeError("the chunk holds more receipts than one batch archives");
	return found.map(receiptRow);
}

/** The current snapshot's receipts that started in `[start, end)`. */
export async function archivedReceipts(lake: Lakehouse, start: string, end: string): Promise<Row[]> {
	const found: Row[] = [];
	for await (const rows of lake.batches(TOOL_RECEIPTS)) {
		for (const raw of rows) {
			const row = receiptRow(raw);
			const at = String(row.started_at);
			if (at >= start && at < end) found.push(row);
		}
	}
	return found;
}

/** True when the lakehouse holds each of `source` exactly once and unchanged. */
export function holdsExactly(archived: readonly Row[], source: readonly Row[]): boolean {
	const ids = new Set(source.map((row) => row.receipt_id));
	const held = archived.filter((row) => ids.has(row.receipt_id ?? null));
	return held.length === source.length && rowsDigest(held) === rowsDigest(source);
}
