/** CF-LOOPS-13: a loop, or one of its nodes, waiting on another, kept as a record that outlives any read window. */
import { z } from "zod";
import { wouldCycle } from "../../../loop-dependencies.ts";
import type { GraphView } from "../../../types.ts";
import type { LoopDependencyEdge } from "../../catalogue/loops.ts";
import { action, type Actor, creation, feature, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { type ClaimRequest, eachRecord, type GateMode, type GateVerdict, gateVerdict, GraphId, graphOf, graphRefusal, isDroppedState, isLandedState, isLiveHolder, NodeId, None, recordsOf, RepoInput, sha } from "./shared.ts";

export const DEPENDENCY = "CF-LOOPS-13";

export type EdgeData = LoopDependencyEdge;
type Target = "completed" | "dead" | "open";

/** The state of what the edge waits on. Throws when it cannot be read, so the edge keeps its state. */
async function targetOf(context: ServerContext, data: Pick<EdgeData, "onGraph" | "onNode">): Promise<{ target: Target; state: string | null }> {
	const graph = await graphOf(context, data.onGraph);
	if (graph === null) throw new Error(`the target graph ${data.onGraph} cannot be read`);
	if (data.onNode !== null) {
		const node = graph.nodes.find((entry) => entry.node_id === data.onNode);
		if (node === undefined) throw new Error(`the target node ${data.onNode} cannot be read`);
		return { target: isLandedState(node.state) ? "completed" : isDroppedState(node.state) ? "dead" : "open", state: node.state };
	}
	if (graph.nodes.length === 0 || !graph.nodes.every((node) => isLandedState(node.state) || isDroppedState(node.state))) return { target: "open", state: "open" };
	return graph.nodes.some((node) => isLandedState(node.state)) ? { target: "completed", state: "finished" } : { target: "dead", state: "canceled" };
}

const dependentNodes = (graph: GraphView | null, nodeId: string | null) => (graph?.nodes ?? []).filter((node) => nodeId === null || node.node_id === nodeId);
const unfinished = async (context: ServerContext, data: EdgeData): Promise<boolean> => dependentNodes(await graphOf(context, data.graphId), data.nodeId).some((node) => !isLandedState(node.state) && !isDroppedState(node.state));

const names = (data: EdgeData): string => `${data.onGraph}${data.onNode === null ? "" : `/${data.onNode}`}`;

/** Tells each claim holder of the waiting side once per version of the edge. */
async function notifyHolders(context: ServerContext, record: FeatureRecord<EdgeData>): Promise<void> {
	const data = record.data;
	for (const node of dependentNodes(await graphOf(context, data.graphId), data.nodeId)) {
		if (node.claimed_by === null || node.claim_session === null) continue;
		const written = await context.deps.substrate.emit(
			{
				surface: "substrate",
				kind: "warning",
				summary: `dependency ${record.state}: ${names(data)} holds ${data.graphId}/${node.node_id}`,
				session_id: node.claim_session,
				graph_id: data.graphId,
				node_id: node.node_id,
				idempotency_key: `ldep:${sha(record.key, record.version, node.node_id, node.claim_session).slice(0, 40)}`,
				payload: { action: "loops.dependency.notice", on_graph: data.onGraph, on_node: data.onNode, state: record.state, holder: node.claimed_by },
			},
			{ writer: "server" },
		);
		if (!written.stored) throw new Error("the holder could not be told");
	}
}

async function follow(context: ServerContext, record: FeatureRecord<EdgeData>): Promise<void> {
	const { target } = await targetOf(context, record.data);
	const name =
		record.state === "waiting" ? (target === "completed" ? "met" : target === "dead" ? "dead" : null)
		: record.state === "met" ? (target === "completed" ? null : "regress")
		: record.state === "regressed" ? (target === "completed" ? "met" : null)
		: record.state === "dead" && target === "open" ? "reopen"
		: null;
	if (name !== null) await context.features.act(DEPENDENCY, record.key, name, {});
}

/** What `graph_claim` asks before it takes a lease. A live holder's renewal is never gated; an edge whose target cannot be read keeps holding. */
export async function dependencyHoldGate(context: ServerContext, claim: ClaimRequest, mode: GateMode): Promise<GateVerdict> {
	if (mode === "off") return {};
	const graph = await graphOf(context, claim.graphId);
	if (isLiveHolder(context, graph?.nodes.find((node) => node.node_id === claim.nodeId), claim.surface, claim.sessionId)) return {};
	const edges = (await recordsOf<EdgeData>(context, DEPENDENCY, { keyPrefix: `${claim.graphId}|`, state: ["waiting", "met", "dead", "regressed"] })).filter((record) => record.data.nodeId === null || record.data.nodeId === claim.nodeId);
	const waiting: { on_graph: string; on_node: string | null; status: string }[] = [];
	for (const record of edges) {
		await follow(context, record).catch(() => undefined);
		const current = (await context.features.get<EdgeData>(DEPENDENCY, record.key)) ?? record;
		if (current.state !== "met") waiting.push({ on_graph: current.data.onGraph, on_node: current.data.onNode, status: current.state });
	}
	return waiting.length === 0 ? {} : gateVerdict(mode, "loop-dependency-held", { waiting_on: waiting });
}

const declaration = z.strictObject({ graphId: GraphId, repo: RepoInput, nodeId: NodeId.nullable().default(null), onGraph: GraphId, onNode: NodeId.nullable().default(null) });

type Declared = Pick<EdgeData, "graphId" | "nodeId" | "onGraph" | "onNode">;

/** Why an edge may not stand: its target is missing or not granted to the caller, or it would close a cycle. */
async function edgeRefusal(context: ServerContext, actor: Actor, edge: Declared): Promise<string | null> {
	const from = await graphOf(context, edge.graphId);
	const to = await graphOf(context, edge.onGraph);
	if (to === null) return `graph ${edge.onGraph} is not in the index`;
	if (edge.nodeId !== null && !from?.nodes.some((node) => node.node_id === edge.nodeId)) return "nodeId is not a node of graphId";
	if (edge.onNode !== null && !to.nodes.some((node) => node.node_id === edge.onNode)) return "onNode is not a node of onGraph";
	// The server registers declarations already on the chain and holds no grants of its own.
	if (!actor.isServer && (await context.deps.substrate.scopedRepoRefusal("dataplane_act", actor.surface, to.repo, false)) !== null) return "the target repository is not granted";
	const standing = (await recordsOf<EdgeData>(context, DEPENDENCY, { state: ["waiting", "met", "dead", "regressed"] })).map(({ data }) => ({ graph_id: data.graphId, node_id: data.nodeId, on_graph: data.onGraph, on_node: data.onNode }));
	return wouldCycle(standing, { graph_id: edge.graphId, node_id: edge.nodeId, on_graph: edge.onGraph, on_node: edge.onNode }) ? "this would make a loop wait on itself" : null;
}

const when = (want: Target, problem: string) => async (context: ServerContext & { record: FeatureRecord<EdgeData> }): Promise<string | null> => ((await targetOf(context, context.record.data)).target === want ? null : problem);
const observed = async (context: ServerContext & { record: FeatureRecord<EdgeData> }): Promise<EdgeData> => ({ ...context.record.data, lastTargetState: (await targetOf(context, context.record.data)).state });

export const dependencyModule = feature<EdgeData>({
	id: DEPENDENCY,
	read: "surface",
	create: creation<EdgeData, z.output<typeof declaration>>({
		role: "surface",
		input: declaration,
		key: (input) => `${input.graphId}|${sha(input.nodeId, input.onGraph, input.onNode)}`,
		repo: (input) => input.repo,
		lock: () => "loops-dependency-declare",
		guard: async ({ input, actor, ...context }) => (await graphRefusal(context, input.graphId, input.repo)) ?? edgeRefusal(context, actor, input),
		data: ({ input: { repo: _repo, ...edge } }) => ({ ...edge, lastTargetState: null }),
	}),
	actions: {
		met: action<EdgeData, z.output<typeof None>>({ from: ["waiting", "regressed"], to: "met", role: "server", input: None, guard: when("completed", "the target is not completed"), data: observed, event: "loops.dependency.met" }),
		dead: action<EdgeData, z.output<typeof None>>({ from: ["waiting"], to: "dead", role: "server", input: None, guard: when("dead", "the target is not canceled"), data: observed, effect: (context) => notifyHolders(context, context.moved), event: "loops.dependency.dead" }),
		regress: action<EdgeData, z.output<typeof None>>({
			from: ["met"],
			to: "regressed",
			role: "server",
			input: None,
			guard: async (context) => {
				if ((await targetOf(context, context.record.data)).target === "completed") return "the target is still completed";
				return (await unfinished(context, context.record.data)) ? null : "the dependent is finished";
			},
			data: observed,
			effect: (context) => notifyHolders(context, context.moved),
			event: "loops.dependency.regressed",
		}),
		retract: action<EdgeData, z.output<typeof None>>({ from: ["waiting", "met", "dead", "regressed"], to: "retracted", role: "owner", input: None, event: "loops.dependency.retracted" }),
		redeclare: action<EdgeData, z.output<typeof None>>({
			from: ["retracted"],
			to: "waiting",
			role: "surface",
			input: None,
			lock: () => "loops-dependency-declare",
			guard: (context) => edgeRefusal(context, context.actor, context.record.data),
			data: ({ record }) => ({ ...record.data, lastTargetState: null }),
		}),
		reopen: action<EdgeData, z.output<typeof None>>({ from: ["dead"], to: "waiting", role: "server", input: None, guard: when("open", "the target is not reopened"), data: observed }),
	},
	sweep: {
		everySeconds: 30,
		run: (context) => eachRecord<EdgeData>(context, DEPENDENCY, { state: ["waiting", "met", "dead", "regressed"] }, (record) => follow(context, record)),
	},
});
