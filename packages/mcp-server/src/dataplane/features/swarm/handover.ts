/** CF-SWARM-18: the previous worker's bounded context window, offered to the successor the lease names. */
import { z } from "zod";
import { assemble } from "../../../context-window/assemble.ts";
import type { AssembledItem, Assembly } from "../../../context-window/assemble.ts";
import { WINDOW_TTL_S } from "../../../context-window/store.ts";
import { contextWindowFor } from "../../../context-window/tool.ts";
import type { ContextWindow } from "../../../context-window/tool.ts";
import type { SubstrateConfig } from "../../../config.ts";
import type { GraphNode, Surface } from "../../../types.ts";
import type { SwarmHandoverPackage, SwarmWindowRef } from "../../catalogue/swarm.ts";
import { action, creation, feature, query } from "../../engine/types.ts";
import type { FeatureDeps, FeatureModule } from "../../engine/types.ts";
import { everyRecord } from "./shared.ts";

const ID = "CF-SWARM-18";

export type Completeness = "complete" | "partial" | "note-only";

export interface HandoverData extends Omit<SwarmHandoverPackage, "window"> {
	readonly graphId: string;
	readonly nodeId: string;
	readonly leaseEpoch: number;
	readonly from: { readonly surface: Surface; readonly sessionId: string };
	readonly window: SwarmWindowRef | null;
	/** The ids the summary kept; contents stay in the stream and are read only by the successor. */
	readonly itemIds: readonly string[];
	/** How many entries the budget left out. */
	readonly dropped: number;
	readonly source: "stream" | "ledger";
	readonly expiresAt: string;
	readonly successor: { readonly surface: Surface; readonly sessionId: string | null } | null;
	readonly context: Completeness | null;
}

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/);
const INPUT = z.object({
	graphId: id,
	nodeId: id,
	fromSessionId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:@-]{0,199}$/),
	leaseEpoch: z.number().int().min(0),
	note: z.string().min(1).max(4000),
	budgetTokens: z.number().int().min(100).max(100_000),
});
const NONE = z.object({}).strict();

async function nodeOf(deps: FeatureDeps, graphId: string, nodeId: string): Promise<GraphNode | null> {
	const graph = await deps.substrate.index?.getGraph(graphId);
	return graph?.nodes.find((node) => node.node_id === nodeId) ?? null;
}

/** The lease names a successor once a later claim than the packaged one holds the node. */
function successorOf(node: GraphNode | null, data: HandoverData): { surface: Surface; sessionId: string | null } | null {
	if (node === null || node.claimed_by === null || node.lease_epoch <= data.leaseEpoch || node.claim_session === data.from.sessionId) return null;
	return { surface: node.claimed_by, sessionId: node.claim_session };
}

export function handoverModule(windowOf: (config: SubstrateConfig) => ContextWindow = contextWindowFor): FeatureModule {
	/** The packaged window as it can be read now; `gone` when the stream cannot be read at all. */
	async function summarise(deps: FeatureDeps, data: HandoverData): Promise<Assembly & { gone: boolean }> {
		if (data.source === "ledger") {
			const events = await deps.ledger({ session_id: data.from.sessionId, graph_id: data.graphId, limit: 200 });
			const items = events.reverse().map((event) => ({ id: event.id, kind: "output" as const, text: event.summary, at: Date.parse(event.ts), truncated: false }));
			return { ...assemble(items, data.budgetTokens), gone: false };
		}
		const window = await windowOf(deps.config).window(data.from.surface, { session_id: data.from.sessionId, budget_tokens: data.budgetTokens });
		if (!window.ok || window.degraded) return { ...assemble([], data.budgetTokens), gone: true };
		return { ...window, gone: false };
	}

	/** What of the package is still there. Anything reconstructed, cut or missing is never "complete". */
	function completeness(data: HandoverData, present: readonly AssembledItem[]): Completeness {
		const live = new Set(present.map((item) => item.id));
		const kept = data.itemIds.filter((itemId) => live.has(itemId)).length;
		if (kept === 0) return "note-only";
		return kept === data.itemIds.length && data.dropped === 0 && data.source === "stream" ? "complete" : "partial";
	}

	return feature<HandoverData>({
		id: ID,
		create: creation<HandoverData, z.infer<typeof INPUT>>({
			role: "surface",
			input: INPUT,
			key: (input) => `${input.graphId}/${input.nodeId}:${input.leaseEpoch}`,
			guard: async ({ input, actor, deps }) => {
				const node = await nodeOf(deps, input.graphId, input.nodeId);
				if (node === null) return "the task is not on a readable graph, so its lease cannot be checked";
				if (node.lease_epoch !== input.leaseEpoch) return "that is not the task's current lease epoch";
				return actor.isServer || node.claimed_by === actor.surface ? null : "only the lease holder hands the task over";
			},
			data: ({ input, actor }) => ({
				taskId: `${input.graphId}/${input.nodeId}`,
				graphId: input.graphId,
				nodeId: input.nodeId,
				leaseEpoch: input.leaseEpoch,
				note: input.note,
				budgetTokens: input.budgetTokens,
				from: { surface: actor.surface, sessionId: input.fromSessionId },
				window: null,
				pinned: [],
				itemIds: [],
				dropped: 0,
				source: "stream",
				expiresAt: "",
				successor: null,
				context: null,
			}),
			effect: async ({ features, record }) => {
				await features.act(ID, record.key, "offer");
			},
		}),
		actions: {
			offer: action<HandoverData, z.infer<typeof NONE>>({
				from: ["packaging"],
				to: "offered",
				role: "owner",
				input: NONE,
				data: async ({ record, deps }) => {
					const { data } = record;
					const summary = await summarise(deps, data);
					const itemIds = summary.items.map((item) => item.id);
					return {
						...data,
						itemIds,
						pinned: summary.items.filter((item) => item.kind === "pinned" || item.kind === "steering").map((item) => item.id),
						dropped: summary.dropped.length,
						window: summary.gone
							? null
							: { sessionId: data.from.sessionId, streamId: `ctx:${data.from.surface}:${data.from.sessionId}`, fromSeq: 0, toSeq: Math.max(0, itemIds.length - 1), tokens: summary.used_tokens },
						expiresAt: new Date(deps.now().getTime() + WINDOW_TTL_S * 1000).toISOString(),
					};
				},
				event: "swarm.handover.offered",
			}),
			accept: action<HandoverData, z.infer<typeof NONE>>({
				from: ["offered"],
				to: "accepted",
				role: "surface",
				input: NONE,
				guard: async ({ record, actor, deps }) => {
					const successor = successorOf(await nodeOf(deps, record.data.graphId, record.data.nodeId), record.data);
					if (successor === null) return "no successor has claimed the task";
					return actor.isServer || successor.surface === actor.surface ? null : "only the successor named by the lease may accept";
				},
				data: async ({ record, deps }) => ({
					...record.data,
					successor: successorOf(await nodeOf(deps, record.data.graphId, record.data.nodeId), record.data),
					context: completeness(record.data, (await summarise(deps, record.data)).items),
				}),
				event: "swarm.handover.accepted",
			}),
			expire: action<HandoverData, z.infer<typeof NONE>>({
				from: ["offered"],
				to: "stale",
				role: "server",
				input: NONE,
				guard: async ({ record, deps }) => {
					if (Date.parse(record.data.expiresAt) <= deps.now().getTime()) return null;
					const summary = await summarise(deps, record.data);
					return !summary.gone && record.data.itemIds.length > 0 && completeness(record.data, summary.items) === "note-only" ? null : "the window has not expired";
				},
			}),
			rebuild: action<HandoverData, z.infer<typeof NONE>>({
				from: ["stale"],
				to: "packaging",
				role: "owner",
				input: NONE,
				guard: async ({ record, deps }) => {
					const events = await deps.ledger({ session_id: record.data.from.sessionId, graph_id: record.data.graphId, limit: 1 });
					return events.length === 0 ? "the ledger holds nothing to rebuild from" : null;
				},
				data: ({ record }) => ({ ...record.data, source: "ledger", window: null, itemIds: [], pinned: [], dropped: 0 }),
				effect: async ({ features, moved }) => {
					await features.act(ID, moved.key, "offer");
				},
			}),
		},
		queries: {
			window: query<{ key: string }>({
				role: "surface",
				input: z.object({ key: z.string().min(1).max(256) }),
				run: async ({ input, actor, features, deps }) => {
					const record = await features.get<HandoverData>(ID, input.key);
					if (record === null) return { allowed: false, problem: "no such handover" };
					const { data } = record;
					const successor = data.successor ?? successorOf(await nodeOf(deps, data.graphId, data.nodeId), data);
					if (successor?.surface !== actor.surface) return { allowed: false, problem: "only the successor named by the lease may read the window" };
					const summary = await summarise(deps, data);
					const kept = new Set(data.itemIds);
					const items = summary.items.filter((item) => kept.has(item.id));
					const context = completeness(data, items);
					return {
						allowed: true,
						note: data.note,
						context,
						complete: context === "complete",
						notice:
							context === "note-only"
								? "The previous context stream is gone: you have the note alone."
								: context === "partial"
									? `This context is incomplete${data.source === "ledger" ? " and was rebuilt from ledger summaries" : ""}; re-read what you depend on.`
									: null,
						items,
						used_tokens: items.reduce((sum, item) => sum + item.tokens, 0),
						budget_tokens: data.budgetTokens,
					};
				},
			}),
		},
		observe: {
			wants: (event) => event.kind === "claim" && event.graph_id !== null && event.node_id !== null,
			handle: async (event, { features }) => {
				for (const record of await features.list<HandoverData>(ID, { state: "offered", keyPrefix: `${event.graph_id}/${event.node_id}:`, limit: 20 })) await features.act(ID, record.key, "accept");
			},
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for (const record of await everyRecord<HandoverData>(context, ID, { state: "offered" })) await context.features.act(ID, record.key, "expire");
				for (const record of await everyRecord<HandoverData>(context, ID, { state: "stale" })) await context.features.act(ID, record.key, "rebuild");
			},
		},
	});
}

export const contextHandover: FeatureModule = handoverModule();
