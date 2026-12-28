/**
 * CF-LAKEHOUSE-12: bytes per dataset. A sample is one dataset, engine and hour; a failed measurement leaves a gap, never a zero.
 */
import { z } from "zod";
import { escapeSqlString } from "../../../planes/databend-rows.ts";
import { ICEBERG_TABLES } from "../../../planes/iceberg-schema.ts";
import type { StorageUsage } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { TOOL_RECEIPTS } from "./receipt-rows.ts";
import { F, guarded, hourOf, HourStart, memo, NoInput, type Ports, Unavailable } from "./shared.ts";

export interface UsageData extends StorageUsage {
	readonly hour: string;
	/** Where the sample before this one ended, so an alert is raised once per breach. */
	readonly previous: "within" | "over" | null;
}

const ICEBERG = [...ICEBERG_TABLES, TOOL_RECEIPTS];
const DATASETS = {
	databend: ["wh_events", "wh_memory", "wh_graph_nodes", "wh_resources", "wh_docs"],
	iceberg: ICEBERG.map((table) => table.name),
} as const;
type Engine = keyof typeof DATASETS;
const DEFAULT_BUDGET_BYTES = 10 * 1024 ** 3;

export function storageModules(ports: Ports): FeatureModule[] {
	const budgetOf = (data: StorageUsage): number => ports.budgets[`${data.engine}:${data.dataset}`] ?? DEFAULT_BUDGET_BYTES;

	const measure = async (deps: FeatureDeps, engine: Engine, dataset: string): Promise<number> => {
		if (engine === "databend") {
			const warehouse = ports.requireWarehouse(deps);
			const [row] = await warehouse.rows(`SELECT data_compressed_size AS bytes FROM system.tables WHERE database = '${escapeSqlString(warehouse.database)}' AND name = '${escapeSqlString(dataset)}'`);
			if (row === undefined || row.bytes === null || !Number.isFinite(Number(row.bytes))) throw new Unavailable(`the warehouse reports no size for ${dataset}`);
			return Number(row.bytes);
		}
		const table = ICEBERG.find((candidate) => candidate.name === dataset);
		const found = table === undefined ? null : await ports.requireLake().lake.references(table);
		if (found === null) throw new Unavailable(`the lakehouse has no table ${dataset}`);
		return found.liveBytes;
	};
	const current = (deps: FeatureDeps, hour: string): string | null => (hour === hourOf(deps.now()) ? null : "a sample is taken for the current hour");

	type Sampled = ServerContext & { readonly record: FeatureRecord<UsageData> };
	const resampled = memo((context: Sampled) => measure(context.deps, context.record.data.engine as Engine, context.record.data.dataset));

	return [
		feature<UsageData>({
			id: F.storage,
			read: "surface",
			create: creation({
				role: "operator",
				input: z
					.object({ dataset: z.string().regex(/^[a-z_]{1,64}$/), engine: z.enum(["databend", "iceberg"]), hour: HourStart })
					.strict()
					.refine((input) => (DATASETS[input.engine as Engine] as readonly string[]).includes(input.dataset), "not a dataset of that engine"),
				key: (input) => `${input.dataset}|${input.engine}|${input.hour}`,
				guard: guarded(async (context) => {
					const late = current(context.deps, context.input.hour);
					if (late !== null) return late;
					await measure(context.deps, context.input.engine as Engine, context.input.dataset);
					return null;
				}),
				data: async (context) => {
					const { dataset, engine, hour } = context.input;
					return { dataset, engine, hour, bytes: await measure(context.deps, engine as Engine, dataset), measuredAt: context.deps.now().toISOString(), previous: null };
				},
			}),
			actions: {
				within: action<UsageData, unknown>({
					from: ["SAMPLED"],
					to: "WITHIN_BUDGET",
					role: "operator",
					input: NoInput,
					guard: (context) => (context.record.data.bytes <= budgetOf(context.record.data) ? null : "the dataset is above its budget"),
				}),
				over: action<UsageData, unknown>({
					from: ["SAMPLED"],
					to: "OVER_BUDGET",
					role: "operator",
					input: NoInput,
					guard: (context) => {
						if (context.record.data.bytes <= budgetOf(context.record.data)) return "the dataset is within its budget";
						return context.record.data.previous === "over" ? "this breach was already raised" : null;
					},
					event: "lakehouse.storage.over_budget",
				}),
				still_over: action<UsageData, unknown>({
					from: ["SAMPLED"],
					to: "OVER_BUDGET",
					role: "operator",
					input: NoInput,
					guard: (context) => (context.record.data.previous === "over" && context.record.data.bytes > budgetOf(context.record.data) ? null : "not a continuing breach"),
				}),
				resample: action<UsageData, { hour: string }>({
					from: ["WITHIN_BUDGET", "OVER_BUDGET"],
					to: "SAMPLED",
					role: "operator",
					input: z.object({ hour: HourStart }).strict(),
					guard: guarded(async (context) => {
						if (context.input.hour <= context.record.data.hour) return "this hour is already sampled";
						const late = current(context.deps, context.input.hour);
						if (late !== null) return late;
						await resampled(context);
						return null;
					}),
					data: async (context) => ({ ...context.record.data, hour: context.input.hour, bytes: await resampled(context), measuredAt: context.deps.now().toISOString(), previous: context.record.state === "OVER_BUDGET" ? "over" : "within" }),
				}),
			},
			queries: {
				usage: query({
					role: "surface",
					input: z.object({}).strict().optional(),
					run: async (context) => (await context.features.list<UsageData>(F.storage, { limit: 500 })).map(({ state, data }) => ({ dataset: data.dataset, engine: data.engine, bytes: data.bytes, budgetBytes: budgetOf(data), measuredAt: data.measuredAt, state })),
				}),
			},
			sweep: {
				everySeconds: 600,
				run: async (context) => {
					const engines: Engine[] = [];
					if (ports.warehouse(context.deps) !== null) engines.push("databend");
					if (ports.lake() !== null) engines.push("iceberg");
					const hour = hourOf(context.deps.now());
					for (const engine of engines) {
						for (const dataset of DATASETS[engine]) {
							let [record] = await context.features.list<UsageData>(F.storage, { keyPrefix: `${dataset}|${engine}|`, limit: 1 });
							if (record === undefined) {
								const made = await context.features.create<UsageData>(F.storage, { dataset, engine, hour });
								if (!made.ok) continue;
								record = made.record;
							} else if (record.state !== "SAMPLED") {
								const moved = await context.features.act<UsageData>(F.storage, record.key, "resample", { hour });
								if (!moved.ok) continue;
								record = moved.record;
							}
							if (record.state !== "SAMPLED") continue;
							for (const step of ["within", "over", "still_over"]) if ((await context.features.act(F.storage, record.key, step)).ok) break;
						}
					}
				},
			},
		}),
	];
}
