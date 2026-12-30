/**
 * CF-LAKEHOUSE-08: a freshness stamp on every analytic view. Age is the newest successful sync run of the view's sources, measured on
 * the source database's clock, never the warehouse's. A view with no known run is STALE.
 */
import { z } from "zod";
import { AGGREGATE_VIEWS, mayReadDataset, OPERATOR_VIEWS } from "../../../superset/roles.ts";
import type { FreshnessStamp } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, QueryRefusal, type FeatureDeps, type FeatureModule, type FeatureRecord } from "../../engine/types.ts";
import { F, guarded, memo, NoInput, type Ports, quotedList, sourceNow } from "./shared.ts";

export interface FreshnessData extends FreshnessStamp {
	readonly runId: string;
}

/** The sync runs every minute, so half an hour without a run is a stall. */
const MAX_VIEW_LAG_S = 1800;
const UNKNOWN_RUN = "unknown";

/** Every view and synced table that carries a stamp, with the `wh_sync_runs.source` values that feed it. */
const SOURCES: Readonly<Record<string, readonly string[]>> = {
	wh_memory: ["wh_memory", "memory", "all"],
	wh_graph_nodes: ["wh_graph_nodes", "memory", "all"],
	wh_v_anchor_event_gap: ["events", "all"],
	wh_v_anchor_trend: ["events", "all"],
	wh_v_anda_decisions_daily: ["anda", "all"],
	wh_v_anda_recall_perf: ["anda", "all"],
	wh_v_anda_recall_sources: ["anda", "all"],
	wh_v_anda_recall_trend: ["anda", "all"],
	wh_v_error_burn: ["events", "all"],
	wh_v_sync_dlq_trend: ["dlq", "all"],
	wh_v_sync_lag: ["wh_memory", "wh_graph_nodes", "files", "memory", "events", "graph", "anda", "hindsight", "cache", "dlq", "all"],
	wh_v_corpus_lag: ["files", "all"],
	wh_v_graph_progress: ["graph", "all"],
};
const VIEWS = [...new Set<string>(["wh_memory", "wh_graph_nodes", ...AGGREGATE_VIEWS, ...OPERATOR_VIEWS])];

export type Freshness = "FRESH" | "LAGGING" | "STALE";

export interface Stamp {
	readonly view: string;
	readonly state: Freshness;
	readonly asOf: string | null;
	readonly runId: string;
	readonly lagSeconds: number | null;
	readonly maxLagSeconds: number;
	/** Null when the view could not be counted. */
	readonly rows: number | null;
}

const stateOf = (lag: number | null, max: number): Freshness => (lag === null || lag > max ? "STALE" : lag > max / 2 ? "LAGGING" : "FRESH");

export function freshnessModules(ports: Ports): FeatureModule[] {
	/** The operator's warehouse freshness bound tightens the view limit; it never loosens it. */
	const maxLag = (deps: FeatureDeps): number => Math.min(deps.config.databendFreshnessS, MAX_VIEW_LAG_S);

	/** The newest successful run of the view's sources and its age. An unreadable warehouse is an unknown run. */
	const latest = async (deps: FeatureDeps, view: string): Promise<{ runId: string; asOf: string | null; lagSeconds: number | null }> => {
		const unknown = { runId: UNKNOWN_RUN, asOf: null, lagSeconds: null };
		try {
			const warehouse = ports.requireWarehouse(deps);
			const [run] = await warehouse.rows(`SELECT run_id, started_at FROM ${warehouse.database}.wh_sync_runs WHERE source IN (${quotedList(SOURCES[view] ?? ["all"])}) AND status = 'succeeded' ORDER BY started_at DESC LIMIT 1`);
			if (run === undefined) return unknown;
			const asOf = new Date(String(run.started_at)).toISOString();
			const now = deps.sql === null ? deps.now().getTime() : Date.parse(await sourceNow(deps.sql));
			return { runId: String(run.run_id), asOf, lagSeconds: Math.max(0, Math.floor((now - Date.parse(asOf)) / 1000)) };
		} catch {
			return unknown;
		}
	};
	const stamp = async (deps: FeatureDeps, view: string): Promise<Stamp> => {
		const run = await latest(deps, view);
		let rows: number | null = null;
		try {
			const warehouse = ports.requireWarehouse(deps);
			const [count] = await warehouse.rows(`SELECT count(*) AS n FROM ${warehouse.database}.${view}`);
			if (count !== undefined) rows = Number(count.n);
		} catch {
			rows = null;
		}
		const max = maxLag(deps);
		return { view, state: stateOf(run.lagSeconds, max), ...run, maxLagSeconds: max, rows };
	};

	const read = memo((context: { deps: FeatureDeps; record: FeatureRecord<FreshnessData> }) => latest(context.deps, context.record.data.view));
	const lagOf = async (context: { deps: FeatureDeps; record: FeatureRecord<FreshnessData> }): Promise<Freshness> => stateOf((await read(context)).lagSeconds, context.record.data.maxLagSeconds);
	const caughtUp = async (context: { deps: FeatureDeps; record: FeatureRecord<FreshnessData> }): Promise<FreshnessData> => {
		const run = await read(context);
		return { ...context.record.data, runId: run.runId, asOf: run.asOf ?? context.record.data.asOf };
	};

	return [
		feature<FreshnessData>({
			id: F.freshness,
			read: (actor, record) => actor.isOperator || mayReadDataset("substrate_aggregate", record.data.view),
			create: creation({
				role: "operator",
				input: z.object({ view: z.string().regex(/^wh_[a-z0-9_]{1,60}$/), runId: z.string().min(1).max(128) }).strict(),
				key: (input) => `${input.view}@${input.runId}`,
				// A stale view is created LAGGING and moved on at once, so the move raises its event.
				state: async (context) => (stateOf((await latest(context.deps, context.input.view)).lagSeconds, maxLag(context.deps)) === "FRESH" ? "FRESH" : "LAGGING"),
				guard: guarded(async (context) => {
					if (!VIEWS.includes(context.input.view)) return `${context.input.view} is not an analytic view`;
					return (await latest(context.deps, context.input.view)).runId === context.input.runId ? null : "that is not the view's newest sync run";
				}),
				data: async (context) => {
					const run = await latest(context.deps, context.input.view);
					return { view: context.input.view, runId: context.input.runId, asOf: run.asOf ?? "", maxLagSeconds: maxLag(context.deps) };
				},
				effect: async (context) => {
					if (context.record.state === "LAGGING") await context.features.act(F.freshness, context.record.key, "stale");
				},
			}),
			actions: {
				lagging: action<FreshnessData, unknown>({
					from: ["FRESH"],
					to: "LAGGING",
					role: "operator",
					input: NoInput,
					guard: async (context) => ((await lagOf(context)) === "FRESH" ? "the lag is within half the limit" : null),
				}),
				stale: action<FreshnessData, unknown>({
					from: ["LAGGING"],
					to: "STALE",
					role: "operator",
					input: NoInput,
					guard: async (context) => ((await lagOf(context)) === "STALE" ? null : "the lag is within the limit"),
					event: "lakehouse.freshness.stale",
				}),
				catchup: action<FreshnessData, unknown>({
					from: ["LAGGING", "STALE"],
					to: "FRESH",
					role: "operator",
					input: NoInput,
					guard: async (context) => ((await lagOf(context)) === "FRESH" ? null : "the sync has not caught up"),
					data: caughtUp,
				}),
			},
			queries: {
				read: query({
					role: "surface",
					input: z.object({ view: z.string().max(64) }).strict(),
					run: async (context) => {
						const { view } = context.input;
						if (!VIEWS.includes(view) || !(context.actor.isOperator || context.actor.isServer || mayReadDataset("substrate_aggregate", view))) throw new QueryRefusal(`${view} is not a view this caller may read`, "dataplane.forbidden");
						return stamp(context.deps, view);
					},
				}),
			},
			sweep: {
				everySeconds: 60,
				run: async (context) => {
					if (ports.warehouse(context.deps) === null) return;
					for (const view of VIEWS) {
						const [record] = await context.features.list<FreshnessData>(F.freshness, { keyPrefix: `${view}@`, limit: 1 });
						if (record === undefined) {
							await context.features.create(F.freshness, { view, runId: (await latest(context.deps, view)).runId });
							continue;
						}
						const found = stateOf((await latest(context.deps, view)).lagSeconds, record.data.maxLagSeconds);
						if (found === record.state) continue;
						if (found === "FRESH") await context.features.act(F.freshness, record.key, "catchup");
						else if (record.state === "FRESH") {
							await context.features.act(F.freshness, record.key, "lagging");
							if (found === "STALE") await context.features.act(F.freshness, record.key, "stale");
						} else if (found === "STALE") await context.features.act(F.freshness, record.key, "stale");
					}
				},
			},
		}),
	];
}
