/** CF-LOOPS-07: a loop too long for one read, folded step by step into the same health a full fold gives. */
import { z } from "zod";
import { type HealthPolicy, judge, type LoopHealth, type NodeHealth, type Spend, type UsageSample, usageSampleOf } from "../../../loop-health.ts";
import { stampedTransitions } from "../../../loop-state-as-of.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { LoopFoldAccumulator } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { eachRecord, GraphId, graphRefusal, ledgerAll, None, RepoInput, sha } from "./shared.ts";
import { effectiveLoopPolicy } from "./policy.ts";

export const FOLD = "CF-LOOPS-07";

interface FoldNode {
	executions: number;
	reworks: number;
	tokens: number;
	costUsd: number;
	state: string;
	blocks: number;
	lastSeq: number;
	firstMs: number | null;
	lastMs: number | null;
	/** False for a node only usage has named: a full fold does not list it. */
	moved: boolean;
}

export type FoldData = LoopFoldAccumulator & {
	/** Ids folded at the cursor's instant, so a later event of the same instant is not folded twice or lost. */
	readonly atCursor: readonly string[];
	readonly transitions: number;
	readonly gatePasses: number;
	readonly spend: Spend;
	readonly spendBySurface: Readonly<Record<string, Spend>>;
	readonly nodes: Readonly<Record<string, FoldNode>>;
};

const EPOCH = "1970-01-01T00:00:00.000Z";
const round6 = (value: number): number => Math.round(value * 1e6) / 1e6;
const empty = (graphId: string): FoldData => ({ graphId, cursor: { ts: EPOCH, id: "" }, atCursor: [], eventsFolded: 0, nodes: {}, digest: sha({}), transitions: 0, gatePasses: 0, spend: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, spendBySurface: {} });
const newNode = (): FoldNode => ({ executions: 0, reworks: 0, tokens: 0, costUsd: 0, state: "", blocks: 0, lastSeq: -1, firstMs: null, lastMs: null, moved: false });

const addSpend = (into: Spend, sample: UsageSample): void => {
	into.input_tokens += sample.inputTokens;
	into.output_tokens += sample.outputTokens;
	into.cost_usd = round6(into.cost_usd + sample.costUsd);
};

const isNewer = (data: FoldData, event: SubstrateEvent): boolean => {
	const at = Date.parse(event.ts);
	const cursor = Date.parse(data.cursor.ts);
	return at > cursor || (at === cursor && !data.atCursor.includes(event.id));
};

/** `data` with the given events (newer than its cursor, newest first) folded in. */
function foldInto(data: FoldData, events: readonly SubstrateEvent[]): FoldData {
	const head = events[0];
	if (head === undefined) return data;
	const nodes = new Map(Object.entries(data.nodes).map(([id, node]) => [id, { ...node }]));
	const nodeOf = (id: string): FoldNode => {
		let node = nodes.get(id);
		if (node === undefined) {
			node = newNode();
			nodes.set(id, node);
		}
		return node;
	};
	let { transitions, gatePasses } = data;
	const spend = { ...data.spend };
	const bySurface = new Map(Object.entries(data.spendBySurface).map(([surface, value]) => [surface, { ...value }]));
	for (let index = events.length - 1; index >= 0; index -= 1) {
		const event = events[index] as SubstrateEvent;
		for (const move of stampedTransitions([{ ...event, ts: Date.parse(event.ts) }], null).events) {
			const node = nodeOf(move.node_id);
			transitions += 1;
			node.moved = true;
			const at = Date.parse(move.wall_ts);
			if (Number.isFinite(at)) {
				node.firstMs = node.firstMs === null ? at : Math.min(node.firstMs, at);
				node.lastMs = node.lastMs === null ? at : Math.max(node.lastMs, at);
			}
			if (move.seq >= node.lastSeq) {
				node.lastSeq = move.seq;
				node.state = move.to_state;
			}
			if (move.to_state === "PHASE_EXECUTING") node.executions += 1;
			if (move.to_state === "PHASE_BLOCKED") node.blocks += 1;
			if (move.from_state === "PHASE_IN_REVIEW" && move.to_state === "PHASE_EXECUTING") node.reworks += 1;
			if (move.from_state === "PHASE_IN_REVIEW" && move.to_state === "PHASE_MERGED") gatePasses += 1;
		}
		const sample = usageSampleOf(event);
		if (sample === null) continue;
		addSpend(spend, sample);
		let surface = bySurface.get(sample.surface);
		if (surface === undefined) {
			surface = { input_tokens: 0, output_tokens: 0, cost_usd: 0 };
			bySurface.set(sample.surface, surface);
		}
		addSpend(surface, sample);
		if (sample.nodeId !== null) {
			const node = nodeOf(sample.nodeId);
			node.tokens += sample.inputTokens + sample.outputTokens;
			node.costUsd = round6(node.costUsd + sample.costUsd);
		}
	}
	const newestAt = Date.parse(head.ts);
	const folded = Object.fromEntries(nodes);
	return {
		graphId: data.graphId,
		cursor: { ts: head.ts, id: head.id },
		atCursor: [...(newestAt === Date.parse(data.cursor.ts) ? data.atCursor : []), ...events.filter((event) => Date.parse(event.ts) === newestAt).map((event) => event.id)],
		eventsFolded: data.eventsFolded + events.length,
		nodes: folded,
		digest: sha(folded),
		transitions,
		gatePasses,
		spend,
		spendBySurface: Object.fromEntries(bySurface),
	};
}

const newerThan = async (context: ServerContext, data: FoldData): Promise<SubstrateEvent[]> => (await ledgerAll(context.deps, { graph_id: data.graphId, since: data.cursor.ts })).filter((event) => isNewer(data, event));

const landed = new Set(["PHASE_MERGED", "PHASE_AUDITED", "complete", "completed", "done", "shipped", "passed", "verified"]);

/** The accumulator as `loop_health` replies it. */
export function healthOf(data: FoldData, nowMs: number, policy: HealthPolicy): LoopHealth {
	const list: NodeHealth[] = Object.entries(data.nodes)
		.filter(([, node]) => node.moved)
		.map(([node_id, node]) => ({ node_id, state: node.state, landed: landed.has(node.state), executions: node.executions, reworks: node.reworks, blocks: node.blocks, first_ms: node.firstMs, last_ms: node.lastMs, tokens: node.tokens, cost_usd: node.costUsd }))
		.sort((a, b) => a.node_id.localeCompare(b.node_id));
	const first = list.reduce<number | null>((min, node) => (node.first_ms === null ? min : min === null ? node.first_ms : Math.min(min, node.first_ms)), null);
	const last = list.reduce<number | null>((max, node) => (node.last_ms === null ? max : max === null ? node.last_ms : Math.max(max, node.last_ms)), null);
	const reworks = list.reduce((sum, node) => sum + node.reworks, 0);
	const totals = {
		transitions: data.transitions,
		nodes: list.length,
		landed: list.filter((node) => node.landed).length,
		executions: list.reduce((sum, node) => sum + node.executions, 0),
		reworks,
		blocks: list.reduce((sum, node) => sum + node.blocks, 0),
		gate_passes: data.gatePasses,
		gate_pass_rate: data.gatePasses + reworks === 0 ? null : round6(data.gatePasses / (data.gatePasses + reworks)),
		wall_ms: first === null || last === null ? null : last - first,
		idle_ms: last === null ? null : Math.max(0, nowMs - last),
	};
	return { graph_id: data.graphId, ...judge(list, totals.idle_ms, policy), nodes: list, totals, spend: data.spend, spend_by_surface: { ...data.spendBySurface }, policy };
}

export interface FoldedHealth {
	readonly health: LoopHealth;
	/** False when the newest events could not be folded: the verdict is as of the cursor only. */
	readonly current: boolean;
	readonly cursor: { ts: string; id: string };
}

/** Brings one accumulator to the newest event. A page that cannot be read leaves it where it was. */
async function advance(context: ServerContext, record: FeatureRecord<FoldData>): Promise<void> {
	let state = record.state;
	if (state === "invalid") {
		const restarted = await context.features.act(FOLD, record.key, "restart", {});
		if (!restarted.ok) return;
		state = "building";
	}
	if (state === "current") {
		if ((await newerThan(context, record.data)).length === 0) return;
		const marked = await context.features.act(FOLD, record.key, "stale", {});
		if (!marked.ok) return;
	}
	await context.features.act(FOLD, record.key, "catchUp", {});
}

/** What health and budget reads use for a loop over one bounded read: creates the accumulator on first use. */
export async function foldedHealth(context: ServerContext, graphId: string, repo: string | null): Promise<FoldedHealth | null> {
	const made = await context.features.create<FoldData>(FOLD, { graphId, repo });
	if (!made.ok) return null;
	let current = true;
	try {
		await advance(context, made.record);
	} catch {
		current = false;
	}
	const record = (await context.features.get<FoldData>(FOLD, graphId)) ?? made.record;
	if (record.state !== "current") current = false;
	// Nothing folded yet is no verdict at all.
	if (record.data.eventsFolded === 0 && !current) return null;
	const { policy } = await effectiveLoopPolicy(context, graphId);
	return { health: healthOf(record.data, context.deps.now().getTime(), policy), current, cursor: record.data.cursor };
}

const tracked = z.strictObject({ graphId: GraphId, repo: RepoInput });
const late = z.strictObject({ eventId: z.string().max(200).optional(), ts: z.string().max(40).optional() });

export const foldModule = feature<FoldData>({
	id: FOLD,
	read: "surface",
	create: creation<FoldData, z.output<typeof tracked>>({
		role: "surface",
		input: tracked,
		key: (input) => input.graphId,
		repo: (input) => input.repo,
		guard: ({ input, ...context }) => graphRefusal(context, input.graphId, input.repo),
		data: ({ input }) => empty(input.graphId),
	}),
	actions: {
		catchUp: action<FoldData, z.output<typeof None>>({
			from: ["building", "stale"],
			to: "current",
			role: "server",
			input: None,
			data: async (context) => foldInto(context.record.data, await newerThan(context, context.record.data)),
			event: "loops.fold.current",
		}),
		stale: action<FoldData, z.output<typeof None>>({
			from: ["current"],
			to: "stale",
			role: "server",
			input: None,
			guard: async (context) => ((await newerThan(context, context.record.data)).length > 0 ? null : "no newer event"),
		}),
		invalidate: action<FoldData, z.output<typeof late>>({
			from: ["current", "stale"],
			to: "invalid",
			role: "operator",
			input: late,
			guard: ({ record, actor, input }) => (actor.isOperator || (input.ts !== undefined && Date.parse(input.ts) < Date.parse(record.data.cursor.ts)) ? null : "no event older than the cursor"),
			event: "loops.fold.invalidated",
		}),
		restart: action<FoldData, z.output<typeof None>>({ from: ["invalid"], to: "building", role: "server", input: None, data: ({ record }) => empty(record.data.graphId) }),
	},
	observe: {
		wants: (event) => event.graph_id !== null && event.session_id?.startsWith("dataplane:") !== true,
		handle: async (event, context) => {
			if (event.graph_id === null) return;
			const record = await context.features.get<FoldData>(FOLD, event.graph_id);
			if (record === null || (record.state !== "current" && record.state !== "stale")) return;
			if (Date.parse(event.ts) < Date.parse(record.data.cursor.ts)) await context.features.act(FOLD, record.key, "invalidate", { eventId: event.id, ts: event.ts });
			else if (record.state === "current" && isNewer(record.data, event)) await context.features.act(FOLD, record.key, "stale", {});
		},
	},
	sweep: {
		everySeconds: 30,
		run: (context) => eachRecord<FoldData>(context, FOLD, {}, (record) => advance(context, record)),
	},
});
