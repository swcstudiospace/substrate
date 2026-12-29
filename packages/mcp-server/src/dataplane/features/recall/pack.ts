/** CF-RECALL-08: what similar nodes, lessons and failures taught, gathered before a node is planned. */
import { z } from "zod";
import { nodeSuffix } from "../../../phase-entry.ts";
import type { RecallPhasePack, RecallPhasePackItem } from "../../catalogue/recall.ts";
import { action, creation, feature, walkRecords, type ServerContext } from "../../engine/types.ts";
import { digest, SURFACE_SCHEMA } from "./shared.ts";

export const PACK = "CF-RECALL-08";
const MAX_ITEMS = 5;

export interface PackData extends RecallPhasePack {
	readonly builtFor: z.infer<typeof SURFACE_SCHEMA>;
	readonly items: readonly RecallPhasePackItem[];
	/** Sources that could not be read; non-empty means the pack is partial. */
	readonly unreadable: readonly string[];
}

interface Sources {
	readonly items: readonly RecallPhasePackItem[];
	readonly unreadable: readonly string[];
	readonly sourceDigest: string;
}

type NodeRef = Pick<PackData, "graphId" | "nodeId" | "phase" | "builtFor">;

async function readSources(context: ServerContext, node: NodeRef): Promise<Sources> {
	const { substrate } = context.deps;
	const items: RecallPhasePackItem[] = [];
	const unreadable: string[] = [];

	const prior = await substrate.phaseEntryReply({ surface: node.builtFor }, { graph_id: node.graphId, node_id: node.nodeId, limit: MAX_ITEMS }).catch(() => null);
	const similar = prior?.status === 200 ? (prior.body["similar"] as readonly { graph_id: string; node_id: string; state: string | null }[]) : null;
	if (similar === null) unreadable.push("prior-node");
	else for (const row of similar) items.push({ source: "prior-node", ref: `${row.graph_id}/${row.node_id}`, text: `${row.node_id} ended ${row.state ?? "unknown"}` });

	const lessons = await substrate.insightLessons(node.builtFor).catch(() => null);
	if (lessons?.ok !== true) unreadable.push("lesson");
	else for (const entry of lessons.data.slice(0, MAX_ITEMS)) items.push({ source: "lesson", ref: entry.id, text: entry.text.slice(0, 500) });

	const failures = await substrate.insightFailures(node.builtFor).catch(() => null);
	if (failures?.ok !== true) unreadable.push("failure-pattern");
	else {
		const suffix = nodeSuffix(node.nodeId);
		const relevant = failures.data.filter((pattern) => pattern.phases[suffix] !== undefined || pattern.phases[node.phase] !== undefined);
		for (const pattern of relevant.slice(0, MAX_ITEMS)) items.push({ source: "failure-pattern", ref: pattern.pattern, text: pattern.exemplar.slice(0, 500) });
	}
	return { items, unreadable, sourceDigest: digest(...items.map((item) => `${item.source} ${item.ref} ${item.text}`), ...unreadable) };
}

const INPUT = z.object({ graphId: z.string().min(1).max(128), nodeId: z.string().min(1).max(128), phase: z.enum(["discuss", "plan"]), kind: z.string().max(32).default("node"), surface: SURFACE_SCHEMA, repo: z.string().max(200).optional() });

/** One record per node, phase and surface; it rebuilds only when its source digest changes. */
const packKey = (node: { graphId: string; nodeId: string; phase: string; surface: string }): string => `${node.graphId}|${node.nodeId}|${node.phase}|${node.surface}`;

/** The pack a brief for the claiming surface carries: built if needed, rebuilt if stale, then marked delivered. */
export async function packForBrief(context: ServerContext, request: z.input<typeof INPUT>): Promise<PackData | null> {
	let record = await context.features.get<PackData>(PACK, packKey(request));
	if (record === null) {
		const made = await context.features.create<PackData>(PACK, request);
		if (!made.ok) return null;
		record = made.record;
	}
	if (record.state === "stale") await context.features.act(PACK, record.key, "reassemble");
	await context.features.act(PACK, record.key, "build");
	const delivered = await context.features.act<PackData>(PACK, record.key, "deliver", { surface: request.surface });
	if (delivered.ok) return delivered.record.data;
	const current = await context.features.get<PackData>(PACK, record.key);
	return current?.state === "delivered" ? current.data : null;
}

export const packModule = feature<PackData>({
	id: PACK,
	// Lessons are read under the grants of the surface the pack is for, so only that surface reads them back.
	read: (actor, record) => actor.isOperator || actor.surface === record.data.builtFor,
	create: creation({
		role: "server",
		input: INPUT,
		key: packKey,
		repo: (input) => input.repo,
		data: ({ input }) => ({ graphId: input.graphId, nodeId: input.nodeId, phase: input.phase, kind: input.kind, builtFor: input.surface, sourceDigest: "", items: [], unreadable: [] }),
	}),
	actions: {
		build: action({
			from: ["assembling"],
			to: "ready",
			role: "server",
			input: z.object({}),
			data: async (context) => ({ ...context.record.data, ...(await readSources(context, context.record.data)) }),
			event: "recall.pack.built",
		}),
		deliver: action({
			from: ["ready"],
			to: "delivered",
			role: "server",
			input: z.object({ surface: SURFACE_SCHEMA }),
			guard: async (context) => {
				const { data } = context.record;
				const graph = await context.deps.substrate.getGraph(data.graphId, context.input.surface);
				const node = graph?.nodes.find((candidate) => candidate.node_id === data.nodeId);
				return node?.claimed_by === context.input.surface && context.input.surface === data.builtFor ? null : "the brief's session does not claim this node";
			},
			event: "recall.pack.delivered",
		}),
		mark_stale: action({
			from: ["ready", "delivered"],
			to: "stale",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await readSources(context, context.record.data)).sourceDigest !== context.record.data.sourceDigest ? null : "the sources are unchanged"),
			event: "recall.pack.stale",
		}),
		reassemble: action({
			from: ["stale"],
			to: "assembling",
			role: "server",
			input: z.object({}),
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for await (const record of walkRecords<PackData>(context, PACK, { state: ["assembling", "ready", "delivered"] })) {
				if (record.state !== "assembling") {
					const stale = await context.features.act(PACK, record.key, "mark_stale");
					if (!stale.ok) continue;
					await context.features.act(PACK, record.key, "reassemble");
				}
				await context.features.act(PACK, record.key, "build");
			}
		},
	},
});
