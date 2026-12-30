/** CF-THREADS-01: the durable external-id to Delta thread-id registry. */
import { z } from "zod";
import { DELTA_ROOM_SOURCE } from "../../../../delta-rooms.ts";
import { ROOM_POST_FAILED_ACTION } from "../../../../room-record.ts";
import { GRAPH_ID_PATTERN, type Surface } from "../../../../types.ts";
import type { ThreadBinding } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureApi, type FeatureRecord, type Outcome, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, grantRefusal, idSchema, payloadText, replyProblem, surfaceSchema } from "./shared.ts";

export const BINDINGS = "CF-THREADS-01";

/** The record holds `state` and `version`. */
export type BindingData = Omit<ThreadBinding, "state" | "version">;

const GRAPH_CLOSED: ReadonlySet<string> = new Set(["done", "completed", "closed", "merged", "cancelled", "abandoned"]);
const THREAD_GONE = /not[-_ ]?found|unknown[-_ ]?thread|no[-_ ]such[-_ ]thread/i;

export function externalIdOf(graphId: string, surface: string | null): string {
	return surface === null ? `room:${graphId}` : `agent:${graphId}:${surface}`;
}

export function bindingKey(externalId: string): string {
	return `${DELTA_ROOM_SOURCE}|${externalId}`;
}

/** The task and, for an inbox, the surface an external id names; null for any other id. */
export function parseExternalId(externalId: string): { graphId: string; surface: string | null } | null {
	const [kind, graphId, surface, extra] = externalId.split(":");
	if (graphId === undefined || extra !== undefined || !GRAPH_ID_PATTERN.test(graphId)) return null;
	if (kind === "room" && surface === undefined) return { graphId, surface: null };
	return kind === "agent" && surface !== undefined ? { graphId, surface } : null;
}

export async function graphClosed(context: ServerContext, graphId: string): Promise<boolean> {
	const graph = await context.deps.substrate.getGraph(graphId);
	return typeof graph?.status === "string" && GRAPH_CLOSED.has(graph.status);
}

/** Creates the binding, retrying an orphaned one and resolving an unresolved one: what `room_open` asks of the registry. */
export async function openRoom(features: FeatureApi, surface: Surface, graphId: string, inbox = false): Promise<Outcome<BindingData>> {
	const made = await features.create<BindingData>(BINDINGS, { graph_id: graphId, inbox, surface });
	if (!made.ok) return made;
	const { key } = made.record;
	const stored = (await features.get<BindingData>(BINDINGS, key)) ?? made.record;
	if (stored.state === "bound") return { ok: true, record: stored, replayed: made.replayed };
	if (stored.state === "orphaned") {
		const reopened = await features.act<BindingData>(BINDINGS, key, "reopen");
		if (!reopened.ok) return reopened;
	}
	const bound = await features.act<BindingData>(BINDINGS, key, "bind");
	if (bound.ok) return bound;
	const now = await features.get<BindingData>(BINDINGS, key);
	return now?.state === "bound" ? { ok: true, record: now, replayed: true } : bound;
}

const bindSchema = z.object({ thread_id: idSchema.optional() });
type BindInput = z.infer<typeof bindSchema>;
const answers = new WeakMap<BindInput, { room: string; inbox: string }>();

/** The task's room binding and its inbox bindings. The room is read by its exact key: its id may prefix another task's. */
export async function taskBindings(features: FeatureApi, graphId: string): Promise<FeatureRecord<BindingData>[]> {
	const room = await features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(graphId, null)));
	const inboxes = await features.list<BindingData>(BINDINGS, { keyPrefix: bindingKey(`agent:${graphId}:`) });
	return room === null ? inboxes : [room, ...inboxes];
}

export const bindingModule = feature<BindingData>({
	id: BINDINGS,
	create: creation({
		role: "surface",
		// `defer`: the caller binds itself (the Delta runner, which already holds Delta's reply).
		input: z.object({ graph_id: graphIdSchema, inbox: z.boolean().optional(), surface: surfaceSchema.optional(), defer: z.boolean().optional() }),
		key: (input, actor) => bindingKey(externalIdOf(input.graph_id, input.inbox === true ? (input.surface ?? actor.surface) : null)),
		guard: ({ input, actor, deps }) => {
			const surface = input.surface ?? actor.surface;
			// The server creates one for a call the service already let through.
			if (actor.isServer) return null;
			if (surface !== actor.surface) return "a surface binds only for itself";
			return input.defer === true ? "only the server defers a binding" : grantRefusal(deps, surface, input.graph_id, "write");
		},
		data: ({ input, actor }): BindingData => {
			const surface = input.surface ?? actor.surface;
			return { graphId: input.graph_id, surface, source: DELTA_ROOM_SOURCE, externalId: externalIdOf(input.graph_id, input.inbox === true ? surface : null), room: "", inbox: "" };
		},
		effect: async ({ input, record, features }) => {
			if (input.defer !== true) await features.act(BINDINGS, record.key, "bind");
		},
	}),
	actions: {
		bind: action<BindingData, BindInput>({
			from: ["resolving"],
			to: "bound",
			role: "surface",
			input: bindSchema,
			guard: async ({ record, input, actor, deps, features }) => {
				const denied = actor.isServer ? null : grantRefusal(deps, actor.surface, record.data.graphId, "write");
				if (denied !== null) return denied;
				const inbox = record.data.externalId.startsWith("agent:");
				if (input.thread_id !== undefined) {
					if (!actor.isServer) return "a thread id is taken only from Delta's own reply";
					const room = inbox ? (await features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(record.data.graphId, null))))?.data.room : input.thread_id;
					answers.set(input, { room: room ?? "", inbox: inbox ? input.thread_id : "" });
					return null;
				}
				const reply = await deps.substrate.roomOpen(record.data.surface as Surface, { graph_id: record.data.graphId });
				const { room, inbox: mine } = reply.body;
				if (reply.status !== 200 || typeof room !== "string" || typeof mine !== "string") return `delta-unavailable: ${replyProblem(reply.body)}`;
				answers.set(input, { room, inbox: mine });
				return null;
			},
			data: ({ record, input }) => ({ ...record.data, ...answers.get(input) }),
			event: "room.bound",
		}),
		orphan: action<BindingData, Record<string, never>>({
			from: ["bound"],
			to: "orphaned",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps }) => {
				const { graphId, externalId, surface, room, inbox } = record.data;
				const isInbox = externalId.startsWith("agent:");
				const read = await deps.substrate.roomRead(surface as Surface, { graph_id: graphId, source: isInbox ? "inbox" : "room", limit: 1 });
				if (read.status !== 200 && THREAD_GONE.test(replyProblem(read.body))) return null;
				const open = await deps.substrate.roomOpen(surface as Surface, { graph_id: graphId });
				if (open.status !== 200) return `cannot tell whether Delta knows the thread: ${replyProblem(open.body)}`;
				return open.body[isInbox ? "inbox" : "room"] === (isInbox ? inbox : room) ? "Delta still knows the thread" : null;
			},
			event: "room.orphaned",
		}),
		// The next `room_open` binds it again: binding here would re-enter the Delta call that asked for the thread.
		reopen: action<BindingData, Record<string, never>>({
			from: ["orphaned"],
			to: "resolving",
			role: "surface",
			input: emptySchema,
			guard: ({ record, actor, deps }) => (actor.isServer ? null : grantRefusal(deps, actor.surface, record.data.graphId, "write")),
			data: ({ record }) => ({ ...record.data, room: "", inbox: "" }),
		}),
		archive: action<BindingData, Record<string, never>>({
			from: ["bound"],
			to: "archived",
			role: "server",
			input: emptySchema,
			guard: async (context) => ((await graphClosed(context, context.record.data.graphId)) ? null : "the graph is not closed"),
		}),
	},
	queries: {
		threads: query({
			role: "surface",
			input: z.object({ graph_id: graphIdSchema }),
			run: async ({ input, actor, deps, features }) => {
				const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
				if (denied !== null) return { threads: [], refused: denied };
				const records = await taskBindings(features, input.graph_id);
				return { threads: records.map((record) => ({ ...record.data, state: record.state, version: record.version })) };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === ROOM_POST_FAILED_ACTION && THREAD_GONE.test(payloadText(event, "reason") ?? ""),
		handle: async (event, { features }) => {
			if (event.graph_id === null) return;
			for (const record of await taskBindings(features, event.graph_id)) if (record.state === "bound") await features.act(BINDINGS, record.key, "orphan");
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const { features } = context;
			for await (const record of walkRecords(context, BINDINGS, { state: "resolving" })) await features.act(BINDINGS, record.key, "bind");
			for await (const record of walkRecords<BindingData>(context, BINDINGS, { state: "bound" })) {
				if (await graphClosed(context, record.data.graphId)) await features.act(BINDINGS, record.key, "archive");
			}
		},
	},
});
