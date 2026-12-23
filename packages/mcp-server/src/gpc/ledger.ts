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

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq"] as const;

function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	if (typeof value === "number") {
		// seq/node_seq are BIGINT: refuse values Number cannot represent exactly instead of truncating/corrupting them.
		if (!Number.isSafeInteger(value)) throw new TypeError(`gpc ledger: non-safe integer ${value} cannot be written as BIGINT`);
		return String(value);
	}
	return `'${escapeDatabendString(value)}'`;
}

export function createGpcLedger(client: Pick<DatabendClient, "query">, database: string | undefined, now: () => Date = () => new Date()): GpcLedger {
	// Validated at construction (fallback constant on any mismatch), then quoted: every DDL/DML identifier below
	// is built only from this validated name and the hard-coded table constant, never from unchecked input.
	const db = database !== undefined && /^[A-Za-z_][A-Za-z0-9_]*$/.test(database) ? database : "substrate_warehouse";
	const quotedDb = `"${db}"`;
	const table = `${quotedDb}."${GPC_LEDGER_TABLE}"`;
	let ready = false;
	const run = async (sql: string): Promise<GpcStoreAnswer<Array<Record<string, unknown>>>> => {
		const answer = await client.query(sql);
		return answer.ok ? { ok: true, value: answer.rows as Array<Record<string, unknown>> } : { ok: false, reason: answer.reason };
	};
	let seqAvailable = false;
	const seqUnsupported = (reason: string): boolean => {
		const r = reason.toLowerCase();
		return r === "bad-response" || r.includes("seq") || r.includes("column") || r.includes("arg_max") || r.includes("unsupported");
	};
	const ensure = async (): Promise<GpcStoreAnswer<void>> => {
		if (ready) {
			if (seqAvailable) return { ok: true, value: undefined };
			const altered = await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`);
			if (altered.ok) seqAvailable = true;
			return { ok: true, value: undefined };
		}
		for (const sql of [
			`CREATE DATABASE IF NOT EXISTS ${db}`,
			`CREATE TABLE IF NOT EXISTS ${table} (id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL, UNIQUE KEY (id)) ENGINE = Fuse`,
		]) {
			const done = await run(sql);
			if (!done.ok) return done;
		}
		// Existing tables predate seq: add it (best effort — a store that refuses the alter keeps working, heads then fall back to at/key there).
		const altered = await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`);
		if (altered.ok) seqAvailable = true;
		ready = true;
		return { ok: true, value: undefined };
	};
	return {
		ensure,
		async append(records) {
			if (records.length === 0) return { ok: true, value: [] };
			for (const record of records) {
				if (!Number.isSafeInteger(record.seq) || !Number.isSafeInteger(record.node_seq)) return { ok: false, reason: `ledger record ${record.id} has a non-safe-integer seq/node_seq and cannot be written as BIGINT` };
			}
			const prepared = await ensure();
			if (!prepared.ok) return prepared;
			const CHUNK = 200;
			const seenGraph = new Map<string, string>();
			const added: string[] = [];
			for (let offset = 0; offset < records.length; offset += CHUNK) {
				const chunk = records.slice(offset, offset + CHUNK);
				const selectKnown = () => run(`SELECT id, graph_id FROM ${table} WHERE id IN (${chunk.map((record) => literal(record.id)).join(", ")})`);
				const stored = await selectKnown();
				if (!stored.ok) return stored;
				const knownGraph = new Map(stored.value.map((row) => [String(row["id"]), String(row["graph_id"])]));
				const fresh: GpcRecord[] = [];
				for (const record of chunk) {
					const prior = seenGraph.get(record.id);
					if (prior !== undefined) {
						if (prior !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} appears under two graphs in one append` };
						continue;
					}
					seenGraph.set(record.id, record.graph_id);
					const owner = knownGraph.get(record.id);
					if (owner === undefined) fresh.push(record);
					else if (owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
				}
				if (fresh.length === 0) continue;
				const at = now().toISOString();
				// Without seq (ALTER refused): insert the at/source_key fallback columns only, so append keeps working there.
				const insertFor = (withSeq: boolean) => {
					const columns = withSeq ? COLUMNS : COLUMNS.slice(0, -1);
					const tuples = fresh.map((r) => `(${[r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at, ...(withSeq ? [r.seq ?? 0] : [])].map(literal).join(", ")})`);
					return `INSERT INTO ${table} (${columns.join(", ")}) VALUES ${tuples.join(", ")}`;
				};
				let written = await run(insertFor(seqAvailable));
				if (!written.ok && seqAvailable && seqUnsupported(written.reason)) { seqAvailable = false; written = await run(insertFor(false)); }
				if (!written.ok) {
					const raced = await selectKnown();
					if (raced.ok && fresh.every((record) => raced.value.some((row) => String(row["id"]) === record.id && String(row["graph_id"]) === record.graph_id))) continue;
					return written;
				}
				added.push(...fresh.map((record) => record.id));
			}
			return { ok: true, value: added };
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
			// Per-call snapshot, never shared mutation: concurrent heads() calls cannot flap each other's arg_max form.
			const useSeq = seqAvailable;
			let rows = useSeq ? await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, seq, at, source_key, id) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`) : await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, at, source_key, id) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`);
			if (!rows.ok && useSeq && seqUnsupported(rows.reason)) {
				rows = await run(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, at, source_key, id) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`);
			}
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
