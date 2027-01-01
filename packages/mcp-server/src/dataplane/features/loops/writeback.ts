/** CF-LOOPS-17: a phase that landed only after rework owes the estate one lesson. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { LoopWritebackObligation } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, query, type ServerContext, writerOf } from "../../engine/types.ts";
import { actionOf, eachRecord, GraphId, graphOf, isoNow, isRework, later, ledgerAll, moveOf, movesOf, NodeId, None, Reason, recordsOf, RepoInput, sha, SurfaceName } from "./shared.ts";

export const WRITEBACK = "CF-LOOPS-17";
export const LESSON_ACTION = "loop.lesson";
export const DUE_S = 86_400;

export type ObligationData = LoopWritebackObligation & { readonly surface: Surface };

const keyOf = (graphId: string, nodeId: string, mergedEventId: string): string => `${graphId}|${sha(nodeId, mergedEventId)}`;

/** The stored lesson event of the node's surface for this graph and node. */
async function lessonOf(context: ServerContext, data: ObligationData): Promise<string | undefined> {
	const events = await ledgerAll(context.deps, { graph_id: data.graphId, action: LESSON_ACTION });
	return events.find((event) => (event.node_id ?? event.payload["node_id"]) === data.nodeId && writerOf(event) === data.surface)?.id;
}

async function open(context: ServerContext, graphId: string, mergedEventId: string): Promise<void> {
	const moves = await movesOf(context, graphId);
	const merged = moves.find((move) => move.eventId === mergedEventId);
	if (merged === undefined || merged.to !== "PHASE_MERGED") return;
	const causes = moves.filter((move) => move.nodeId === merged.nodeId && move.seq < merged.seq && isRework(move)).map((move) => `sent back from review at seq ${move.seq}`);
	if (causes.length === 0) return;
	const graph = await graphOf(context, graphId);
	const writer = merged.writer === null || merged.writer === "server" ? merged.surface : merged.writer;
	await context.features.create(WRITEBACK, { graphId, repo: graph?.repo ?? null, nodeId: merged.nodeId, mergedEventId, reworkCauses: causes.slice(0, 20), surface: writer });
}

/** Written when the lesson is stored (late or not), else overdue once due. */
async function follow(context: ServerContext, key: string): Promise<void> {
	const written = await context.features.act(WRITEBACK, key, "written", {});
	if (!written.ok) await context.features.act(WRITEBACK, key, "overdue", {});
}

const owed = z.strictObject({ graphId: GraphId, repo: RepoInput, nodeId: NodeId, mergedEventId: z.string().max(200), reworkCauses: z.array(z.string().max(500)).max(20), surface: SurfaceName });

export const writebackModule = feature<ObligationData>({
	id: WRITEBACK,
	read: "surface",
	create: creation<ObligationData, z.output<typeof owed>>({
		role: "server",
		input: owed,
		key: (input) => keyOf(input.graphId, input.nodeId, input.mergedEventId),
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data }, ...context }) => ({ ...data, dueAt: later(isoNow(context), DUE_S) }),
		event: "loops.writeback.owed",
	}),
	actions: {
		written: action<ObligationData, z.output<typeof None>>({
			from: ["owed", "overdue"],
			to: "written",
			role: "surface",
			input: None,
			guard: async (context) => ((await lessonOf(context, context.record.data)) === undefined ? "no lesson event of the node's surface references this graph and node" : null),
			data: async (context) => {
				const lessonEventId = await lessonOf(context, context.record.data);
				return { ...context.record.data, ...(lessonEventId === undefined ? {} : { lessonEventId }) };
			},
			event: "loops.writeback.written",
		}),
		overdue: action<ObligationData, z.output<typeof None>>({
			from: ["owed"],
			to: "overdue",
			role: "server",
			input: None,
			guard: async (context) => {
				if (context.deps.now().getTime() < Date.parse(context.record.data.dueAt)) return "not yet due";
				return (await lessonOf(context, context.record.data)) === undefined ? null : "the lesson is stored";
			},
			event: "loops.writeback.overdue",
		}),
		waive: action<ObligationData, { reason: string }>({
			from: ["owed", "overdue"],
			to: "waived",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => (actor.isOperator || actor.surface !== record.data.surface ? null : "a peer or an operator waives a lesson"),
			data: ({ record, input }) => ({ ...record.data, waiverReason: input.reason }),
			event: "loops.writeback.waived",
		}),
	},
	queries: {
		overdue: query<{ surface?: Surface | undefined; repo: string | null }>({
			role: "surface",
			input: z.strictObject({ surface: SurfaceName.optional(), repo: RepoInput }),
			run: async (context) => {
				const surface = context.input.surface ?? context.actor.surface;
				// Scope was checked on the repo named, so only that repo's obligations are listed.
				const records = await recordsOf<ObligationData>(context, WRITEBACK, { state: "overdue" });
				return records.filter((record) => record.data.surface === surface && record.repo === context.input.repo).map(({ data }) => ({ graphId: data.graphId, nodeId: data.nodeId, dueAt: data.dueAt, reworkCauses: data.reworkCauses }));
			},
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && (actionOf(event) === LESSON_ACTION || (actionOf(event) === "loop.transition" && event.payload["to_state"] === "PHASE_MERGED")),
		handle: async (event, context) => {
			if (event.graph_id === null) return;
			if (actionOf(event) === "loop.transition") {
				if (moveOf(event) !== null) await open(context, event.graph_id, event.id);
				return;
			}
			await eachRecord<ObligationData>(context, WRITEBACK, { keyPrefix: `${event.graph_id}|`, state: ["owed", "overdue"] }, async (record: FeatureRecord<ObligationData>) => {
				await context.features.act(WRITEBACK, record.key, "written", {});
			});
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const since = new Date(context.deps.now().getTime() - 86_400_000).toISOString();
			for (const event of await ledgerAll(context.deps, { action: "loop.transition", since })) {
				if (event.graph_id !== null && event.payload["to_state"] === "PHASE_MERGED") await open(context, event.graph_id, event.id);
			}
			await eachRecord<ObligationData>(context, WRITEBACK, { state: ["owed", "overdue"] }, (record) => follow(context, record.key));
		},
	},
});
