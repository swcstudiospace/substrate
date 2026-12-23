/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step, and `UNIQUE KEY (id)` makes the store itself enforce that — a
 * replay or a second publisher racing the SELECT below adds nothing (its INSERT is refused and the retry settles
 * through the SELECT). Rows are never updated or deleted, and the warehouse pruner does not know this table.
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

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at"] as const;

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
		for (const sql of [
			`CREATE DATABASE IF NOT EXISTS ${db}`,
			`CREATE TABLE IF NOT EXISTS ${table} (id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, UNIQUE KEY (id)) ENGINE = Fuse`,
		]) {
			const done = await run(sql);
			if (!done.ok) return done;
		}
		ready = true;
		return { ok: true, value: undefined };
	};
	return {
		ensure,
		async append(records) {
			if (records.length === 0) return { ok: true, value: [] };
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
			const graphs = [...new Set(records.map((record) => record.graph_id))];
			const stored = await run(`SELECT id FROM ${table} WHERE graph_id IN (${graphs.map(literal).join(", ")}) AND id IN (${records.map((record) => literal(record.id)).join(", ")})`);
			if (!stored.ok) return stored;
			const known = new Set(stored.value.map((row) => String(row["id"])));
			const fresh = records.filter((record) => !known.has(record.id));
			if (fresh.length === 0) return { ok: true, value: [] };
			const at = now().toISOString();
			const tuples = fresh.map((r) => `(${[r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at].map(literal).join(", ")})`);
			const written = await run(`INSERT INTO ${table} (${COLUMNS.join(", ")}) VALUES ${tuples.join(", ")}`);
			if (written.ok) return { ok: true, value: fresh.map((record) => record.id) };
			// A peer publisher won the race and the unique key refused ours: if every fresh id is now stored, the
			// append is settled (a replay adding nothing), not failed.
			const raced = await run(`SELECT id FROM ${table} WHERE graph_id IN (${graphs.map(literal).join(", ")}) AND id IN (${records.map((record) => literal(record.id)).join(", ")})`);
			if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id))) return { ok: true, value: [] };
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
			const rows = await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, at, source_key, id) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`);
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
