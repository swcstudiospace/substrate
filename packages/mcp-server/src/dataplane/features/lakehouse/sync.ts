/**
 * CF-LAKEHOUSE-07: incremental warehouse sync with tombstones. Each run copies what changed, removes what the source no longer
 * holds, and moves the watermark only after both committed. The source is only read; a failure never blocks it.
 */
import { z } from "zod";
import { buildInsertSqlBatches, contentHashOf, scrubCapped, toIsoTimestamp, type WarehouseRow } from "../../../planes/databend-rows.ts";
import type { SyncWatermark } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { undeclaredColumns } from "./contracts.ts";
import { erasedIds } from "./erasure.ts";
import { DAY_MS, EPOCH, F, guarded, Instant, memo, NoInput, type Ports, quotedList, sourceNow, sqlOf, Unavailable, type Warehouse, why } from "./shared.ts";

export interface WatermarkData extends SyncWatermark {
	readonly lastAppliedAt: string | null;
	/** The batch applied and not yet saved. */
	readonly pending: { readonly highWater: string; readonly tombstones: number; readonly appliedAt: string } | null;
	readonly failure: string | null;
}

const INTERVAL_MS = 60_000;
/** Re-read this far behind the watermark, for a transaction that committed late. */
const OVERLAP_MS = 10 * 60_000;
/** A longer stretch without a successful run needs a resync. */
const MAX_GAP_MS = 7 * DAY_MS;
const BATCH_ROWS = 2_000;
const MAX_KEYS = 200_000;

export const SYNC_TABLES = ["wh_memory", "wh_graph_nodes"] as const;
type SyncTable = (typeof SYNC_TABLES)[number];

/** What one run would change: the rows to write, the keys to remove and the new watermark. */
interface Changes {
	readonly rows: WarehouseRow[];
	readonly removed: string[];
	readonly highWater: string;
}

const KEY_SQL: Readonly<Record<SyncTable, string>> = { wh_memory: "entry_id", wh_graph_nodes: "concat(graph_id, ':', node_id)" };
const keyOf: Readonly<Record<SyncTable, (row: WarehouseRow) => string>> = {
	wh_memory: (row) => String(row.entry_id),
	wh_graph_nodes: (row) => `${row.graph_id}:${row.node_id}`,
};

// Byte-identical to the rows `scripts/databend-sync.ts` writes, so the two never duplicate each other.
function memoryRow(row: Record<string, unknown>, ingestedAt: string): WarehouseRow {
	const entryId = String(row.id ?? "");
	const body = scrubCapped(String(row.body ?? ""));
	const createdAt = toIsoTimestamp(row.created);
	return {
		entry_id: entryId,
		subject: scrubCapped(String(row.subject ?? "")),
		body,
		scope: String(row.scope ?? ""),
		kind: String(row.kind ?? ""),
		surface: String(row.writer ?? row.actor ?? ""),
		created_at: createdAt,
		writer: String(row.writer ?? ""),
		graph_id: String(row.graph_id ?? ""),
		repo: String(row.repo ?? ""),
		content_hash: contentHashOf("wh_memory", [entryId, body, createdAt]),
		ingested_at: ingestedAt,
	};
}

function graphRow(row: Record<string, unknown>, ingestedAt: string): WarehouseRow {
	const graphId = String(row.graph_id ?? "");
	const nodeId = String(row.node_id ?? "");
	return {
		graph_id: graphId,
		node_id: nodeId,
		title: scrubCapped(String(row.linear_identifier ?? nodeId)),
		status: String(row.state ?? ""),
		surface: String(row.claimed_by ?? ""),
		updated_at: toIsoTimestamp(row.lease_heartbeat_at ?? row.claimed_at),
		linear_identifier: String(row.linear_identifier ?? ""),
		content_hash: contentHashOf("wh_graph_nodes", [graphId, nodeId, String(row.state ?? ""), String(row.linear_identifier ?? "")]),
		ingested_at: ingestedAt,
	};
}

/** The source's memory rows that may be served: a forgotten or erased entry is not among them. */
async function memoryChanges(context: ServerContext, warehouse: Warehouse, highWater: string, now: string): Promise<Changes> {
	const sql = sqlOf(context.deps);
	const erased = await erasedIds(context);
	const keys = (await sql`select id from memory_entries where superseded_by is null or superseded_by not like 'forgotten:%' order by id limit ${MAX_KEYS + 1}`) as { id: string }[];
	if (keys.length > MAX_KEYS) throw new Unavailable("the source holds more memory keys than one run compares");
	const live = new Set(keys.map((row) => String(row.id)).filter((id) => !erased.has(id)));
	const held = new Set((await warehouse.rows(`SELECT entry_id FROM ${warehouse.database}.wh_memory LIMIT ${MAX_KEYS}`)).map((row) => String(row.entry_id)));
	const since = highWater === EPOCH ? EPOCH : new Date(Date.parse(highWater) - OVERLAP_MS).toISOString();
	const changed = (await sql`
		select id, subject, body, scope, kind, writer, actor, graph_id, repo, created from memory_entries
		where (superseded_by is null or superseded_by not like 'forgotten:%') and created > ${since}::timestamptz
		order by created, id limit ${BATCH_ROWS}`) as Record<string, unknown>[];
	const taken = new Set(changed.map((row) => String(row.id)));
	// A key the warehouse never got, whatever its age: a transaction later than the overlap.
	const missing = [...live].filter((id) => !held.has(id) && !taken.has(id)).slice(0, BATCH_ROWS);
	const found = missing.length === 0 ? [] : ((await sql`select id, subject, body, scope, kind, writer, actor, graph_id, repo, created from memory_entries where id in (select jsonb_array_elements_text(${JSON.stringify(missing)}::text::jsonb))`) as Record<string, unknown>[]);
	const rows = [...changed, ...found].filter((row) => live.has(String(row.id))).map((row) => memoryRow(row, now));
	let newest = highWater;
	for (const row of changed) {
		const created = toIsoTimestamp(row.created);
		if (created > newest) newest = created;
	}
	return { rows, removed: [...held].filter((id) => !live.has(id)), highWater: newest };
}

/** Graph nodes carry no change time, so changes are the rows whose content hash the warehouse does not hold. */
async function graphChanges(context: ServerContext, warehouse: Warehouse, highWater: string, now: string): Promise<Changes> {
	const source = (await sqlOf(context.deps)`select graph_id, node_id, linear_identifier, state, claimed_by, claimed_at, lease_heartbeat_at from graph_nodes order by graph_id, node_id limit ${MAX_KEYS + 1}`) as Record<string, unknown>[];
	if (source.length > MAX_KEYS) throw new Unavailable("the source holds more graph nodes than one run compares");
	const held = new Map((await warehouse.rows(`SELECT ${KEY_SQL.wh_graph_nodes} AS k, content_hash FROM ${warehouse.database}.wh_graph_nodes LIMIT ${MAX_KEYS}`)).map((row) => [String(row.k), String(row.content_hash)]));
	const rows: WarehouseRow[] = [];
	const live = new Set<string>();
	let newest = highWater;
	for (const raw of source) {
		const row = graphRow(raw, now);
		const key = keyOf.wh_graph_nodes(row);
		live.add(key);
		if (held.get(key) !== row.content_hash) rows.push(row);
		if (String(row.updated_at) > newest) newest = String(row.updated_at);
	}
	return { rows: rows.slice(0, BATCH_ROWS), removed: [...held.keys()].filter((key) => !live.has(key)), highWater: newest };
}

export function syncModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<WatermarkData> };
	const gapExceeded = (context: Context): boolean => {
		const last = context.record.data.lastAppliedAt;
		return last !== null && context.deps.now().getTime() - Date.parse(last) > MAX_GAP_MS;
	};

	/** One batch, deleted then inserted by key, so a replay after a crash leaves the same counts. */
	const batch = memo(async (context: Context): Promise<NonNullable<WatermarkData["pending"]>> => {
		const { data } = context.record;
		const table = data.table as SyncTable;
		if (gapExceeded(context)) throw new Unavailable("the source gap exceeds retention; resync");
		const warehouse = ports.requireWarehouse(context.deps);
		const now = await sourceNow(sqlOf(context.deps));
		const changes = await (table === "wh_memory" ? memoryChanges : graphChanges)(context, warehouse, data.highWater, now);
		const columns = changes.rows[0] === undefined ? [] : Object.keys(changes.rows[0]);
		const undeclared = columns.length === 0 ? [] : await undeclaredColumns(ports, context, table, columns);
		if (undeclared.length > 0) throw new Unavailable(`${table} would be written with the undeclared column ${undeclared[0]}`);
		const name = `${warehouse.database}.${table}`;
		const replaced = [...changes.removed, ...changes.rows.map(keyOf[table])];
		for (let start = 0; start < replaced.length; start += 500) await warehouse.rows(`DELETE FROM ${name} WHERE ${KEY_SQL[table]} IN (${quotedList(replaced.slice(start, start + 500))})`);
		for (const statement of buildInsertSqlBatches(name, changes.rows)) await warehouse.rows(statement);
		const runId = `${table}:${now}`;
		await warehouse.rows(`DELETE FROM ${warehouse.database}.wh_sync_runs WHERE run_id IN (${quotedList([runId])})`);
		for (const statement of buildInsertSqlBatches(`${warehouse.database}.wh_sync_runs`, [
			{ run_id: runId, started_at: now, finished_at: now, source: table, rows_seen: changes.rows.length + changes.removed.length, rows_written: changes.rows.length, rows_skipped: 0, status: "succeeded", content_hash: contentHashOf("wh_sync_runs", [runId]), ingested_at: now },
		]))
			await warehouse.rows(statement);
		return { highWater: changes.highWater, tombstones: changes.removed.length, appliedAt: context.deps.now().toISOString() };
	});

	return [
		feature<WatermarkData>({
			id: F.sync,
			create: creation({
				role: "operator",
				input: z.object({ table: z.enum(SYNC_TABLES), highWater: Instant }).strict(),
				key: (input) => `${input.table}@${input.highWater}`,
				data: ({ input }) => ({ table: input.table, highWater: input.highWater, tombstonesApplied: 0, lastAppliedAt: null, pending: null, failure: null }),
			}),
			actions: {
				start: action<WatermarkData, unknown>({
					from: ["IDLE"],
					to: "PULLING",
					role: "operator",
					input: NoInput,
					guard: (context) => {
						const last = context.record.data.lastAppliedAt;
						return last !== null && context.deps.now().getTime() - Date.parse(last) < INTERVAL_MS ? "the timer has not fired" : null;
					},
				}),
				apply: action<WatermarkData, unknown>({
					from: ["PULLING"],
					to: "APPLIED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						await batch(context);
						return null;
					}),
					data: async (context) => ({ ...context.record.data, pending: await batch(context), failure: null }),
					event: "lakehouse.sync.applied",
				}),
				stall: action<WatermarkData, unknown>({
					from: ["PULLING"],
					to: "STALLED",
					role: "operator",
					input: NoInput,
					guard: async (context) => {
						try {
							await batch(context);
							return "the batch succeeds";
						} catch {
							return null;
						}
					},
					data: async (context) => ({ ...context.record.data, failure: await batch(context).then(() => null, why) }),
					event: "lakehouse.sync.stalled",
				}),
				save: action<WatermarkData, unknown>({
					from: ["APPLIED"],
					to: "IDLE",
					role: "operator",
					input: NoInput,
					guard: (context) => (context.record.data.pending === null ? "no applied batch is waiting" : null),
					data: (context) => {
						const { data } = context.record;
						const pending = data.pending;
						if (pending === null) return data;
						return { ...data, highWater: pending.highWater, tombstonesApplied: data.tombstonesApplied + pending.tombstones, lastAppliedAt: pending.appliedAt, pending: null };
					},
				}),
				resume: action<WatermarkData, { resync?: boolean | undefined }>({
					from: ["STALLED"],
					to: "PULLING",
					role: "operator",
					input: z.object({ resync: z.boolean().optional() }).strict(),
					guard: guarded(async (context) => {
						if (gapExceeded(context) && context.input.resync !== true) return "the source gap exceeds retention: only a resync repairs it";
						await sourceNow(sqlOf(context.deps));
						await ports.requireWarehouse(context.deps).rows("SELECT 1");
						return null;
					}),
					data: (context) => (context.input.resync === true ? { ...context.record.data, highWater: EPOCH, lastAppliedAt: null, failure: null } : { ...context.record.data, failure: null }),
				}),
			},
			sweep: {
				everySeconds: 60,
				run: async (context) => {
					if (context.deps.sql === null || ports.warehouse(context.deps) === null) return;
					for (const table of SYNC_TABLES) {
						let [record] = await context.features.list<WatermarkData>(F.sync, { keyPrefix: `${table}@`, limit: 1 });
						if (record === undefined) {
							const made = await context.features.create<WatermarkData>(F.sync, { table, highWater: EPOCH });
							if (!made.ok) continue;
							record = made.record;
						}
						const act = (name: string) => context.features.act<WatermarkData>(F.sync, record.key, name, name === "resume" ? {} : undefined);
						let state = record.state;
						if (state === "STALLED" && (await act("resume")).ok) state = "PULLING";
						if (state === "IDLE" && (await act("start")).ok) state = "PULLING";
						if (state === "PULLING") {
							if ((await act("apply")).ok) state = "APPLIED";
							else await act("stall");
						}
						if (state === "APPLIED") await act("save");
					}
				},
			},
		}),
	];
}
