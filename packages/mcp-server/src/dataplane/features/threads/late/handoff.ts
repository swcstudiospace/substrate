/** CF-THREADS-16 (structured in-room handoff) and CF-THREADS-17 (tracked asks with due times). */
import { z } from "zod";
import type { GraphNode, Surface } from "../../../../types.ts";
import type { ArtefactRef, ThreadAsk, ThreadHandoff } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureDeps, type FeatureModule, type FeatureRecord, feature, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { deliveredText, graphId, guarded, id, mayRead, nothing, recordedMessage, recordedMessages, sha256, surfaceName } from "./shared.ts";

export const HANDOFF = "CF-THREADS-16";
export const ASK = "CF-THREADS-17";

type HandoffData = ThreadHandoff & { expiresAt: string };
type AskData = ThreadAsk & { graphId: string; threadId: string };

async function graphNodes(deps: FeatureDeps, graph: string): Promise<Map<string, GraphNode>> {
	const index = deps.substrate.index;
	if (index === null || index === undefined) throw new Error("the graph index is not configured");
	const view = await index.getGraph(graph);
	return new Map((view?.nodes ?? []).map((node) => [node.node_id, node]));
}

const holds = (node: GraphNode, surface: string, epoch: number, now: Date): boolean =>
	node.claimed_by === surface && node.lease_epoch === epoch && node.lease_expires_at !== null && Date.parse(node.lease_expires_at) > now.getTime();

const takenBy = (node: GraphNode, surface: string, session: string): boolean => node.claimed_by === surface && node.claim_session === session;

/**
 * Moves every node's lease to the recipient through the graph's own fenced release and claim. Nodes it already holds are
 * left alone, so a retry finishes an interrupted move. When one node cannot move, every node this call moved goes back to
 * its sender, under a new lease epoch.
 */
async function moveNodes(deps: FeatureDeps, data: HandoffData, to: Surface, session: string): Promise<string | null> {
	const nodes = await graphNodes(deps, data.graphId);
	const from = data.fromSurface as Surface;
	for (const nodeId of data.nodeIds) {
		const node = nodes.get(nodeId);
		if (node === undefined) return `stale: node ${nodeId} is gone`;
		if (takenBy(node, to, session)) continue;
		if (!holds(node, from, data.leaseEpoch, deps.now())) return `stale: the lease on ${nodeId} moved past the offered epoch`;
	}
	const moved: MovedNode[] = [];
	let problem: string | null = null;
	try {
		for (const nodeId of data.nodeIds) {
			const node = nodes.get(nodeId);
			if (node === undefined || takenBy(node, to, session)) continue;
			const released = await deps.substrate.releaseNode(data.graphId, nodeId, { lease_id: node.lease_id }, from);
			if (!released.released) {
				problem = `stale: ${nodeId} could not be released by the sender`;
				break;
			}
			moved.push({ nodeId, fromSession: node.claim_session });
			if (!(await deps.substrate.claimNode(data.graphId, nodeId, to, session, to)).claimed) {
				problem = `the recipient could not claim ${nodeId}`;
				break;
			}
		}
	} catch (cause) {
		await giveBack(deps, data, to, moved);
		throw cause;
	}
	if (problem === null) return null;
	const stranded = await giveBack(deps, data, to, moved);
	return stranded.length === 0 ? problem : `${problem}; not returned to the sender: ${stranded.join(", ")}`;
}

type MovedNode = { readonly nodeId: string; readonly fromSession: string | null };

/** Returns released nodes to the sender's session, and names those it could not. */
async function giveBack(deps: FeatureDeps, data: HandoffData, to: Surface, moved: readonly MovedNode[]): Promise<string[]> {
	if (moved.length === 0) return [];
	const from = data.fromSurface as Surface;
	const nodes = await graphNodes(deps, data.graphId);
	const stranded: string[] = [];
	for (const { nodeId, fromSession } of moved) {
		const node = nodes.get(nodeId);
		if (node?.claimed_by === to) await deps.substrate.releaseNode(data.graphId, nodeId, { lease_id: node.lease_id }, to);
		if (fromSession === null || !(await deps.substrate.claimNode(data.graphId, nodeId, from, fromSession, from)).claimed) stranded.push(nodeId);
	}
	return stranded;
}

async function artefactRefs(context: ServerContext, graph: string, digests: readonly string[]): Promise<ArtefactRef[] | null> {
	const refs: ArtefactRef[] = [];
	for (const hash of digests) {
		const record = await context.features.get<ArtefactRef>("CF-THREADS-22", `${hash}|${graph}`);
		if (record === null || (record.state !== "stored" && record.state !== "verified")) return null;
		const { sha256: found, mediaType, bytes, uri } = record.data;
		refs.push({ sha256: found, mediaType, bytes, uri });
	}
	return refs;
}

const offerInput = z
	.object({ graph_id: graphId, to_surface: surfaceName, node_ids: z.array(id).min(1).max(20), lease_epoch: z.number().int().min(0), ttl_s: z.number().int().min(60).max(86_400), artefacts: z.array(sha256).max(10).default([]) })
	.strict();

const handoffModule = feature<HandoffData>({
	id: HANDOFF,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.fromSurface || actor.surface === record.data.toSurface,
	create: creation({
		role: "surface",
		input: offerInput,
		key: (input, actor) => `${input.graph_id}|${actor.surface}|${input.lease_epoch}`,
		guard: (context) =>
			guarded("the graph index", async () => {
				const { input, actor, deps } = context;
				if (input.to_surface === actor.surface) return "a handoff goes to another surface";
				if (!(await mayRead(deps, input.to_surface, input.graph_id))) return "the recipient may not read this task";
				const nodes = await graphNodes(deps, input.graph_id);
				for (const nodeId of input.node_ids) {
					const node = nodes.get(nodeId);
					if (node === undefined || !holds(node, actor.surface, input.lease_epoch, deps.now())) return `only the current lease holder offers: ${nodeId} is not held at epoch ${input.lease_epoch}`;
				}
				return (await artefactRefs(context, input.graph_id, input.artefacts)) === null ? "an artefact reference names no stored artefact" : null;
			}),
		data: async (context) => {
			const { input, actor, deps } = context;
			return {
				handoffId: `${input.graph_id}|${actor.surface}|${input.lease_epoch}`,
				graphId: input.graph_id,
				fromSurface: actor.surface,
				toSurface: input.to_surface,
				nodeIds: input.node_ids,
				leaseEpoch: input.lease_epoch,
				artefactRefs: (await artefactRefs(context, input.graph_id, input.artefacts)) ?? [],
				expiresAt: new Date(deps.now().getTime() + input.ttl_s * 1000).toISOString(),
			};
		},
		event: "handoff.offered",
		effect: async ({ record, deps, actor }) => {
			const data = record.data;
			// A refused or unsent post leaves the offer standing: the recipient's `brief` query carries it.
			await deps.substrate.roomPost(actor.surface, { graph_id: data.graphId, to: data.toSurface, text: `handoff offered: ${record.key} (${data.nodeIds.length} node(s), expires ${data.expiresAt})` });
		},
	}),
	actions: {
		accept: action<HandoffData, { session_id: string }>({
			from: ["offered"],
			to: "accepted",
			role: "peer",
			input: z.object({ session_id: id }).strict(),
			guard: ({ record, input, actor, deps }) =>
				guarded("the graph index", async () => {
					if (actor.surface !== record.data.toSurface) return "only the named recipient accepts";
					if (deps.now().getTime() >= Date.parse(record.data.expiresAt)) return "the offer expired";
					return moveNodes(deps, record.data, actor.surface, input.session_id);
				}),
			event: "handoff.accepted",
		}),
		decline: action<HandoffData, unknown>({
			from: ["offered"],
			to: "declined",
			role: "peer",
			input: nothing,
			guard: ({ record, actor }) => (actor.surface === record.data.toSurface ? null : "only the named recipient declines"),
		}),
		expire: action<HandoffData, unknown>({
			from: ["offered"],
			to: "expired",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.expiresAt) ? null : "the offer has not expired"),
		}),
	},
	queries: {
		brief: query({
			role: "surface",
			input: nothing,
			run: async (context) => {
				const { actor, deps } = context;
				const handoffs = [];
				for await (const record of walkRecords<HandoffData>(context, HANDOFF, { state: "offered" })) {
					if (record.data.toSurface === actor.surface && Date.parse(record.data.expiresAt) > deps.now().getTime()) handoffs.push({ key: record.key, ...record.data });
				}
				return { handoffs };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const { features, deps } = context;
			for await (const record of walkRecords<HandoffData>(context, HANDOFF, { state: "offered" })) {
				if (deps.now().getTime() >= Date.parse(record.data.expiresAt)) await features.act(HANDOFF, record.key, "expire");
			}
		},
	},
});

const isOverdue = (record: FeatureRecord<AskData>, now: Date): boolean => record.state === "overdue" || (record.state === "asked" && now.getTime() >= Date.parse(record.data.dueAt));

const askModule = feature<AskData>({
	id: ASK,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.from || actor.surface === record.data.to,
	create: creation({
		role: "surface",
		input: z.object({ graph_id: graphId, thread_id: id, message_id: id, to: surfaceName, due_at: z.iso.datetime() }).strict(),
		key: (input) => `${input.thread_id}|${input.message_id}`,
		guard: async ({ input, actor, deps }) => {
			if (input.to === actor.surface) return "an ask goes to another surface";
			if (!(await mayRead(deps, actor.surface, input.graph_id)) || !(await mayRead(deps, input.to, input.graph_id))) return "asker and addressee must both read this task's room";
			return Date.parse(input.due_at) > deps.now().getTime() ? null : "due_at is in the past";
		},
		data: ({ input, actor }) => ({ askId: `${input.thread_id}|${input.message_id}`, graphId: input.graph_id, threadId: input.thread_id, messageId: input.message_id, from: actor.surface, to: input.to, dueAt: input.due_at, answerMessageId: null }),
		event: "room.ask",
	}),
	actions: {
		answer: action<AskData, { reply_message_id: string }>({
			from: ["asked", "overdue"],
			to: "answered",
			role: "surface",
			input: z.object({ reply_message_id: id }).strict(),
			guard: ({ record, input, actor, deps }) =>
				guarded("Delta or the ledger", async () => {
					const ask = record.data;
					if (!actor.isServer && actor.surface !== ask.to) return "only the addressee answers";
					const reply = (await recordedMessages(deps, ask.graphId)).find((message) => message.messageId === input.reply_message_id);
					if (reply === undefined || reply.from !== ask.to) return "no reply from the addressee with that id was delivered";
					const words = await deliveredText(deps, ask.graphId, reply.to, reply.messageId);
					return words?.text.includes(ask.messageId) === true ? null : "the reply does not name the ask";
				}),
			data: ({ record, input }) => ({ ...record.data, answerMessageId: input.reply_message_id }),
			event: "room.ask.answered",
		}),
		overdue: action<AskData, unknown>({
			from: ["asked"],
			to: "overdue",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.dueAt) ? null : "the ask is not due yet"),
			event: "room.ask.overdue",
		}),
		withdraw: action<AskData, unknown>({ from: ["asked"], to: "withdrawn", role: "owner", input: nothing }),
	},
	queries: {
		brief: query({
			role: "surface",
			input: nothing,
			run: async (context) => {
				const { actor, deps } = context;
				const now = deps.now();
				const asks = [];
				for await (const record of walkRecords<AskData>(context, ASK, { state: ["asked", "overdue"] })) {
					if (record.data.to === actor.surface) asks.push({ key: record.key, overdue: isOverdue(record, now), ...record.data });
				}
				return { asks };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload.action === "room.message",
		handle: async (event, context) => {
			const { features } = context;
			const reply = recordedMessage(event);
			if (reply === null) return;
			// The guard reads the reply and refuses the asks it does not name.
			for await (const record of walkRecords<AskData>(context, ASK, { state: ["asked", "overdue"] })) if (record.data.graphId === reply.graphId && record.data.to === reply.from) await features.act(ASK, record.key, "answer", { reply_message_id: reply.messageId });
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const { features, deps } = context;
			for await (const record of walkRecords<AskData>(context, ASK, { state: "asked" })) if (isOverdue(record, deps.now())) await features.act(ASK, record.key, "overdue");
		},
	},
});

export const HANDOFF_MODULES: readonly FeatureModule[] = [handoffModule, askModule];
