/**
 * ClickHouse schema migrations as reviewed statement pairs (XFD-64). The substrate never runs DDL: an operator applies a pair from
 * `docs/runbooks/clickhouse-telemetry.md`, and the plane client keeps its insert-only, single-SELECT guard whatever the schema is.
 *
 * Expand, then contract. An `expand` only adds, so the running release keeps working before and after it, and its `down` puts the
 * schema back byte for byte. A `contract` removes what no release reads any more and ships on its own, later.
 */
import { RECALL_EVENTS_DDL, RECALL_EVENTS_TABLE } from "./recall-telemetry.ts";
import { CLICKHOUSE_TABLE_PREFIX } from "./planes/clickhouse.ts";

export interface ClickHouseMigration {
	/** `NNNN-name`, ascending and never reused. */
	id: string;
	phase: "expand" | "contract";
	/** Statements in order. */
	up: readonly string[];
	/** Undoes `up`, in order. */
	down: readonly string[];
}

export const CLICKHOUSE_MIGRATIONS: readonly ClickHouseMigration[] = [{ id: "0001-recall-events", phase: "expand", up: [RECALL_EVENTS_DDL.replace(/CREATE TABLE IF NOT EXISTS/i, "CREATE TABLE")], down: [`DROP TABLE ${RECALL_EVENTS_TABLE}`] }];

const TARGET = new RegExp(`^(?:CREATE TABLE(?: IF NOT EXISTS)?|DROP TABLE(?: IF EXISTS)?|ALTER TABLE) (${CLICKHOUSE_TABLE_PREFIX}[a-z0-9_]+)\\b`, "i");
const EXPANDS = /^CREATE TABLE |^ALTER TABLE \S+ ADD (?:COLUMN|INDEX) /i;

/** The rule a migration list breaks, or null. Every statement names one `substrate_*` table, an `expand` only adds, and ids ascend. */
export function migrationProblem(migrations: readonly ClickHouseMigration[]): string | null {
	let previous = "";
	const createdEarlier = new Set<string>();
	for (const { id, phase, up, down } of migrations) {
		if (!/^\d{4}-[a-z0-9-]+$/.test(id) || id.slice(0, 4) <= previous) return `${id}: ids are NNNN-name and ascend`;
		previous = id.slice(0, 4);
		if (up.length === 0 || down.length === 0) return `${id}: needs both an up and a down`;
		for (const statement of [...up, ...down]) {
			if (!TARGET.test(statement) || statement.includes(";")) return `${id}: a statement must be one CREATE, ALTER or DROP TABLE on ${CLICKHOUSE_TABLE_PREFIX}*`;
		}
		const upTargets = new Set(up.map((s) => TARGET.exec(s)?.[1]));
		if (down.some((s) => !upTargets.has(TARGET.exec(s)?.[1]))) return `${id}: a down statement must name a table its up statement changed`;
		// One clause per ALTER, so an ADD cannot carry a DROP behind it.
		if (phase === "expand" && up.some((s) => !EXPANDS.test(s) || (/^ALTER\b/i.test(s) && ([...s.matchAll(/\bADD\s+(?:COLUMN|INDEX)\b/gi)].length !== 1 || /,\s*(?:DROP|MODIFY|RENAME|CLEAR|DELETE|UPDATE|ALTER)\b/i.test(s))))) return `${id}: an expand may only add`;
		const alterClauseCount = (s: string): number => /^ALTER\b/i.test(s) ? [...s.matchAll(/\b(?:ADD|DROP|MODIFY|RENAME|CLEAR)\s+(?:COLUMN|INDEX)\b|^ALTER TABLE \S+\s+(?:UPDATE|DELETE)\b|,\s*(?:ADD|DROP|MODIFY|RENAME|CLEAR|UPDATE|DELETE)\b/gi)].length : 1;
		if ([...up, ...down].some((s) => alterClauseCount(s) > 1)) return `${id}: one clause per ALTER statement`;
		// A CREATE TABLE IF NOT EXISTS silently shadows a pre-existing table and its DROP down would destroy it and its data; an expand CREATE must fail loudly on a pre-existing table, and its down must be a plain DROP.
		if (phase === "expand" && up.some((s) => /^CREATE TABLE IF NOT EXISTS\b/i.test(s))) return `${id}: an expand CREATE TABLE must not use IF NOT EXISTS (a pre-existing table would be shadowed and its down would destroy it)`;
		if (up.some((s) => /^CREATE TABLE\b/i.test(s)) && down.some((s) => /^DROP TABLE IF EXISTS\b/i.test(s))) return `${id}: a created table's down must be a plain DROP TABLE, not DROP TABLE IF EXISTS`;
		// A contract's down must be the column-level inverse of its up, and it may not drop a table an earlier migration created: no down can restore such a table byte for byte.
		const columnsOf = (s: string, action: "ADD" | "DROP"): string[] => [...s.matchAll(new RegExp(`(?:^ALTER TABLE \\S+\\s+|,\\s*)${action}\\s+(?:COLUMN\\s+)?(?:IF NOT EXISTS\\s+|IF EXISTS\\s+)?([A-Za-z0-9_]+)`, "gi"))].map((m) => m[1]).filter((name) => name.toUpperCase() !== "INDEX");
		const indexesOf = (s: string, action: "ADD" | "DROP"): string[] => [...s.matchAll(new RegExp(`(?:^ALTER TABLE \\S+\\s+|,\\s*)${action}\\s+INDEX\\s+(?:IF NOT EXISTS\\s+|IF EXISTS\\s+)?([A-Za-z0-9_]+)`, "gi"))].map((m) => m[1]);
		for (const s of up) {
			const target = TARGET.exec(s)?.[1];
			if (phase === "contract" && /^DROP TABLE\b/i.test(s) && target !== undefined && createdEarlier.has(target)) return `${id}: a contract may not drop a table an earlier migration created`;
			for (const dropped of columnsOf(s, "DROP")) if (!down.some((d) => TARGET.exec(d)?.[1] === target && columnsOf(d, "ADD").includes(dropped))) return `${id}: a dropped column must be re-added by the down`;
			for (const added of columnsOf(s, "ADD")) if (!down.some((d) => TARGET.exec(d)?.[1] === target && columnsOf(d, "DROP").includes(added))) return `${id}: an added column must be dropped by the down`;
			if (/^CREATE TABLE\b/i.test(s) && !down.some((d) => /^DROP TABLE\b/i.test(d) && TARGET.exec(d)?.[1] === target)) return `${id}: a created table must be dropped by the down`;
			if (/^DROP TABLE\b/i.test(s) && !down.some((d) => /^CREATE TABLE\b/i.test(d) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped table must be re-created by the down`;
			for (const addedIndex of indexesOf(s, "ADD")) if (!down.some((d) => indexesOf(d, "DROP").includes(addedIndex) && TARGET.exec(d)?.[1] === target)) return `${id}: an added index must be dropped by the down`;
			for (const droppedIndex of indexesOf(s, "DROP")) if (!down.some((d) => indexesOf(d, "ADD").includes(droppedIndex) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped index must be re-added by the down`;
		}
		for (const d of down) {
			const target = TARGET.exec(d)?.[1];
			if (/^DROP TABLE\b/i.test(d)) { if (!up.some((s) => /^CREATE TABLE\b/i.test(s) && TARGET.exec(s)?.[1] === target)) return `${id}: a down statement must undo its up statement`; continue; }
			if (/^CREATE TABLE\b/i.test(d)) { if (!up.some((s) => /^DROP TABLE\b/i.test(s) && TARGET.exec(s)?.[1] === target)) return `${id}: a down statement must undo its up statement`; continue; }
			const clauses: boolean[] = [];
			for (const droppedIndex of indexesOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && indexesOf(s, "ADD").includes(droppedIndex)));
			for (const addedIndex of indexesOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && indexesOf(s, "DROP").includes(addedIndex)));
			for (const droppedColumn of columnsOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && columnsOf(s, "ADD").includes(droppedColumn)));
			for (const addedColumn of columnsOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && columnsOf(s, "DROP").includes(addedColumn)));
			if (clauses.length === 0 || clauses.some((ok) => !ok)) return `${id}: a down statement must undo its up statement`;
		}
		// An expand CREATE must name a new table, not recreate one an earlier migration (or an earlier statement of this one) made (whose down would destroy data).
		for (const s of up) { const target = TARGET.exec(s)?.[1]; if (/^CREATE TABLE\b/i.test(s) && target !== undefined) { if (phase === "expand" && createdEarlier.has(target)) return `${id}: an expand may only add a new table`; createdEarlier.add(target); } }
	}
	return null;
}
