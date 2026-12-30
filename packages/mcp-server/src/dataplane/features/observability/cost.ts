/** CF-OBSERVABILITY-10: cost per graph node and attempt, projected against the graph's limit. */
import { extractUsage } from "@substrate/observability";
import { z } from "zod";
import { SURFACES, type SubstrateEvent, type Surface } from "../../../types.ts";
import type { ObsCostLine } from "../../catalogue/observability.ts";
import { action, creation, feature, query, walkRecords, writerOf, type ActionContext, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { ID, NAME, NO_INPUT, numeric, recordKey, sha, text } from "./shared.ts";

const COST = "CF-OBSERVABILITY-10";
/** Priced lines a graph needs before its cost is extrapolated. */
const MIN_LINES = 3;
const CLOSED_NODES = new Set(["completed", "canceled", "duplicate"]);

/** Unreported usage is absent, never zero. */
export interface CostData extends Partial<Pick<ObsCostLine, "inputTokens" | "outputTokens" | "usd">>, Pick<ObsCostLine, "graphId" | "nodeId" | "attempt" | "model"> {
	readonly reportId: string;
	/** The surface whose usage report this line is; it may read the line. */
	readonly reportedBy?: Surface;
	readonly limitUsd?: number;
	readonly projectedUsd?: number;
	readonly topNodes?: readonly string[];
}

const amount = z.number().min(0).max(1e12);
const costCreate = z.object({
	reportId: ID,
	graphId: ID,
	nodeId: ID,
	attempt: z.number().int().min(1).max(1000).default(1),
	model: NAME,
	inputTokens: amount.optional(),
	outputTokens: amount.optional(),
	usd: amount.optional(),
	limitUsd: amount.optional(),
	/** Honoured for the server only: the writer of the ledger event the report came from. */
	reportedBy: z.enum(SURFACES).optional(),
});

/** Lines are keyed by graph, so one graph's cost is read whole without reading every other graph's. */
const graphPrefix = (graphId: string): string => `${sha(graphId).slice(0, 16)}:`;

async function linesOf(context: ServerContext, graphId: string) {
	const lines: FeatureRecord<CostData>[] = [];
	for await (const record of walkRecords<CostData>(context, COST, { keyPrefix: graphPrefix(graphId) })) if (record.data.graphId === graphId) lines.push(record);
	return lines;
}

function byNode(lines: ReadonlyArray<{ readonly data: CostData }>): Map<string, number> {
	const nodes = new Map<string, number>();
	for (const { data } of lines) if (data.usd !== undefined) nodes.set(data.nodeId, (nodes.get(data.nodeId) ?? 0) + data.usd);
	return nodes;
}

async function graphOf(deps: FeatureDeps, graphId: string) {
	try {
		return await deps.substrate.getGraph(graphId);
	} catch {
		return null;
	}
}

/** Spend so far scaled to the nodes not yet costed; null without enough priced lines or a known graph. */
async function project(context: ServerContext, graphId: string): Promise<{ projectedUsd: number; topNodes: string[] } | null> {
	const lines = await linesOf(context, graphId);
	if (lines.filter((record) => record.data.usd !== undefined).length < MIN_LINES) return null;
	const graph = await graphOf(context.deps, graphId);
	if (graph === null) return null;
	const nodes = byNode(lines);
	const spent = [...nodes.values()].reduce((sum, usd) => sum + usd, 0);
	const untouched = graph.nodes.filter((node) => !nodes.has(node.node_id) && !CLOSED_NODES.has(node.state ?? "")).length;
	return {
		projectedUsd: spent + (spent / nodes.size) * untouched,
		topNodes: [...nodes].sort(([, a], [, b]) => b - a).slice(0, 3).map(([nodeId]) => nodeId),
	};
}

/** The loop budget's cost ceiling, else the limit an operator put on the line. */
async function limitOf(deps: FeatureDeps, data: CostData): Promise<number | undefined> {
	try {
		const reply = await deps.substrate.loopBudgetReply({ surface: "substrate" }, { graph_id: data.graphId });
		const budgets = reply.body["budgets"];
		if (Array.isArray(budgets)) {
			const loop = (budgets as Array<{ scope?: string; cost_usd?: { limit?: number } | null }>).find((budget) => budget.scope === "loop");
			if (loop?.cost_usd?.limit !== undefined) return loop.cost_usd.limit;
		}
	} catch {
		return data.limitUsd;
	}
	return data.limitUsd;
}

const usageKeys = ["cost_usd", "cost", "usd"] as const;

/** The usage report an event carries, or null. */
export function usageReport(event: SubstrateEvent): z.input<typeof costCreate> | null {
	const writer = writerOf(event);
	const usage = extractUsage(event.payload);
	if (usage === null || event.graph_id === null || event.node_id === null) return null;
	const nested = event.payload["usage"];
	const source = nested !== null && typeof nested === "object" ? (nested as Record<string, unknown>) : event.payload;
	const priced = usageKeys.some((key) => source[key] !== undefined);
	const tokens = usage.inputTokens + usage.outputTokens > 0;
	return {
		reportId: text(source, "report_id") ?? event.id,
		graphId: event.graph_id,
		nodeId: event.node_id,
		attempt: numeric(event.payload, "attempt") ?? 1,
		model: (usage.model ?? "unknown").slice(0, 120),
		...(writer === null || writer === "server" ? {} : { reportedBy: writer }),
		...(tokens ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens } : {}),
		...(priced ? { usd: usage.costUsd } : {}),
	};
}

type Context = ActionContext<CostData, unknown>;

const costModule = feature<CostData>({
	id: COST,
	read: (actor, record) => actor.isOperator || record.owner === actor.surface || record.data.reportedBy === actor.surface,
	create: creation({
		role: "surface",
		input: costCreate,
		key: (input) => recordKey(graphPrefix(input.graphId).slice(0, -1), input.reportId),
		guard: async ({ deps, actor, input }) => {
			if (input.limitUsd !== undefined && !actor.isOperator) return "cost limits are operator set";
			if (actor.isServer || actor.isOperator) return null;
			return (await deps.substrate.scopedGraphRefusal("dataplane_act", actor.surface, input.graphId)) === null ? null : "the graph is outside this surface's scope";
		},
		data: ({ input, actor }) => ({
			...(!actor.isServer ? { reportedBy: actor.surface } : input.reportedBy === undefined ? {} : { reportedBy: input.reportedBy }),
			reportId: input.reportId,
			graphId: input.graphId,
			nodeId: input.nodeId,
			attempt: input.attempt,
			model: input.model,
			...(input.inputTokens === undefined ? {} : { inputTokens: input.inputTokens }),
			...(input.outputTokens === undefined ? {} : { outputTokens: input.outputTokens }),
			...(input.usd === undefined ? {} : { usd: input.usd }),
			...(input.limitUsd === undefined ? {} : { limitUsd: input.limitUsd }),
		}),
	}),
	actions: {
		project: action({
			from: ["accruing"],
			to: "projected",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const lines = await linesOf(context, context.record.data.graphId);
				if (lines.some((line) => line.state === "projected" || line.state === "alerted")) return "the graph already has a projection";
				return (await project(context, context.record.data.graphId)) === null ? "there is not enough priced usage to extrapolate" : null;
			},
			data: async (context) => ({ ...context.record.data, ...(await project(context, context.record.data.graphId)) }),
		}),
		alert: action({
			from: ["projected"],
			to: "alerted",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const limit = await limitOf(context.deps, context.record.data);
				if (limit === undefined) return "no cost limit is set for the graph";
				return (context.record.data.projectedUsd ?? 0) > limit ? null : "the projection is within the limit";
			},
			data: async (context) => {
				const limit = await limitOf(context.deps, context.record.data);
				return limit === undefined ? context.record.data : { ...context.record.data, limitUsd: limit };
			},
			event: "alert.cost.burn",
		}),
		raise: action({
			from: ["alerted"],
			to: "accruing",
			role: "operator",
			input: z.object({ limitUsd: amount.optional() }).optional(),
			guard: async (context: ActionContext<CostData, { limitUsd?: number | undefined } | undefined>) => {
				const limit = context.input?.limitUsd ?? (await limitOf(context.deps, context.record.data));
				return limit !== undefined && limit > (context.record.data.limitUsd ?? Number.POSITIVE_INFINITY) ? null : "the limit has not been raised";
			},
			data: async (context) => {
				const limit = context.input?.limitUsd ?? (await limitOf(context.deps, context.record.data));
				return limit === undefined ? context.record.data : { ...context.record.data, limitUsd: limit };
			},
		}),
		settle: action({
			from: ["accruing"],
			to: "settled",
			role: "operator",
			input: NO_INPUT,
			guard: async (context: Context) => {
				const graph = await graphOf(context.deps, context.record.data.graphId);
				if (graph === null) return "the graph is unknown";
				return graph.nodes.length > 0 && graph.nodes.every((node) => CLOSED_NODES.has(node.state ?? "")) ? null : "the graph has not completed";
			},
		}),
	},
	queries: {
		costs: query({
			role: "surface",
			input: z.object({ graphId: ID }),
			run: async (context) => {
				const { actor, input } = context;
				if (!actor.isOperator && (await context.deps.substrate.scopedGraphRefusal("dataplane_query", actor.surface, input.graphId)) !== null) return { status: "forbidden" };
				const lines = (await linesOf(context, input.graphId)).map((record) => record.data);
				const priced = lines.flatMap((line) => line.usd ?? []);
				return {
					status: "ok",
					lines,
					totalUsd: priced.length === 0 ? null : priced.reduce((sum, usd) => sum + usd, 0),
					unknownLines: lines.length - priced.length,
				};
			},
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && event.node_id !== null && (event.payload["usage"] !== undefined || event.payload["cost_usd"] !== undefined),
		handle: async (event, context) => {
			const report = usageReport(event);
			if (report !== null) await context.features.create(COST, report);
		},
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			const open = await context.features.list<CostData>(COST, { state: ["accruing", "projected"], limit: 200 });
			const graphs = new Set<string>();
			for (const record of open) {
				if (record.state === "projected") {
					await context.features.act(COST, record.key, "alert");
					continue;
				}
				if ((await context.features.act(COST, record.key, "settle")).ok || graphs.has(record.data.graphId)) continue;
				graphs.add(record.data.graphId);
				if ((await context.features.act(COST, record.key, "project")).ok) await context.features.act(COST, record.key, "alert");
			}
		},
	},
});

export const COST_MODULES: readonly FeatureModule[] = [costModule];
