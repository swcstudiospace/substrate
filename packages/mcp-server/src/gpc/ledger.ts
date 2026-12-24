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
	let ensurePromise: Promise<GpcStoreAnswer<void>> | null = null;
	// Whether the table carries seq: true after a successful ALTER, false when the ALTER was refused and the
	// columns probe found no seq (a legacy store), null when unknown (no ensure yet). A `false` is never
	// trusted forever: a peer may ALTER the column in later, so append/heads re-probe before using seq-less
	// shapes (see `currentHasSeq`), keeping instances converged instead of diverged on ordering.
	let hasSeq: boolean | null = null;
	let probeCounter = 0;
	// Owner prefix for probe tables, generated once per ledger instance: probe names are never guessed by a
	// peer instance, and no DROP runs against a name this instance did not create (see ensure).
	const probeOwner = (() => {
		const uuid = globalThis.crypto?.randomUUID?.().replace(/-/g, "") ?? "";
		return uuid || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
	})();
	const run = async (sql: string): Promise<GpcStoreAnswer<Array<Record<string, unknown>>>> => {
		const answer = await client.query(sql);
		return answer.ok ? { ok: true, value: answer.rows as Array<Record<string, unknown>> } : { ok: false, reason: answer.reason };
	};
	const probeHasSeq = () => run(`SELECT column_name FROM information_schema.columns WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)} AND column_name = ${literal("seq")}`);
	// Seq-ness for one append/heads: a cached `false` is re-probed first (a peer may have added seq since),
	// a failed re-probe keeps the last known `false` for this call only. `true`/unknown keep the with-seq
	// attempt, whose existing probe-guarded seq-less retry covers a stale/unknown shape.
	const currentHasSeq = async (): Promise<boolean> => {
		if (hasSeq !== false) return true;
		const probe = await probeHasSeq();
		if (probe.ok) hasSeq = probe.value.length > 0;
		return hasSeq !== false;
	};
	const ensureOnce = async (): Promise<GpcStoreAnswer<void>> => {
		const columns = "id STRING NOT NULL, graph_id STRING NOT NULL, node_id STRING NOT NULL, node_seq BIGINT NOT NULL, event STRING NOT NULL, from_state STRING NOT NULL, to_state STRING NOT NULL, origin STRING NULL, evidence_ref STRING NULL, at STRING NOT NULL, source_key STRING NOT NULL, recorded_at TIMESTAMP NOT NULL, seq BIGINT NOT NULL";
		const created = await run(`CREATE DATABASE IF NOT EXISTS ${db}`);
		if (!created.ok) return created;
		// UNIQUE KEY (id) makes the store refuse a duplicate id, closing the SELECT-then-INSERT race in
		// `append`. Only a proven parser rejection falls back to the plain table: the Databend client collapses
		// a Failed/query error (the v1.2.881 parser rejecting UNIQUE KEY) to `bad-response`, while auth and
		// transient failures keep their own reasons, and the client exposes no finer error detail. Two failed
		// `bad-response` creates therefore prove nothing on their own — they may both be transient. So parser
		// rejection is *proven* on throwaway probe tables before any downgrade: the UNIQUE create is retried
		// once (a transient failure then succeeds as UNIQUE); probes then use the *full* column list, so a
		// parser rejection that only bites at that scale/type is reproduced by the probe itself, and the
		// rejection must hold for two independent probe names while the plain probe succeeds on both (a
		// single transient blip collapsing to `bad-response` on one probe cannot prove it). If a UNIQUE
		// probe succeeds the failures were transient: the original error is returned and no plain table
		// (and no peer table accepted as-is) is substituted, so the next `ensure` retries fresh. A shared
		// failure — columns, engine, DDL permission — fails the plain probe too and the original error is
		// returned, never masked as ready. Probe names carry this instance's random owner prefix and are
		// never DROPed before CREATE, so a peer cannot pre-create/collide to force a downgrade; only a
		// probe this instance just created is dropped. Once proven, a peer-created table wins as-is; the
		// plain create otherwise runs, and its own failure returns the original UNIQUE error. (If a peer
		// creates a UNIQUE table between the existence check and that IF NOT EXISTS create, the create is
		// a no-op over a stronger table: both append paths settle its refusals by re-SELECT, so proceeding
		// is safe.)
		const uniqueSql = `CREATE TABLE IF NOT EXISTS ${table} (${columns}, UNIQUE KEY (id)) ENGINE = Fuse`;
		let unique = await run(uniqueSql);
		if (!unique.ok && unique.reason === "bad-response") unique = await run(uniqueSql);
		if (!unique.ok && unique.reason !== "bad-response") return unique;
		if (!unique.ok) {
			for (let round = 0; round < 2; round++) {
				const uniqProbe = `${db}.${GPC_LEDGER_TABLE}_unique_probe_${probeOwner}_${(++probeCounter).toString(36)}`;
				const probeUnique = await run(`CREATE TABLE ${uniqProbe} (${columns}, UNIQUE KEY (id)) ENGINE = Fuse`);
				await run(`DROP TABLE IF EXISTS ${uniqProbe}`);
				if (probeUnique.ok) return unique;
				if (probeUnique.reason !== "bad-response") return probeUnique;
				const plainProbe = `${db}.${GPC_LEDGER_TABLE}_unique_probe_${probeOwner}_${(++probeCounter).toString(36)}`;
				const probePlain = await run(`CREATE TABLE ${plainProbe} (${columns}) ENGINE = Fuse`);
				await run(`DROP TABLE IF EXISTS ${plainProbe}`);
				if (!probePlain.ok) return unique;
			}
			const existing = await run(`SELECT table_name FROM information_schema.tables WHERE table_schema = ${literal(db)} AND table_name = ${literal(GPC_LEDGER_TABLE)}`);
			if (!(existing.ok && existing.value.length > 0)) {
				const plain = await run(`CREATE TABLE IF NOT EXISTS ${table} (${columns}) ENGINE = Fuse`);
				if (!plain.ok) return unique;
			}
		}
		// Existing tables predate seq: add it. A refusal is not fatal — a legacy store that refuses the alter
		// stayed readable (and writable, seq-less) before seq existed, so ensure probes the columns and marks
		// the store ready seq-less (`hasSeq === false`): `append` then omits seq from its INSERT and `heads`
		// uses the seq-less ordering, instead of every read/write failing on a store that worked before.
		const altered = await run(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS seq BIGINT DEFAULT 0`);
		if (altered.ok) hasSeq = true;
		else {
			// An auth/unavailable ALTER failure is a persistent DDL problem, not legacy shape: propagate it
			// instead of marking ready seq-less/from-probe and hiding it until the next deploy.
			if (altered.reason !== "bad-response") return altered;
			const probe = await probeHasSeq();
			// A failed probe leaves seq-ness unknown: do not mark ready (append would name seq against a
			// possibly seq-less table and fail). Return the probe failure; the next ensure retries fresh.
			if (!probe.ok) return { ok: false, reason: probe.reason };
			hasSeq = probe.value.length > 0;
		}
		ready = true;
		return { ok: true, value: undefined };
	};
	// Concurrent ensure() calls share one in-flight run: without memoization each would race the
	// CREATE/probe DDL above and could overwrite hasSeq with conflicting values.
	const ensure = (): Promise<GpcStoreAnswer<void>> => {
		if (ready) return Promise.resolve({ ok: true, value: undefined });
		if (ensurePromise !== null) return ensurePromise;
		ensurePromise = (async () => {
			try {
				return await ensureOnce();
			} finally {
				ensurePromise = null;
			}
		})();
		return ensurePromise;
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
			// A legacy seq-less store (ALTER refused in ensure) has no seq column to name: omit it, as pre-seq appends did.
			const insertWithSeq = (withSeq: boolean) => {
				const insertColumns = withSeq ? COLUMNS : COLUMNS.slice(0, -1);
				const tuples = fresh.map((r) => {
					const values: Array<string | number | null> = [r.id, r.graph_id, r.node_id, r.node_seq, r.event, r.from_state, r.to_state, r.origin, r.evidence_ref, r.at, r.source_key, at];
					if (withSeq) values.push(r.seq ?? 0);
					return `(${values.map(literal).join(", ")})`;
				});
				return run(`INSERT INTO ${table} (${insertColumns.join(", ")}) VALUES ${tuples.join(", ")}`);
			};
			let written = await insertWithSeq(await currentHasSeq());
			if (!written.ok && written.reason === "bad-response" && hasSeq !== false) {
				// Seq-ness may be stale/unknown (e.g. the column is absent despite ensure): only retry
				// seq-less after probing information_schema.columns and finding no seq, mirroring heads.
				// The discovery is re-probed on the next call (currentHasSeq), never cached forever; and
				// if the seq-less retry itself fails (e.g. seq exists NOT NULL despite a lagging probe
				// returning empty) seq-ness is reset to unknown so the next call retries with-seq.
				const probe = await probeHasSeq();
				if (probe.ok && probe.value.length === 0) {
					hasSeq = false;
					written = await insertWithSeq(false);
					if (!written.ok) hasSeq = null;
				}
			}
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
			// Dedup by id first, inside this graph (filter before grouping, as heads did before dedup existed):
			// on a store without UNIQUE KEY a raced duplicate under another graph must not suppress the row
			// stored under this graph. Each carried column is `arg_max(column, tuple(...))` over the *same*
			// single tuple key — the head ordering with to_state and node_id appended so a full ordering tie
			// is still deterministic — so every carried value is read off the winning row's key components:
			// node_id/to_state are the outputs, and seq/at/source_key are carried only because the outer
			// arg_max keys on them. graph_id is not carried or keyed on: the WHERE already restricts to this
			// graph, so it is constant within a group. (A multi-arg arg_max is not used: in Databend the
			// extra args are carried values returned as a tuple — the last arg is the key — so on a full tie
			// of the named keys it would not carry the column deterministically.) The outer arg_max likewise
			// keys on tuple(..., to_state), so its to_state is the max on a full tie.
			// A store whose table predates seq (and refuses the alter in ensure, leaving `hasSeq === false`)
			// has no seq column at all and is queried seq-less directly. When seq-ness is unknown (read-only
			// heads without ensure) the with-seq query may answer `bad-response`
			// for a missing column — but so does any transient failure, and the client exposes no finer
			// reason. So a `bad-response` is only retried seq-less after probing information_schema.columns
			// and finding no seq column; if seq exists (or the probe fails) the original failure propagates
			// instead of silently reordering by (at, source_key).
			const headSql = (withSeq: boolean): string => {
				const orderKeys = withSeq ? "seq, at, source_key, id" : "at, source_key, id";
				const carried = withSeq ? ["node_id", "to_state", "seq", "at", "source_key"] : ["node_id", "to_state", "at", "source_key"];
				const deduped = `SELECT id, ${carried.map((column) => `arg_max(${column}, tuple(${orderKeys}, to_state, node_id)) AS ${column}`).join(", ")} FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY id`;
				return `SELECT node_id, count(*) AS node_seq, arg_max(to_state, tuple(${orderKeys}, to_state)) AS state FROM (${deduped}) AS deduped GROUP BY node_id`;
			};
			// Duplicates of one id under different nodes in this graph are a peer bug, not a tie to settle
			// silently: dedup would reassign the transition to the winning node and corrupt both node_seqs.
			const conflict = await run(`SELECT id FROM ${table} WHERE graph_id = ${literal(graphId)} GROUP BY id HAVING count(DISTINCT node_id) > 1`);
			if (!conflict.ok) return conflict;
			if (conflict.value.length > 0) return { ok: false, reason: `ledger id ${String(conflict.value[0]?.["id"])} is stored under multiple nodes in graph ${graphId}` };
			let rows = await run(headSql(await currentHasSeq()));
			if (!rows.ok && rows.reason === "bad-response" && hasSeq !== false) {
				const probe = await probeHasSeq();
				if (probe.ok && probe.value.length === 0) {
					// Record the discovery for this call; the next heads re-probes (currentHasSeq), so a
					// peer-added seq is picked up instead of ordering seq-less forever. A failed
					// seq-less retry resets to unknown rather than caching the wrong shape.
					hasSeq = false;
					rows = await run(headSql(false));
					if (!rows.ok) hasSeq = null;
				}
			}
			if (!rows.ok) return rows;
			return { ok: true, value: new Map(rows.value.map((row) => [String(row["node_id"]), { node_seq: Number(row["node_seq"]), state: String(row["state"]) }])) };
		},
	};
}
