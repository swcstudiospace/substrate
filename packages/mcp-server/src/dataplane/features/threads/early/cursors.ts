/** CF-THREADS-03: each surface's read position in a thread. The delivered items are the thread's `room.message` notes on the ledger. */
import { z } from "zod";
import { DELTA_ROOM_READ_DEFAULT, DELTA_ROOM_READ_MAX } from "../../../../delta-rooms.ts";
import { ROOM_MESSAGE_ACTION, ROOM_RECORD_IDS_MAX, roomRecordSession } from "../../../../room-record.ts";
import type { Surface } from "../../../../types.ts";
import type { ThreadReadCursor } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureApi, type FeatureDeps, query, type ServerContext, writerOf } from "../../../engine/types.ts";
import { BINDINGS, type BindingData, bindingKey, externalIdOf } from "./bindings.ts";
import { emptySchema, graphIdSchema, grantRefusal, idSchema, payloadText } from "./shared.ts";

export const CURSORS = "CF-THREADS-03";
export const CURSOR_PAGE = DELTA_ROOM_READ_DEFAULT;

export type CursorData = ThreadReadCursor & { graphId: string; source: "inbox" | "room" };

interface Item {
	message_id: string;
	from: string | null;
	sent_at: string | null;
}

/** The thread's delivered items after `after`, oldest first; all of them when `after` is empty or older than the ledger page. */
async function itemsAfter(deps: FeatureDeps, threadId: string, after: string): Promise<Item[]> {
	const notes = await deps.ledger({ session_id: roomRecordSession(threadId), limit: ROOM_RECORD_IDS_MAX });
	const items = new Map<string, Item>();
	for (let index = notes.length - 1; index >= 0; index -= 1) {
		const note = notes[index];
		if (note === undefined || writerOf(note) !== "server") continue;
		const id = payloadText(note, "message_id");
		if (note.payload["action"] === ROOM_MESSAGE_ACTION && id !== null && !items.has(id)) items.set(id, { message_id: id, from: payloadText(note, "from"), sent_at: payloadText(note, "sent_at") });
	}
	const all = [...items.values()];
	return all.slice(all.findIndex((item) => item.message_id === after) + 1);
}

/** Why `threadId` is not the task's room, or this surface's inbox in it, as the registry binds them; null when it is. */
async function threadRefusal(features: FeatureApi, graphId: string, threadId: string, source: "inbox" | "room", surface: Surface): Promise<string | null> {
	const binding = await features.get<BindingData>(BINDINGS, bindingKey(externalIdOf(graphId, source === "inbox" ? surface : null)));
	const thread = binding?.state === "bound" || binding?.state === "archived" ? (source === "inbox" ? binding.data.inbox : binding.data.room) : null;
	return thread === threadId ? null : "thread_id is not a thread of this task that the surface reads";
}

async function refresh({ deps, features }: ServerContext, key: string): Promise<void> {
	let record = await features.get<CursorData>(CURSORS, key);
	if (record?.state === "current") {
		const moved = await features.act<CursorData>(CURSORS, key, "deliver");
		if (moved.ok) record = moved.record;
	}
	if (record?.state === "behind" && (await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).length > CURSOR_PAGE) await features.act(CURSORS, key, "overflow");
}

export const cursorModule = feature<CursorData>({
	id: CURSORS,
	create: creation({
		role: "surface",
		input: z.object({ graph_id: graphIdSchema, thread_id: idSchema, source: z.enum(["inbox", "room"]) }),
		key: (input, actor) => `${input.thread_id}|${actor.surface}`,
		guard: async ({ input, actor, deps, features }) => grantRefusal(deps, actor.surface, input.graph_id, "read") ?? (await threadRefusal(features, input.graph_id, input.thread_id, input.source, actor.surface)),
		data: ({ input, actor, deps }): CursorData => ({ threadId: input.thread_id, surface: actor.surface, lastItemId: "", unread: 0, updatedAt: deps.now().toISOString(), graphId: input.graph_id, source: input.source }),
		effect: (context) => refresh(context, context.record.key),
	}),
	actions: {
		deliver: action<CursorData, Record<string, never>>({
			from: ["current"],
			to: "behind",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps }) => ((await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).length > 0 ? null : "no newer item was delivered"),
			data: async ({ record, deps }) => ({ ...record.data, unread: (await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).length, updatedAt: deps.now().toISOString() }),
		}),
		overflow: action<CursorData, Record<string, never>>({
			from: ["behind"],
			to: "overflowed",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps }) => ((await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).length > CURSOR_PAGE ? null : "unread fits in one page"),
			data: async ({ record, deps }) => ({ ...record.data, unread: (await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).length, updatedAt: deps.now().toISOString() }),
		}),
		// Only the newest item is acknowledged, from `behind` or after paging an overflow, so a late older one never moves the cursor back.
		ack: action<CursorData, { last_item_id: string }>({
			from: ["behind", "overflowed"],
			to: "current",
			role: "surface",
			input: z.object({ last_item_id: idSchema }),
			guard: async ({ record, input, actor, deps }) => {
				if (!actor.isServer && actor.surface !== record.data.surface) return "a surface moves only its own cursor";
				const newest = (await itemsAfter(deps, record.data.threadId, record.data.lastItemId)).at(-1)?.message_id;
				return input.last_item_id === newest ? null : "not the newest item: page to it, then acknowledge it";
			},
			data: ({ record, input, deps }) => ({ ...record.data, lastItemId: input.last_item_id, unread: 0, updatedAt: deps.now().toISOString() }),
			effect: (context) => refresh(context, context.moved.key),
			event: "room.read.advanced",
		}),
	},
	queries: {
		page: query({
			role: "surface",
			input: z.object({ graph_id: graphIdSchema, thread_id: idSchema, source: z.enum(["inbox", "room"]), after: idSchema.optional(), limit: z.number().int().min(1).max(DELTA_ROOM_READ_MAX).optional() }),
			run: async ({ input, actor, deps, features }) => {
				const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
				if (denied !== null) return { refused: denied };
				const limit = input.limit ?? CURSOR_PAGE;
				const newest = async (): Promise<Array<{ message_id?: unknown; text?: unknown }>> => {
					const read = await deps.substrate.roomRead(actor.surface, { graph_id: input.graph_id, source: input.source, limit: DELTA_ROOM_READ_MAX });
					return read.status === 200 && Array.isArray(read.body["messages"]) ? read.body["messages"] : [];
				};
				let after = input.after;
				try {
					const foreign = await threadRefusal(features, input.graph_id, input.thread_id, input.source, actor.surface);
					if (foreign !== null) return { refused: foreign };
					after ??= (await features.get<CursorData>(CURSORS, `${input.thread_id}|${actor.surface}`))?.data.lastItemId ?? "";
				} catch {
					return { unread: "unknown", items: (await newest()).slice(-limit) };
				}
				const unread = await itemsAfter(deps, input.thread_id, after);
				const texts = new Map((await newest()).map((message) => [message.message_id, message.text]));
				const items = unread.slice(0, limit).map((item) => {
					const text = texts.get(item.message_id);
					return typeof text === "string" ? { ...item, text } : item;
				});
				return { items, next_after: items.at(-1)?.message_id ?? after, remaining: unread.length - items.length, unread: unread.length };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === ROOM_MESSAGE_ACTION,
		handle: async (event, context) => {
			const thread = payloadText(event, "thread_id");
			if (thread === null) return;
			for (const record of await context.features.list(CURSORS, { keyPrefix: `${thread}|`, state: ["current", "behind"] })) await refresh(context, record.key);
		},
	},
});
