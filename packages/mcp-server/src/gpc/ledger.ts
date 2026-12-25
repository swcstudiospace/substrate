/**
 * The continuum ledger in Databend (ADR 0028: a required record, not a derived copy). One row per kernel edge, appended
 * once: a row's id is its transition's key and step. The deployed Databend (v1.2.881) has no UNIQUE KEY table
 * option — its parser rejects the clause — so `append` dedups in one statement instead: its INSERT...SELECT
 * anti-join stores no candidate whose id is already present, the same guarantee on every table shape. Tables
 * an older build created with UNIQUE KEY (where a store accepted it) keep it — CREATE TABLE IF NOT EXISTS leaves
 * them alone — and there a refused INSERT settles through the re-SELECT below instead. Rows are never updated
 * or deleted, and the warehouse pruner does not know this table.
 *
 * Each append stamps its rows with a random `append_token` and claims only rows bearing that token after its
 * INSERT — never a timestamp match, which a peer in the same millisecond, an empty/unparseable stamp, or a
 * server-local TIMESTAMP rendering would defeat. Without UNIQUE KEY two racing inserts can both pass the
 * anti-join snapshot, so a duplicate id may still physically land; append (pre-check and verification) and
 * heads then detect a duplicated id and fail closed instead of settling it or presenting wrong heads.
 */
import { randomUUID } from "node:crypto";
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

const COLUMNS = ["id", "graph_id", "node_id", "node_seq", "event", "from_state", "to_state", "origin", "evidence_ref", "at", "source_key", "recorded_at", "seq", "append_token"] as const;

function literal(value: string | number | null): string {
	if (value === null) return "NULL";
	return typeof value === "number" ? String(Math.trunc(value)) : `'${escapeDatabendString(value)}'`;
}

/** The first duplicate id in a stored-row set, if any id appears more than once (the Map keyed by id cannot hide it). */
function duplicatedId(rows: readonly { id: unknown }[]): string | null {
	const seen = new Set<string>();
	for (const row of rows) {
		const id = String(row.id);
		if (seen.has(id)) return id;
		seen.add(id);
	}
	return null;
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
			`CREATE TABLE IF NOT EXISTS ${table} (id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL, append_token STRING NULL) ENGINE = Fuse`,
			// Existing tables predate seq: add it (best effort — a store that refuses the alter keeps working, heads then fall back to at/key there).
			`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`,
			// Existing tables predate append_token: add it so verification can claim this call's rows by token, not by timestamp.
			`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS append_token STRING NULL`,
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
			const selectKnown = () => run(`SELECT id, graph_id, recorded_at, append_token FROM ${table} WHERE id IN (${records.map((record) => literal(record.id)).join(", ")})`);
			const stored = await selectKnown();
			if (!stored.ok) return stored;
			// A racing duplicate that landed after an earlier verification must fail closed here, not settle as a replay.
			const dupBefore = duplicatedId(stored.value);
			if (dupBefore !== null) return { ok: false, reason: `ledger id ${dupBefore} was stored more than once` };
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
			const token = randomUUID();
			const tuples = fresh.map((r) => `(${[r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at, r.seq ?? 0, token].map(literal).join(", ")})`);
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
			// through the SELECT above) instead of being claimed as newly appended. Claim only rows bearing this
			// call's random append_token: a peer's row in the same millisecond, with an empty/unparseable stamp, or
			// rendered in server-local time carries a different (or no) token and is settled, never claimed. A
			// failed verification SELECT fails closed rather than claiming unverified appends (a retry settles above).
			const raced = await selectKnown();
			if (!raced.ok) return { ok: false, reason: raced.reason };
			const dupAfter = duplicatedId(raced.value);
			if (dupAfter !== null) return { ok: false, reason: `ledger id ${dupAfter} was stored more than once` };
			const storedGraph = new Map<string, string>();
			const storedToken = new Map<string, string>();
			for (const row of raced.value) {
				const id = String(row["id"]);
				storedGraph.set(id, String(row["graph_id"]));
				storedToken.set(id, row["append_token"] === null || row["append_token"] === undefined ? "" : String(row["append_token"]));
			}
			for (const record of fresh) {
				const owner = storedGraph.get(record.id);
				if (owner !== undefined && owner !== record.graph_id) return { ok: false, reason: `ledger id ${record.id} is already stored under graph ${owner}` };
			}
			if (fresh.some((record) => !storedGraph.has(record.id))) return { ok: false, reason: "ledger insert did not store every fresh record" };
			return { ok: true, value: fresh.filter((record) => storedToken.get(record.id) === token).map((record) => record.id) };
			}),
		async heads(graphId, options) {
			if (options?.ensure !== false) {
				const prepared = await ensure();
				if (!prepared.ok) return prepared;
			}
			// A duplicated id (landed by racing inserts the anti-join could not exclude) would silently undercount
			// heads — count(DISTINCT id) per node hides a same-node dup and miscounts an id under two nodes/graphs —
			// so fail closed on any id stored more than once, globally, instead of presenting wrong heads.
			const dups = await run(`SELECT id, count(*) AS n FROM ${table} GROUP BY id HAVING count(*) > 1`);
			if (!dups.ok) return dups;
			if (dups.value.length > 0) return { ok: false, reason: `ledger id ${String(dups.value[0]?.["id"])} was stored more than once` };
			// Head by writer time, not the stored node_seq: an inserted transition renumbers the fold, so a shifted
			// tail row keeps its old node_seq while inserted records carry fresh ones — (at, node_seq, id) then favours
			// the inserted middle over the true tail when their `at` ties. (at, source_key, id) follows writer order
			// (transition time, then the transition, then its step in the id) without trusting the stale seq.
			const rows = await run(`SELECT node_id, count(DISTINCT id) AS node_seq, arg_max(to_state, tuple(seq, at, source_key, id)) AS state FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY node_id`);
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
