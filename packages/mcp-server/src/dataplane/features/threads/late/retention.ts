/** CF-THREADS-23 (room closure and retention) and CF-THREADS-24 (escalation relay to the parent task room). */
import { z } from "zod";
import { redact } from "../../../../redact.ts";
import type { Surface } from "../../../../types.ts";
import type { RoomEscalation, RoomRetention } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureDeps, type FeatureModule, type FeatureRecord, feature, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { taskBindings } from "../early/bindings.ts";
import { deliveredText, graphId, guarded, id, mayRead, nothing, readRoom, recordedMessage, recordedMessages } from "./shared.ts";

export const RETENTION = "CF-THREADS-23";
export const ESCALATION = "CF-THREADS-24";
const DAY_MS = 86_400_000;

type RetentionData = RoomRetention & { retentionDays: number; sealedAt: string | null };

/** Whether every node of the graph is completed; null when the graph cannot be read. */
async function landed(deps: FeatureDeps, graph: string): Promise<boolean | null> {
	const view = await deps.substrate.getGraph(graph);
	if (view === null) return null;
	return view.nodes.length > 0 && view.nodes.every((node) => node.state === "completed");
}

/** The newest accepted digest of the task, stored since it closed. */
async function finalDigest(context: Pick<ServerContext, "features" | "deps">, data: RetentionData): Promise<string | null> {
	let found: string | null = null;
	// Longest unchanged first, so the last match is the newest.
	for await (const record of walkRecords<{ graphId: string }>(context, "CF-THREADS-19", { state: "accepted" })) {
		if (record.data.graphId === data.graphId && record.updatedAt >= data.closedAt) found = record.key;
	}
	return found;
}

async function retireWatches(context: Pick<ServerContext, "features" | "deps">, graph: string): Promise<void> {
	for await (const watch of walkRecords<{ graphId: string }>(context, "CF-THREADS-04", { state: "armed" })) {
		if (watch.data.graphId === graph) await context.features.act("CF-THREADS-04", watch.key, "retire", { reason: "graph-closed" });
	}
}

async function advance({ features }: ServerContext, record: FeatureRecord<RetentionData>): Promise<void> {
	if (record.state === "active") await features.act(RETENTION, record.key, "begin_closing");
	else if (record.state === "closing") {
		if (!(await features.act(RETENTION, record.key, "reopen")).ok) await features.act(RETENTION, record.key, "seal");
	} else if (record.state === "sealed") await features.act(RETENTION, record.key, "expire");
}

const retentionModule = feature<RetentionData>({
	id: RETENTION,
	create: creation({
		role: "operator",
		input: z.object({ graph_id: graphId, closed_at: z.iso.datetime(), retention_days: z.number().int().min(1).max(3650) }).strict(),
		key: (input) => `${input.graph_id}|${input.closed_at}`,
		data: async ({ input, features }) => {
			const threads = (await taskBindings(features, input.graph_id)).map((record) => ({ room: record.data.room, inbox: record.data.inbox }));
			return { graphId: input.graph_id, threads, closedAt: input.closed_at, finalDigestId: null, retentionDays: input.retention_days, sealedAt: null };
		},
	}),
	actions: {
		begin_closing: action<RetentionData, unknown>({
			from: ["active"],
			to: "closing",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => guarded("the graph", async () => ((await landed(deps, record.data.graphId)) === true ? null : "the graph has not landed")),
			effect: (context) => retireWatches(context, context.record.data.graphId),
		}),
		reopen: action<RetentionData, unknown>({
			from: ["closing"],
			to: "active",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => guarded("the graph", async () => ((await landed(deps, record.data.graphId)) === false ? null : "the task has not reopened")),
		}),
		seal: action<RetentionData, unknown>({
			from: ["closing"],
			to: "sealed",
			role: "server",
			input: nothing,
			guard: (context) => guarded("the digest store", async () => ((await finalDigest(context, context.record.data)) === null ? "the final digest is not stored" : null)),
			data: async (context) => ({ ...context.record.data, finalDigestId: await finalDigest(context, context.record.data), sealedAt: context.deps.now().toISOString() }),
			event: "room.sealed",
		}),
		expire: action<RetentionData, unknown>({
			from: ["sealed"],
			to: "expired",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => {
				const sealed = record.data.sealedAt;
				return sealed !== null && deps.now().getTime() >= Date.parse(sealed) + record.data.retentionDays * DAY_MS ? null : "the retention window has not passed";
			},
			event: "room.expired",
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			for await (const record of walkRecords<RetentionData>(context, RETENTION, { state: ["active", "closing", "sealed"] })) await advance(context, record);
		},
	},
});

type EscalationData = RoomEscalation & { sender: Surface; threadId: string };

/** Whether some surface may read the parent room but not the child's scope. */
async function audienceWider(deps: FeatureDeps, child: string, parent: string): Promise<boolean> {
	for (const surface of deps.config.deltaRooms.surfaces) {
		if ((await mayRead(deps, surface, parent)) && !(await mayRead(deps, surface, child))) return true;
	}
	return false;
}

const marker = (key: string): string => `[escalation ${key}]`;

/** The copy in the parent room, by its marker; null when none is there. Throws when the room cannot be read. */
async function relayedCopy(deps: FeatureDeps, data: EscalationData, key: string): Promise<string | null> {
	const read = await readRoom(deps, data.sender, data.parentGraphId, "room");
	if (!read.ok) throw new Error(read.error);
	return read.messages.find((message) => message.text.startsWith(marker(key)))?.message_id ?? null;
}

const escalationModule = (() => {
	return feature<EscalationData>({
		id: ESCALATION,
		create: creation({
			role: "surface",
			input: z.object({ child_graph_id: graphId, parent_graph_id: graphId, thread_id: id, source_message_id: id }).strict(),
			key: (input) => `${input.child_graph_id}|${input.source_message_id}`,
			guard: ({ input, actor, deps }) =>
				guarded("the ledger", async () => {
					if (input.child_graph_id === input.parent_graph_id) return "the parent is another task";
					if (!(await mayRead(deps, actor.surface, input.child_graph_id)) || !(await mayRead(deps, actor.surface, input.parent_graph_id))) return "the sender must be granted both scopes";
					const messages = await recordedMessages(deps, input.child_graph_id);
					return messages.some((message) => message.messageId === input.source_message_id && message.threadId === input.thread_id) ? null : "no such message was delivered in the child task";
				}),
			data: ({ input, actor }) => ({ escalationId: `${input.child_graph_id}|${input.source_message_id}`, childGraphId: input.child_graph_id, parentGraphId: input.parent_graph_id, sourceMessageId: input.source_message_id, relayedMessageId: null, sender: actor.surface, threadId: input.thread_id }),
			effect: async ({ record, features }) => {
				const dropped = await features.act(ESCALATION, record.key, "drop");
				if (!dropped.ok) await features.act(ESCALATION, record.key, "relay");
			},
		}),
		actions: {
			relay: action<EscalationData, unknown>({
				from: ["raised"],
				to: "relayed",
				role: "owner",
				input: nothing,
				// One relay at a time across replicas; a later one finds the copy by its marker.
				guard: ({ record, deps, lock }) =>
					lock(`threads:escalation:${record.key}`, () =>
						guarded("Delta or the ledger", async () => {
							const data = record.data;
							if (await audienceWider(deps, data.childGraphId, data.parentGraphId)) return "the parent audience may not read the child scope";
							if ((await relayedCopy(deps, data, record.key)) !== null) return null;
							const source = (await recordedMessages(deps, data.childGraphId)).find((message) => message.messageId === data.sourceMessageId);
							const words = source === undefined ? null : await deliveredText(deps, data.childGraphId, source.to, source.messageId);
							if (words === null) return "Delta no longer returns the source message";
							const sent = await deps.substrate.roomPost(data.sender, { graph_id: data.parentGraphId, text: redact(`${marker(record.key)} ${words.text}`).slice(0, 4000) });
							return sent.status === 200 ? null : "the parent room did not accept the copy; it waits";
						}),
					),
				data: async ({ record, deps }) => ({ ...record.data, relayedMessageId: await relayedCopy(deps, record.data, record.key).catch(() => null) }),
				event: "room.escalated",
			}),
			drop: action<EscalationData, unknown>({
				from: ["raised"],
				to: "dropped",
				role: "server",
				input: nothing,
				guard: ({ record, deps }) => guarded("the access check", async () => ((await audienceWider(deps, record.data.childGraphId, record.data.parentGraphId)) ? null : "the parent audience may read the child scope")),
			}),
			resolve: action<EscalationData, { reply_message_id: string }>({
				from: ["relayed"],
				to: "resolved",
				role: "surface",
				input: z.object({ reply_message_id: id }).strict(),
				guard: ({ record, input, deps }) =>
					guarded("Delta or the ledger", async () => {
						const data = record.data;
						const answer = (await recordedMessages(deps, data.parentGraphId)).find((message) => message.messageId === input.reply_message_id);
						if (answer === undefined || answer.from === data.sender) return "no answer from a parent participant with that id was delivered";
						const words = await deliveredText(deps, data.parentGraphId, answer.to, answer.messageId);
						return words?.text.includes(record.key) === true ? null : "the answer does not name the escalation";
					}),
				event: "room.escalation.resolved",
			}),
		},
		observe: {
			wants: (event) => event.payload.action === "room.message",
			handle: async (event, context) => {
				const answer = recordedMessage(event);
				if (answer === null) return;
				for await (const record of walkRecords<EscalationData>(context, ESCALATION, { state: "relayed" })) {
					if (record.data.parentGraphId === answer.graphId) await context.features.act(ESCALATION, record.key, "resolve", { reply_message_id: answer.messageId });
				}
			},
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const { features } = context;
				for await (const record of walkRecords<EscalationData>(context, ESCALATION, { state: "raised" })) {
					if (!(await features.act(ESCALATION, record.key, "drop")).ok) await features.act(ESCALATION, record.key, "relay");
				}
			},
		},
	});
})();

export const RETENTION_MODULES: readonly FeatureModule[] = [retentionModule, escalationModule];
