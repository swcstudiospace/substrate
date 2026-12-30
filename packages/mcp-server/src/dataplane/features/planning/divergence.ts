/** CF-PLANNING-15: a continuum store head that contradicts the history is a case until it agrees or is accepted. */
import { z } from "zod";
import type { PlanningDivergenceCase, PlanningDivergenceRepair } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, Empty, Id, Short } from "./shared.ts";

const ID = "CF-PLANNING-15";

export interface DivergenceData extends PlanningDivergenceCase {
	readonly repo: string | null;
	readonly reviewer?: string;
	readonly repair?: PlanningDivergenceRepair;
	readonly note?: string;
}

/** Optional service capability: appends the history's head to the diverged store; never rewrites a row. */
export interface ContinuumRepairPort {
	repairContinuumStore?(input: { graphId: string; nodeId: string; method: "supplement" | "supersede" }): Promise<{ ok: boolean; error?: string }>;
}

interface NodeReading {
	readonly historyState: string;
	readonly historySeq: number;
	/** `unknown` when the store could not be read or is only behind. */
	readonly verdict: "agrees" | "diverged" | "unknown";
	readonly storeState: string;
	readonly storeSeq: number;
	readonly repo: string | null;
}

/** The continuum's report of one graph's Databend heads; a node whose head cannot be read is `unknown`. */
async function readGraph(context: ServerContext, graphId: string): Promise<Map<string, NodeReading>> {
	const reply = await context.deps.substrate.graphContinuum("substrate", { graph_id: graphId });
	if (reply.status !== 200) throw new Error(`the continuum cannot be read: ${String(reply.body["error"] ?? reply.status)}`);
	const repo = (await context.deps.substrate.index?.getGraph(graphId))?.repo ?? null;
	// `ledger` is the report's agreement word for the Databend head; `ledger_head` the head itself where the server sends it.
	const nodes = reply.body["nodes"] as readonly { node_id: string; state: string; node_seq: number; ledger: string; ledger_head?: { state: string; node_seq: number } | null }[];
	return new Map(
		nodes.map((node) => {
			const verdict = node.ledger === "diverged" ? "diverged" : node.ledger === "agreed" ? "agrees" : "unknown";
			return [
				node.node_id,
				{
					historyState: node.state,
					historySeq: node.node_seq,
					verdict,
					storeState: node.ledger_head?.state ?? (verdict === "agrees" ? node.state : "unknown"),
					storeSeq: node.ledger_head?.node_seq ?? (verdict === "agrees" ? node.node_seq : 0),
					repo,
				},
			];
		}),
	);
}

const nodeOf = async (context: ServerContext & { record: FeatureRecord<DivergenceData> }): Promise<NodeReading | undefined> => {
	const { graphId, nodeId } = context.record.data;
	return (await readGraph(context, graphId)).get(nodeId);
};

const agrees = async (context: ServerContext & { record: FeatureRecord<DivergenceData> }): Promise<string | null> =>
	(await nodeOf(context))?.verdict === "agrees" ? null : "no report shows the store agreeing with the history";

/**
 * Brings a graph's cases to its latest report. A diverged head opens one case per node whatever has restarted since; an
 * unavailable store opens and closes nothing.
 */
export async function reconcileDivergence(context: ServerContext, graphId: string): Promise<void> {
	await context.lock(`planning-divergence:${graphId}`, async () => {
		for (const [nodeId, node] of await readGraph(context, graphId)) {
			if (node.verdict === "unknown") continue;
			const key = `${graphId}|${nodeId}`;
			const known = await context.features.get<DivergenceData>(ID, key);
			if (known === null) {
				if (node.verdict === "diverged") {
					const made = await context.features.create<DivergenceData>(ID, { graphId, nodeId, repo: node.repo });
					if (!made.ok) throw new Error(made.error);
				}
				continue;
			}
			if (node.verdict === "agrees") await context.features.act(ID, key, known.state === "repairing" ? "verify" : "resolve");
			else if (known.state === "repairing") await context.features.act(ID, key, "fall-back");
			else if (known.state === "resolved") await context.features.act(ID, key, "reopen");
		}
	});
}

const Input = z.strictObject({ graphId: Id, nodeId: Id, repo: z.string().max(200).nullable() });
type Input = z.infer<typeof Input>;

export const divergenceCases: FeatureModule = feature<DivergenceData>({
	id: ID,
	read: "surface",
	create: creation<DivergenceData, Input>({
		role: "server",
		input: Input,
		key: (input) => `${input.graphId}|${input.nodeId}`,
		repo: (input) => input.repo,
		async guard(context) {
			const node = (await readGraph(context, context.input.graphId)).get(context.input.nodeId);
			return node?.verdict === "diverged" ? null : "the store does not contradict the history";
		},
		async data(context) {
			const { graphId, nodeId, repo } = context.input;
			const node = (await readGraph(context, graphId)).get(nodeId);
			if (node === undefined) throw new Error("the node cannot be read");
			return { graphId, nodeId, repo, store: "databend", historyState: node.historyState, storeState: node.storeState, historySeq: node.historySeq, storeSeq: node.storeSeq };
		},
		event: "planning.divergence.opened",
	}),
	actions: {
		take: action<DivergenceData, object>({
			from: ["detected"],
			to: "under_review",
			role: "operator",
			input: Empty,
			data: ({ record, actor }) => ({ ...record.data, reviewer: actor.surface }),
		}),
		repair: action<DivergenceData, { method: "supplement" | "supersede"; note: string }>({
			from: ["under_review"],
			to: "repairing",
			role: "operator",
			input: z.strictObject({ method: z.enum(["supplement", "supersede"]), note: Short }),
			guard: ({ deps }) => (typeof (deps.substrate as ContinuumRepairPort).repairContinuumStore === "function" ? null : "this server cannot append to the store, so no repair can be run"),
			data: ({ record, actor, input }) => ({ ...record.data, repair: { caseKey: record.key, method: input.method, approvedBy: actor.surface, note: input.note } }),
			async effect(context) {
				const { graphId, nodeId, repair } = context.moved.data;
				const port: ContinuumRepairPort = context.deps.substrate;
				let done = false;
				try {
					done = (await port.repairContinuumStore?.({ graphId, nodeId, method: repair?.method ?? "supplement" }))?.ok === true;
				} finally {
					// A repair that failed midway has at most appended: the case goes back to review.
					if (!done) await context.features.act(ID, context.moved.key, "fall-back");
				}
				await reconcileDivergence(context, graphId);
			},
		}),
		verify: action<DivergenceData, object>({ from: ["repairing"], to: "resolved", role: "server", input: Empty, guard: agrees, event: "planning.divergence.resolved" }),
		"fall-back": action<DivergenceData, object>({
			from: ["repairing"],
			to: "under_review",
			role: "server",
			input: Empty,
			guard: async (context) => ((await nodeOf(context))?.verdict === "agrees" ? "the store agrees with the history" : null),
		}),
		resolve: action<DivergenceData, object>({ from: ["detected"], to: "resolved", role: "server", input: Empty, guard: agrees, event: "planning.divergence.resolved" }),
		reopen: action<DivergenceData, object>({
			from: ["resolved"],
			to: "detected",
			role: "server",
			input: Empty,
			guard: async (context) => ((await nodeOf(context))?.verdict === "diverged" ? null : "the store does not contradict the history"),
			async data(context) {
				const { reviewer: _reviewer, repair: _repair, note: _note, ...rest } = context.record.data;
				const node = await nodeOf(context);
				return node === undefined ? rest : { ...rest, historyState: node.historyState, storeState: node.storeState, historySeq: node.historySeq, storeSeq: node.storeSeq };
			},
			event: "planning.divergence.opened",
		}),
		accept: action<DivergenceData, { note: string }>({
			from: ["under_review"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({ note: Short }),
			data: ({ record, input }) => ({ ...record.data, note: input.note }),
			event: "planning.divergence.accepted",
		}),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === "continuum.diverged",
		async handle(event, context) {
			if (event.graph_id !== null) await reconcileDivergence(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			const graphs = new Set((await allRecords<DivergenceData>(context, ID, { state: ["detected", "repairing"] })).map((record) => record.data.graphId));
			for (const graphId of graphs) await reconcileDivergence(context, graphId);
		},
	},
});
