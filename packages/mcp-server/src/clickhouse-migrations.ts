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

/** Splits on commas outside parentheses, brackets and quoted text, so any following ALTER clause is counted whatever its verb. */
const splitTopLevel = (s: string): string[] => {
	const out: string[] = [];
	let depth = 0;
	let quote: string | null = null;
	let start = 0;
	for (let i = 0; i < s.length; i++) {
		const ch = s[i] as string;
		if (quote !== null) {
			if (ch === "\\" && quote !== "`") i++;
			else if (ch === quote && s[i + 1] === quote) i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === "'" || ch === '"' || ch === "`") quote = ch;
		else if (ch === "(" || ch === "[") depth++;
		else if (ch === ")" || ch === "]") depth = Math.max(0, depth - 1);
		else if (ch === "," && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
	}
	out.push(s.slice(start));
	return out;
};

const alterClauses = (s: string): string[] => {
	// The table token stops at a comma, and empty clauses are kept, so a leading or trailing comma is a clause of its own and is counted (and later refused) rather than swallowing the next clause.
	const prefix = /^ALTER\s+TABLE\s+[^\s,]+\s*/i.exec(s);
	if (!prefix) return [];
	return splitTopLevel(s.slice(prefix[0].length)).map((c) => c.trim());
};

/** Parses an ADD/DROP clause's object kind and name; the kind defaults to COLUMN only when no object keyword is present. */
const parseClause = (clause: string): { action: string; kind: string; name: string } | null => {
	const m = /^(ADD|DROP)\b\s+(.+)$/is.exec(clause.trim());
	if (!m) return null;
	let rest = (m[2] as string).trim();
	const kindMatch = /^(COLUMN|INDEX|PROJECTION|CONSTRAINT)\b\s*/i.exec(rest);
	const kind = kindMatch ? (kindMatch[1] as string).toUpperCase() : "COLUMN";
	if (kindMatch) rest = rest.slice(kindMatch[0].length).trim();
	const nameMatch = /^(?:IF\s+(?:NOT\s+EXISTS|EXISTS)\s+)?(`[^`]+`|"[^"]+"|[A-Za-z0-9_]+)/i.exec(rest);
	if (!nameMatch) return null;
	return { action: (m[1] as string).toUpperCase(), kind, name: (nameMatch[1] as string).replace(/^[`"]|[`"]$/g, "") };
};

const objectsOf = (s: string, action: string, kind: string): string[] => alterClauses(s).flatMap((c) => { const p = parseClause(c); return p !== null && p.action === action && p.kind === kind ? [p.name] : []; });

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
		if (phase === "expand" && up.some((s) => !/^CREATE TABLE\b/i.test(s) && !(/^ALTER\b/i.test(s) && alterClauses(s).length === 1 && parseClause(alterClauses(s)[0] as string)?.action === "ADD"))) return `${id}: an expand may only add`;
		const alterClauseCount = (s: string): number => /^ALTER\b/i.test(s) ? Math.max(1, alterClauses(s).length) : 1;
		if ([...up, ...down].some((s) => alterClauseCount(s) > 1)) return `${id}: one clause per ALTER statement`;
		if ([...up, ...down].some((s) => alterClauses(s).some((c) => parseClause(c) === null))) return `${id}: an ALTER statement must add or drop a column, index, projection or constraint`;
		// A CREATE TABLE IF NOT EXISTS silently shadows a pre-existing table and its DROP down would destroy it and its data; an expand CREATE must fail loudly on a pre-existing table, and its down must be a plain DROP.
		if (phase === "expand" && up.some((s) => /^CREATE TABLE IF NOT EXISTS\b/i.test(s))) return `${id}: an expand CREATE TABLE must not use IF NOT EXISTS (a pre-existing table would be shadowed and its down would destroy it)`;
		if (up.some((s) => /^CREATE TABLE\b/i.test(s)) && down.some((s) => /^DROP TABLE IF EXISTS\b/i.test(s))) return `${id}: a created table's down must be a plain DROP TABLE, not DROP TABLE IF EXISTS`;
		// A contract's down must be the column-level inverse of its up, and it may not drop a table an earlier migration created: no down can restore such a table byte for byte.
		const columnsOf = (s: string, action: "ADD" | "DROP"): string[] => objectsOf(s, action, "COLUMN");
		const indexesOf = (s: string, action: "ADD" | "DROP"): string[] => objectsOf(s, action, "INDEX");
		const projectionsOf = (s: string, action: "ADD" | "DROP"): string[] => objectsOf(s, action, "PROJECTION");
		const constraintsOf = (s: string, action: "ADD" | "DROP"): string[] => objectsOf(s, action, "CONSTRAINT");
		for (const s of up) {
			const target = TARGET.exec(s)?.[1];
			if (phase === "contract" && /^DROP TABLE\b/i.test(s) && target !== undefined && createdEarlier.has(target)) return `${id}: a contract may not drop a table an earlier migration created`;
			for (const dropped of columnsOf(s, "DROP")) if (!down.some((d) => TARGET.exec(d)?.[1] === target && columnsOf(d, "ADD").includes(dropped))) return `${id}: a dropped column must be re-added by the down`;
			for (const added of columnsOf(s, "ADD")) if (!down.some((d) => TARGET.exec(d)?.[1] === target && columnsOf(d, "DROP").includes(added))) return `${id}: an added column must be dropped by the down`;
			if (/^CREATE TABLE\b/i.test(s) && !down.some((d) => /^DROP TABLE\b/i.test(d) && TARGET.exec(d)?.[1] === target)) return `${id}: a created table must be dropped by the down`;
			if (/^DROP TABLE\b/i.test(s) && !down.some((d) => /^CREATE TABLE\b/i.test(d) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped table must be re-created by the down`;
			for (const addedIndex of indexesOf(s, "ADD")) if (!down.some((d) => indexesOf(d, "DROP").includes(addedIndex) && TARGET.exec(d)?.[1] === target)) return `${id}: an added index must be dropped by the down`;
			for (const droppedIndex of indexesOf(s, "DROP")) if (!down.some((d) => indexesOf(d, "ADD").includes(droppedIndex) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped index must be re-added by the down`;
			for (const addedProjection of projectionsOf(s, "ADD")) if (!down.some((d) => projectionsOf(d, "DROP").includes(addedProjection) && TARGET.exec(d)?.[1] === target)) return `${id}: an added projection must be dropped by the down`;
			for (const droppedProjection of projectionsOf(s, "DROP")) if (!down.some((d) => projectionsOf(d, "ADD").includes(droppedProjection) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped projection must be re-added by the down`;
			for (const addedConstraint of constraintsOf(s, "ADD")) if (!down.some((d) => constraintsOf(d, "DROP").includes(addedConstraint) && TARGET.exec(d)?.[1] === target)) return `${id}: an added constraint must be dropped by the down`;
			for (const droppedConstraint of constraintsOf(s, "DROP")) if (!down.some((d) => constraintsOf(d, "ADD").includes(droppedConstraint) && TARGET.exec(d)?.[1] === target)) return `${id}: a dropped constraint must be re-added by the down`;
		}
		for (const d of down) {
			const target = TARGET.exec(d)?.[1];
			if (/^DROP TABLE\b/i.test(d)) { if (!up.some((s) => /^CREATE TABLE\b/i.test(s) && TARGET.exec(s)?.[1] === target)) return `${id}: a down statement must undo its up statement`; continue; }
			if (/^CREATE TABLE\b/i.test(d)) { if (!up.some((s) => /^DROP TABLE\b/i.test(s) && TARGET.exec(s)?.[1] === target)) return `${id}: a down statement must undo its up statement`; continue; }
			const clauses: boolean[] = [];
			for (const droppedIndex of indexesOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && indexesOf(s, "ADD").includes(droppedIndex)));
			for (const addedIndex of indexesOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && indexesOf(s, "DROP").includes(addedIndex)));
			for (const droppedProjection of projectionsOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && projectionsOf(s, "ADD").includes(droppedProjection)));
			for (const addedProjection of projectionsOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && projectionsOf(s, "DROP").includes(addedProjection)));
			for (const droppedConstraint of constraintsOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && constraintsOf(s, "ADD").includes(droppedConstraint)));
			for (const addedConstraint of constraintsOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && constraintsOf(s, "DROP").includes(addedConstraint)));
			for (const droppedColumn of columnsOf(d, "DROP")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && columnsOf(s, "ADD").includes(droppedColumn)));
			for (const addedColumn of columnsOf(d, "ADD")) clauses.push(up.some((s) => TARGET.exec(s)?.[1] === target && columnsOf(s, "DROP").includes(addedColumn)));
			if (clauses.length === 0 || clauses.some((ok) => !ok)) return `${id}: a down statement must undo its up statement`;
		}
		// An expand CREATE must name a new table, not recreate one an earlier migration (or an earlier statement of this one) made (whose down would destroy data).
		for (const s of up) { const target = TARGET.exec(s)?.[1]; if (/^CREATE TABLE\b/i.test(s) && target !== undefined) { if (phase === "expand" && createdEarlier.has(target)) return `${id}: an expand may only add a new table`; createdEarlier.add(target); } }
	}
	return null;
}
