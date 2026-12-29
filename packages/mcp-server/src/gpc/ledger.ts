/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step. The deployed Databend (v1.2.881) has no UNIQUE KEY table
 * option — its parser rejects the clause — so append-once is enforced here instead of by the store: appends
 * through one ledger instance are serialized (see `append` below), so the SELECT that checks known-ness and
 * the INSERT that follows it cannot interleave with another append from the same instance, and a failed
 * INSERT is settled by re-running that SELECT. The service builds exactly one ledger instance, so in the
 * deployed shape no two publishers can both pass the SELECT for the same id. Rows are never
 * updated or deleted, and the warehouse pruner does not know this table.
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
	/** Appends one node's whole fold behind a `SUPERSEDE` marker: from then on its head is read from the rows at or after the marker. */
	supersede(graphId: string, nodeId: string, records: readonly GpcRecord[]): Promise<GpcStoreAnswer<void>>;
	/** `ensure: false` is the read-only form: it never creates the database or table, so a report cannot write. */
	heads(graphId: string, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>>;
	/** The heads as of a transition instant: only rows whose own transition time (`at`) is at or before it count toward a node's head. Same read-only `ensure` rule. */
	headsAt(graphId: string, at: string, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>>;
}

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"] as const;

/** The event of the row that cuts a node's superseded history off from its head; never a kernel event. */
const SUPERSEDE = "SUPERSEDE";

function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	return typeof value === "number" ? String(Math.trunc(value)) : `'${escapeDatabendString(value)}'`;
}

function tuple(r: GpcRecord, id: string, recordedAt: string): string {
	return `(${[id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, recordedAt, r.seq ?? 0].map(literal).join(", ")})`;
}

export function createGpcLedger(client: Pick<DatabendClient, "query">, database: string | undefined, now: () => Date = () => new Date()): GpcLedger {
	const db = database !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : "substrate_warehouse";
	const table = `${db}.${GPC_LEDGER_TABLE}`;
	let ready = false;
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
	// Appends are serialized per ledger instance: without a store-enforced unique key, the
	// SELECT-then-INSERT in appendNow is append-once only if no second append can run its SELECT
	// between this append's SELECT and INSERT. Chaining the appends closes that window.
	let appendChain: Promise<unknown> = Promise.resolve();
	const appendNow = async (records: readonly GpcRecord[]): Promise<GpcStoreAnswer<string[]>> => {
			if (records.length === 0) return { ok: true, value: [] };
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
			// Known-ness is by id alone, across graphs, never filtered by this
			// call's graphs — an id stored under another graph is a collision for this graph, not a settled replay.
			const selectKnown = () => run(`SELECT id, graph_id FROM ${table} WHERE id IN (${records.map((record) => literal(record.id)).join(", ")})`);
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
			const tuples = fresh.map((r) => tuple(r, r.id, at));
			const written = await run(`INSERT INTO ${table} (${COLUMNS.join(", ")}) VALUES ${tuples.join(", ")}`);
			if (written.ok) return { ok: true, value: fresh.map((record) => record.id) };
			// A peer publisher won the race and this INSERT was refused: settled only if every fresh id is now
			// stored under this record's own graph.
			const raced = await selectKnown();
			if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id && String(row["graph_id"]) === record.graph_id))) return { ok: true, value: [] };
			return written;
	};
	const supersedeNow = async (graphId: string, nodeId: string, records: readonly GpcRecord[]): Promise<GpcStoreAnswer<void>> => {
		const prepared = await ensure();
		if (!prepared.ok) return prepared;
		const stored = records.length === 0 ? { ok: true as const, value: [] } : await run(`SELECT id, graph_id FROM ${table} WHERE id IN (${records.map((record) => literal(record.id)).join(", ")})`);
		if (!stored.ok) return stored;
		const known = new Set(stored.value.map((row) => String(row["id"])));
		const at = now().toISOString();
		const marker = `(${[`~supersede:${at}:${graphId}:${nodeId}`, graphId, nodeId, 0, SUPERSEDE, "", "", null, null, at, "", at, 0].map(literal).join(", ")})`;
		// A record already stored is appended again under its own id plus the stamp, so a later sync still finds the plain id.
		const tuples = [marker, ...records.map((r) => tuple(r, known.has(r.id) ? `${r.id}~${at}` : r.id, at))];
		const written = await run(`INSERT INTO ${table} (${COLUMNS.join(", ")}) VALUES ${tuples.join(", ")}`);
		return written.ok ? { ok: true, value: undefined } : written;
	};
	const chained = <T>(work: () => Promise<T>): Promise<T> => {
		const result = appendChain.then(work);
		appendChain = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	};
	/** The heads query behind `heads` and `headsAt`: a null bound is the present head; a bound counts only rows at or before it. */
	const headsQuery = async (graphId: string, atBound: string | null, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>> => {
		if (options?.ensure !== false) {
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
		}
		// Head by writer time, not the stored node_seq: an inserted transition renumbers the fold, so a shifted
		// tail row keeps its old node_seq while inserted records carry fresh ones — (at, node_seq, id) then favours
		// the inserted middle over the true tail when their `at` ties. (at, source_key, id) follows writer order
		// (transition time, then the transition, then its step in the id) without trusting the stale seq; count(*) is the true sequence length.
		const cuts = `SELECT node_id AS cut_node, max(recorded_at) AS cut FROM ${table} WHERE graph_id = ${literal(graphId)} AND event = '${SUPERSEDE}' GROUP BY node_id`;
		const rows = await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, tuple(seq, at, source_key, id)) AS state FROM ${table} LEFT JOIN (${cuts}) AS cuts ON cut_node = node_id WHERE graph_id = ${literal(graphId)} AND event <> '${SUPERSEDE}' AND (cut IS NULL OR recorded_at >= cut)${atBound === null ? "" : ` AND at <= ${literal(atBound)}`} GROUP BY node_id`);
		if (!rows.ok) return rows;
		return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
	};
	return {
		ensure,
		append: (records) => chained(() => appendNow(records)),
		supersede: (graphId, nodeId, records) => chained(() => supersedeNow(graphId, nodeId, records)),
		heads: (graphId, options) => headsQuery(graphId, null, options),
		headsAt: (graphId, at, options) => headsQuery(graphId, at, options),
	};
}
