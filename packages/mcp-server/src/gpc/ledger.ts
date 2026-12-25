/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step. The deployed Databend (v1.2.881) has no UNIQUE KEY table
 * option — its parser rejects the clause — so `append` dedups in one statement instead: its INSERT...SELECT
 * anti-join stores no candidate whose id is already present, the same guarantee on every table shape. Tables
 * an older build created with UNIQUE KEY (where a store accepted it) keep it — CREATE TABLE IF NOT EXISTS leaves
 * them alone — and there a refused INSERT settles through the re-SELECT below instead. Rows are never updated
 * or deleted, and the warehouse pruner does not know this table.
 */
import type { DatabendClient } from "../planes/databend.ts";
import { escapeDatabendString } from "../planes/databend.ts";
import type { GpcRecord } from "./machine.ts";

export const GPC_LEDGER_TABLE = "continuum_transitions";

export interface GpcHead {
	node_seq: number;
	state: string;
}

export type GpcStoreAnswer<T> = { ok: true; value: T } | { ok: false; reason: string };

export interface GpcLedger {
	ensure(): Promise<GpcStoreAnswer<void>>;
	/** Appends the records not yet stored and answers the ids of the new ones. */
	append(records: readonly GpcRecord[]): Promise<GpcStoreAnswer<string[]>>;
	/** `ensure: false` is the read-only form: it never creates the database or table, so a report cannot write. */
	heads(graphId: string, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>>;
}

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"] as const;

function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	return typeof value === "number" ? String(Math.trunc(value)) : `'${escapeDatabendString(value)}'`;
}

/** Epoch ms for a stored TIMESTAMP cell, whose text form ("2026-12-25 01:02:03.456") differs from the ISO literal written. */
function timestampMs(value: unknown): number | null {
	if (typeof value === "number") return value;
	if (typeof value !== "string" || value.trim() === "") return null;
	let text = value.trim();
	if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(text)) text = `${text.slice(0, 10)}T${text.slice(11)}`;
	if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)) text += "Z";
	const ms = Date.parse(text);
	return Number.isNaN(ms) ? null : ms;
}

export function createGpcLedger(client: Pick<DatabendClient, "query">, database: string | undefined, now: () => Date = () => new Date()): GpcLedger {
	const db = database !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : "substrate_warehouse";
	const table = `${db}.${GPC_LEDGER_TABLE}`;
	let ready = false;
	// Appends run one at a time in this process, so the SELECT-then-INSERT window cannot race itself; the
	// INSERT's anti-join below is what closes the same window against publishers in other processes.
	let appendTail: Promise<void> | null = null;
	const serialized = <T>(task: () => Promise<T>): Promise<T> => {
		// Going through .then turns a synchronous throw from task into a rejection, never a sync throw to the caller.
		const outcome = (appendTail ?? Promise.resolve()).then(task, task);
		const tail: Promise<void> = outcome.then(
			() => undefined,
			() => undefined,
		);
		appendTail = tail;
		// Release the chain once idle (only if no newer append has queued behind this tail) so a long-lived
		// ledger does not accumulate one promise link per append for the life of the process.
		void tail.then(() => {
			if (appendTail === tail) appendTail = null;
		});
		return outcome;
	};
	const run = async (sql: string): Promise<GpcStoreAnswer<Array<Record<string, unknown>>>> => {
		const answer = await client.query(sql);
		return answer.ok ? { ok: true, value: answer.rows as Array<Record<string, unknown>> } : { ok: false, reason: answer.reason };
	};
	const ensure = async (): Promise<GpcStoreAnswer<void>> => {
		if (ready) return { ok: true, value: undefined };
		for (const sql of [
			`CREATE DATABASE IF NOT EXISTS ${db}`,
			`CREATE TABLE IF NOT EXISTS ${table} (id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL) ENGINE = Fuse`,
			// Existing tables predate seq: add it (best effort — a store that refuses the alter keeps working, heads then fall back to at/key there).
			`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`,
		]) {
			const done = await run(sql);
			if (!done.ok) return done;
		}
		ready = true;
		return { ok: true, value: undefined };
	};
	return {
		ensure,
		append: (records) =>
			serialized(async () => {
			if (records.length === 0) return { ok: true, value: [] };
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
			// Known-ness is by id alone, across graphs, never filtered by this
			// call's graphs — an id stored under another graph is a collision for this graph, not a settled replay.
			const selectKnown = () => run(`SELECT id, graph_id, recorded_at FROM ${table} WHERE id IN (${records.map((record) => literal(record.id)).join(", ")})`);
			const stored = await selectKnown();
			if (!stored.ok) return stored;
			const knownGraph = new Map(stored.value.map((row) => [String(row["id"]), String(row["graph_id"])]));
			const seen = new Set<string>();
			const fresh: GpcRecord[] = [];
			for (const record of records) {
				if (seen.has(record.id)) {
					if (fresh.some((r) => r.id === record.id && r.graph_id !== record.graph_id)) return { ok: false, reason: `ledger id ${record.id} appears under two graphs in one append` };
					continue;
				}
				seen.add(record.id);
				const owner = knownGraph.get(record.id);
				if (owner === undefined) fresh.push(record);
				else if (owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
			}
			if (fresh.length === 0) return { ok: true, value: [] };
			const at = now().toISOString();
			const tuples = fresh.map((r) => `(${[r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at, r.seq ?? 0].map(literal).join(", ")})`);
			const projection = COLUMNS.map((column) => `CAST(candidate.${column} AS ${column === "recorded_at" ? "TIMESTAMP" : column === "node_seq" || column === "seq" ? "BIGINT" : "STRING"})`).join(", ");
			// One statement: a candidate whose id is already stored — a replay, or a racing publisher between the
			// SELECT above and this INSERT — is excluded by the anti-join itself, on a table with or without
			// UNIQUE KEY, so the window above cannot write a second row for an id.
			const written = await run(
				`INSERT INTO ${table} (${COLUMNS.join(", ")}) SELECT ${projection} FROM (VALUES ${tuples.join(", ")}) AS candidate (${COLUMNS.join(", ")}) WHERE NOT EXISTS (SELECT 1 FROM ${table} AS existing WHERE existing.id = candidate.id)`,
			);
			if (!written.ok) {
				// A peer publisher won the race and this INSERT was refused (a UNIQUE KEY table): settled only if every fresh id is now
				// stored under this record's own graph.
				const raced = await selectKnown();
				if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id && String(row["graph_id"]) === record.graph_id))) return { ok: true, value: [] };
				return written;
			}
			// Verify what landed: a successful INSERT no longer proves each fresh id is stored once, so a duplicate
			// or a cross-graph collision that raced the anti-join answers as a failure here (a retry then settles
			// through the SELECT above) instead of being claimed as newly appended. This call's rows carry this
			// append's recorded_at stamp (`at`); a fresh id stored under that stamp was written by this call, while
			// one stored earlier under the same graph was written by a racing peer the anti-join deferred to — claim
			// only the former, as the refused-INSERT path above claims none. A failed verification SELECT fails
			// closed rather than claiming unverified appends (a retry settles through the SELECT above).
			const raced = await selectKnown();
			if (!raced.ok) return { ok: false, reason: raced.reason };
			const storedCount = new Map<string, number>();
			const storedGraph = new Map<string, string>();
			const storedAt = new Map<string, number | null>();
			for (const row of raced.value) {
				const id = String(row["id"]);
				storedCount.set(id, (storedCount.get(id) ?? 0) + 1);
				storedGraph.set(id, String(row["graph_id"]));
				if (!storedAt.has(id)) storedAt.set(id, timestampMs(row["recorded_at"]));
			}
			for (const record of fresh) {
				const owner = storedGraph.get(record.id);
				if (owner !== undefined && owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
			}
			const duplicated = fresh.find((record) => (storedCount.get(record.id) ?? 0) > 1);
			if (duplicated !== undefined) return { ok: false, reason: `ledger id ${duplicated.id} was stored more than once` };
			if (fresh.some((record) => !storedCount.has(record.id))) return { ok: false, reason: "ledger insert did not store every fresh record" };
			const writtenAt = timestampMs(at);
			return { ok: true, value: fresh.filter((record) => storedAt.get(record.id) === writtenAt).map((record) => record.id) };
			}),
		async heads(graphId, options) {
			if (options?.ensure !== false) {
				const prepared = await ensure();
				if (!prepared.ok) return prepared;
			}
			// Head by writer time, not the stored node_seq: an inserted transition renumbers the fold, so a shifted
			// tail row keeps its old node_seq while inserted records carry fresh ones — (at, node_seq, id) then favours
			// the inserted middle over the true tail when their `at` ties. (at, source_key, id) follows writer order
			// (transition time, then the transition, then its step in the id) without trusting the stale seq; count(DISTINCT id)
			// dedupes a raced duplicate row for the same id on this node. Ids are globally unique by the append contract, so
			// per-node distinct equals the row count absent store corruption; the same id under two nodes would undercount both.
			const rows = await run(`SELECT node_id, count(DISTINCT id) AS node_seq, arg_max(to_state, tuple(seq, at, source_key, id)) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`);
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
