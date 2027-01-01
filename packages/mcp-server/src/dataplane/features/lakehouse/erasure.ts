/**
 * CF-LAKEHOUSE-06: a committed governed forget reaches the analytic copies. Each configured engine is proven clean, current data and
 * every retained snapshot, before the manifest says ERASED; an engine that does not answer stays pending.
 */
import { z } from "zod";
import { forgetMarker, MAX_FORGET_ENTRIES } from "../../../memory-forget.ts";
import { ICEBERG_TABLES } from "../../../planes/iceberg-schema.ts";
import { SNAPSHOT_MAX_AGE_MS } from "../../../planes/iceberg.ts";
import type { Row } from "../../../planes/iceberg-format.ts";
import type { AnalyticsEngine, ErasureManifest } from "../../catalogue/lakehouse.ts";
import { operatorSurfaces } from "../../../config.ts";
import { action, creation, feature, walkLedger, walkRecords, writerOf, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { TOOL_RECEIPTS } from "./receipt-rows.ts";
import { DAY_MS, Digest, F, guarded, memo, NoInput, type Ports, quotedList, sqlOf, Unavailable, why } from "./shared.ts";

export interface ErasureData extends ErasureManifest {
	readonly forgetId: string | null;
	/** While RESIDUAL: when the last snapshot holding rows lapses. */
	readonly residualUntil: string | null;
	readonly residualIn: readonly AnalyticsEngine[];
}

/** The warehouse tables that carry a memory entry id. */
const ENTRY_TABLES = ["wh_memory", "wh_anda_formation", "wh_anda_formation_dead", "wh_anda_salience", "wh_anda_formation_queue"] as const;
/** Databend's default `data_retention_time_in_days`: how long a replaced snapshot can still be read. */
const WAREHOUSE_RETENTION_MS = DAY_MS;
const MAX_SNAPSHOTS = 200;

/** Every entry id any erasure manifest names: no sync may put one back. */
export async function erasedIds(context: Pick<ServerContext, "features" | "deps">): Promise<Set<string>> {
	const ids = new Set<string>();
	for await (const { data } of walkRecords<ErasureData>(context, F.erasure)) for (const id of data.entryIds) ids.add(id);
	return ids;
}

/** The `memory.forget-governed` note that committed the plan, or null. Governed forgetting is operator-only, so only an operator's note counts. */
async function committedForget(deps: FeatureDeps, planDigest: string): Promise<{ forgetId: string } | null> {
	const operators = operatorSurfaces(deps.config);
	for await (const event of walkLedger(deps, { kind: "note", action: "memory.forget-governed" })) {
		const writer = writerOf(event);
		if (writer === null || (writer !== "server" && !operators.has(writer))) continue;
		const { plan_digest: digest, forget_id: forgetId } = event.payload;
		if (digest === planDigest && typeof forgetId === "string") return { forgetId };
	}
	return null;
}

const mentions = (row: Row, ids: readonly string[]): boolean => Object.values(row).some((cell) => typeof cell === "string" && ids.some((id) => cell.includes(id)));

interface Dirty {
	readonly engine: AnalyticsEngine;
	/** When the snapshot holding rows lapses. */
	readonly until: number;
}

export function erasureModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<ErasureData> };

	/** Where rows of the manifest can still be read. Rejects when an engine cannot be asked. */
	const inspect = memo(async (context: Context): Promise<Dirty[]> => {
		const { entryIds, engines } = context.record.data;
		const dirty: Dirty[] = [];
		const now = context.deps.now().getTime();
		if (engines.includes("databend")) {
			const warehouse = ports.requireWarehouse(context.deps);
			const list = quotedList(entryIds);
			for (const table of ENTRY_TABLES) {
				const name = `${warehouse.database}.${table}`;
				const [current] = await warehouse.rows(`SELECT count(*) AS n FROM ${name} WHERE entry_id IN (${list})`);
				if (Number(current?.n) !== 0) dirty.push({ engine: "databend", until: now });
				const snapshots = await warehouse.rows(`SELECT snapshot_id, timestamp FROM fuse_snapshot('${warehouse.database}', '${table}') ORDER BY timestamp DESC LIMIT ${MAX_SNAPSHOTS + 1}`);
				if (snapshots.length > MAX_SNAPSHOTS) throw new Unavailable(`${table} has more retained snapshots than one check reads`);
				for (const snapshot of snapshots) {
					const [held] = await warehouse.rows(`SELECT count(*) AS n FROM ${name} AT (SNAPSHOT => '${String(snapshot.snapshot_id).replaceAll("'", "")}') WHERE entry_id IN (${list})`);
					if (Number(held?.n) !== 0) dirty.push({ engine: "databend", until: Date.parse(String(snapshot.timestamp)) + WAREHOUSE_RETENTION_MS });
				}
			}
		}
		if (engines.includes("iceberg")) {
			const { lake } = ports.requireLake();
			for (const table of [...ICEBERG_TABLES, TOOL_RECEIPTS]) {
				for await (const snapshot of lake.history(table)) {
					if (snapshot.rows.some((row) => mentions(row, entryIds))) dirty.push({ engine: "iceberg", until: snapshot.timestampMs + SNAPSHOT_MAX_AGE_MS });
				}
			}
		}
		return dirty;
	});

	/** Deletes what can be deleted. Every step is safe to repeat; one engine's failure does not stop the other. */
	const apply = async (context: ServerContext, data: ErasureData, lapsed: boolean): Promise<void> => {
		const failures: string[] = [];
		if (data.engines.includes("databend")) {
			try {
				const warehouse = ports.requireWarehouse(context.deps);
				const list = quotedList(data.entryIds);
				const cutoff = new Date(context.deps.now().getTime() - WAREHOUSE_RETENTION_MS).toISOString();
				for (const table of ENTRY_TABLES) {
					const name = `${warehouse.database}.${table}`;
					await warehouse.rows(`DELETE FROM ${name} WHERE entry_id IN (${list})`);
					if (lapsed) await warehouse.rows(`OPTIMIZE TABLE ${name} PURGE BEFORE (TIMESTAMP => '${cutoff}'::TIMESTAMP)`);
				}
			} catch (cause) {
				failures.push(why(cause));
			}
		}
		if (data.engines.includes("iceberg")) {
			try {
				const { lake } = ports.writableLake();
				for (const table of [...ICEBERG_TABLES, TOOL_RECEIPTS]) {
					const state = await lake.table(table);
					if (state === null) continue;
					await lake.rewrite(table, `erase.${data.forgetPlanDigest}.${state.currentId}`, (row) => mentions(row, data.entryIds), [], { commit: true });
					await lake.applyMaintenance(table);
				}
			} catch (cause) {
				failures.push(why(cause));
			}
		}
		if (failures.length > 0) throw new Unavailable(failures.join("; "));
	};

	const gather = memo(async (context: Context): Promise<ErasureData> => {
		const { data } = context.record;
		const note = await committedForget(context.deps, data.forgetPlanDigest);
		if (note === null) throw new Unavailable("no committed forget names this plan");
		const rows = (await sqlOf(context.deps)`select id from memory_entries where superseded_by = ${forgetMarker(note.forgetId)} order by id limit ${MAX_FORGET_ENTRIES + 1}`) as { id: string }[];
		if (rows.length === 0 || rows.length > MAX_FORGET_ENTRIES) throw new Unavailable("the forgotten entries cannot be named from the source");
		const engines: AnalyticsEngine[] = [];
		if (ports.warehouse(context.deps) !== null) engines.push("databend");
		if (ports.lake() !== null) engines.push("iceberg");
		if (engines.length === 0) throw new Unavailable("no analytics engine is configured, so nothing can be proven");
		return { ...data, forgetId: note.forgetId, entryIds: rows.map((row) => String(row.id)), engines };
	});

	return [
		feature<ErasureData>({
			id: F.erasure,
			create: creation({
				role: "operator",
				input: z.object({ planDigest: Digest }).strict(),
				key: (input) => input.planDigest,
				data: ({ input }) => ({ forgetPlanDigest: input.planDigest, forgetId: null, entryIds: [], engines: [], residualUntil: null, residualIn: [] }),
			}),
			actions: {
				begin: action<ErasureData, unknown>({
					from: ["RECEIVED"],
					to: "APPLYING",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						await gather(context);
						return null;
					}),
					data: gather,
					effect: (context) => apply(context, context.moved.data, false),
				}),
				erased: action<ErasureData, unknown>({
					from: ["APPLYING"],
					to: "ERASED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const [first] = await inspect(context);
						return first === undefined ? null : `${first.engine} still holds forgotten rows`;
					}),
					data: (context) => ({ ...context.record.data, residualUntil: null, residualIn: [] }),
					event: "lakehouse.erasure.applied",
				}),
				residual: action<ErasureData, unknown>({
					from: ["APPLYING"],
					to: "RESIDUAL",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await inspect(context)).length > 0 ? null : "no engine holds a forgotten row")),
					data: async (context) => {
						const dirty = await inspect(context);
						const until = Math.max(...dirty.map((found) => found.until));
						return { ...context.record.data, residualUntil: new Date(until).toISOString(), residualIn: [...new Set(dirty.map((found) => found.engine))] };
					},
					event: "lakehouse.erasure.residual",
				}),
				reapply: action<ErasureData, unknown>({
					from: ["RESIDUAL"],
					to: "APPLYING",
					role: "operator",
					input: NoInput,
					guard: (context) => {
						const until = context.record.data.residualUntil;
						return until !== null && context.deps.now().getTime() < Date.parse(until) ? `the retention holds until ${until}` : null;
					},
					effect: (context) => apply(context, context.moved.data, true),
				}),
			},
			observe: {
				wants: (event) => event.payload.action === "memory.forget-governed" && typeof event.payload.plan_digest === "string",
				handle: async (event, context) => {
					const made = await context.features.create(F.erasure, { planDigest: event.payload.plan_digest });
					if (made.ok && made.record.state === "RECEIVED") await context.features.act(F.erasure, made.record.key, "begin");
				},
			},
			sweep: {
				everySeconds: 300,
				run: async (context) => {
					for await (const record of walkRecords<ErasureData>(context, F.erasure, { state: ["RECEIVED", "APPLYING", "RESIDUAL"] })) {
						if (record.state === "RECEIVED") await context.features.act(F.erasure, record.key, "begin");
						else if (record.state === "RESIDUAL") await context.features.act(F.erasure, record.key, "reapply");
						else {
							// A failed delete leaves the rows in place, which the two checks below see.
							await apply(context, record.data, false).catch(() => undefined);
							if (!(await context.features.act(F.erasure, record.key, "erased")).ok) await context.features.act(F.erasure, record.key, "residual");
						}
					}
				},
			},
		}),
	];
}
