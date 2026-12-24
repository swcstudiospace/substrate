/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step. The table is created with UNIQUE KEY (id) so the store
 * itself refuses a second row for an id a racing publisher inserted, and `append`'s retry SELECT settles that
 * refusal. A store whose parser rejects UNIQUE KEY (deployed Databend v1.2.881) gets the plain-table fallback
 * in `ensure`, where `heads` dedups by id so a raced duplicate still cannot inflate node_seq. Rows are never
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
	/** `ensure: false` is the read-only form: it never creates the database or table, so a report cannot write. */
	heads(graphId: string, options?: { readonly ensure?: boolean }): Promise<GpcStoreAnswer<Map<string, GpcHead>>>;
}

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"] as const;

function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	return typeof value === "number" ? String(Math.trunc(value)) : `'${escapeDatabendString(value)}'`;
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
		const columns = "id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL";
		const created = await run(`CREATE DATABASE IF NOT EXISTS ${db}`);
		if (!created.ok) return created;
		// UNIQUE KEY (id) makes the store refuse a duplicate id, closing the SELECT-then-INSERT race in
		// `append`. A parser that rejects the clause falls back to the plain table; heads() dedups by id there.
		const unique = await run(`CREATE TABLE IF NOT EXISTS ${table} (${columns}, UNIQUE KEY (id)) ENGINE = Fuse`);
		if (!unique.ok) {
			const plain = await run(`CREATE TABLE IF NOT EXISTS ${table} (${columns}) ENGINE = Fuse`);
			if (!plain.ok) return plain;
		}
		// Existing tables predate seq: add it (best effort — a store that refuses the alter keeps working, heads then fall back to at/key there).
		const altered = await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`);
		if (!altered.ok) return altered;
		ready = true;
		return { ok: true, value: undefined };
	};
	return {
		ensure,
		async append(records) {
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
			const tuples = fresh.map((r) => `(${[r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at, r.seq ?? 0].map(literal).join(", ")})`);
			const written = await run(`INSERT INTO ${table} (${COLUMNS.join(", ")}) VALUES ${tuples.join(", ")}`);
			if (written.ok) return { ok: true, value: fresh.map((record) => record.id) };
			// A peer publisher won the race and this INSERT was refused: settled only if every fresh id is now
			// stored under this record's own graph.
			const raced = await selectKnown();
			if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id && String(row["graph_id"]) === record.graph_id))) return { ok: true, value: [] };
			return written;
		},
		async heads(graphId, options) {
			if (options?.ensure !== false) {
				const prepared = await ensure();
				if (!prepared.ok) return prepared;
			}
			// Head by writer time, not the stored node_seq: an inserted transition renumbers the fold, so a shifted
			// tail row keeps its old node_seq while inserted records carry fresh ones — (at, node_seq, id) then favours
			// the inserted middle over the true tail when their `at` ties. (at, source_key, id) follows writer order
			// (transition time, then the transition, then its step in the id) without trusting the stale seq; count(*) is the true sequence length.
			// DISTINCT id first: on a store without UNIQUE KEY a raced duplicate row must not inflate count(*).
			// Ordering is the multi-arg arg_max over (seq, at, source_key, id) — legacy seq is 0 (NOT NULL DEFAULT 0),
			// so ties fall through to at/source_key/id — not a tuple(...) comparison over mixed types.
			const rows = await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, seq, at, source_key, id) AS state FROM (SELECT DISTINCT id, node_id, to_state, at, source_key, seq FROM ${table} WHERE graph_id = ${literal(graphId)}) GROUP BY node_id`);
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
