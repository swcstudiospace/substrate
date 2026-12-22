/**
 * The lakehouse tables and the rule their schemas change by (v1.19 phase 130, XFD-13, XFD-14).
 *
 * `fixtures/iceberg-schemas.json` holds the released columns. `iceberg-schema.test.ts` fails when a table here is not that file, or an
 * additive step past it: old files stay readable and other engines keep their column ids. The writer applies the same rule to the
 * live table and refuses a mismatch (`iceberg.ts`).
 */
import type { Column, ColumnType } from "./iceberg-format.ts";
import { LEDGER_PERIODS_TABLE } from "./iceberg-ledger-periods.ts";

export interface IcebergTable {
	readonly name: string;
	readonly columns: readonly Column[];
}

const columns = (...defs: (readonly [name: string, type: ColumnType, optional?: "optional"])[]): Column[] => defs.map(([name, type, optional], i) => ({ id: i + 1, name, type, required: optional === undefined }));

/**
 * One row per ledger period. A day row (`grain` = `day`) is an archive manifest: `root` is its chain head, `event_count` its count, and
 * `archive_sha256` with `archived_at` complete it. An hour row (`grain` = `hour`) is an anchored hour (XFD-68): its Merkle root, the
 * devnet transaction and the verdict, with no archive columns.
 */
export const LEDGER_PERIODS: IcebergTable = {
	name: LEDGER_PERIODS_TABLE,
	columns: columns(["period_start", "timestamptz"], ["period_end", "timestamptz"], ["grain", "string"], ["root", "string"], ["event_count", "long"], ["tx_sig", "string", "optional"], ["cluster", "string", "optional"], ["verdict", "string", "optional"], ["archive_sha256", "string", "optional"], ["archived_at", "timestamptz", "optional"]),
};

/** The hash chain of the archived events: what `wh_v_ledger_chain` reads, and no summary or payload. */
export const LEDGER_EVENTS: IcebergTable = {
	name: "ledger_events",
	columns: columns(["session_id", "string"], ["ts", "timestamptz"], ["event_id", "string"], ["hash", "string"], ["prev", "string"]),
};

/** Recall telemetry, column for column the ClickHouse table (`recall-telemetry.ts`): a query hash and counts, never text. */
export const RECALL_EVENTS: IcebergTable = {
	name: "recall_events",
	columns: columns(["event_id", "string"], ["at", "timestamptz"], ["surface", "string"], ["query_hash", "string"], ["scope_kind", "string"], ["entries", "long"], ["derived", "long"], ["degraded", "long"], ["latency_ms", "long"], ["hybrid", "string"]),
};

export const ICEBERG_TABLES: readonly IcebergTable[] = [LEDGER_PERIODS, LEDGER_EVENTS, RECALL_EVENTS];

/**
 * Why `next` may not follow `released`, or null. A released column keeps its id, name, type and nullability; a new one is nullable and
 * takes an id never used before.
 */
export function schemaDiffProblem(released: readonly Column[], next: readonly Column[]): string | null {
	const byId = new Map(next.map((column) => [column.id, column]));
	if (byId.size !== next.length) return "two columns share an id";
	if (new Set(next.map((column) => column.name)).size !== next.length) return "two columns share a name";
	for (const old of released) {
		const now = byId.get(old.id);
		if (now === undefined) return `column ${old.name} (id ${old.id}) was dropped`;
		if (now.name !== old.name) return `column ${old.name} (id ${old.id}) was renamed or its id was reused`;
		if (now.type !== old.type) return `column ${old.name} was retyped from ${old.type} to ${now.type}`;
		if (now.required !== old.required) return `column ${old.name} changed between required and nullable`;
	}
	const highest = Math.max(0, ...released.map((column) => column.id));
	for (const added of next) {
		if (released.some((old) => old.id === added.id)) continue;
		if (added.id <= highest) return `column ${added.name} takes id ${added.id}, which is not past the last released id ${highest}`;
		if (added.required) return `column ${added.name} is new and must be nullable`;
	}
	return null;
}
