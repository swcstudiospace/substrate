/** CF-THREADS-18 (thread messages in the context window) and CF-THREADS-19 (cited thread digests into memory). */
import { z } from "zod";
import type { Surface } from "../../../../types.ts";
import type { ThreadContextSlice, ThreadDigest, ThreadReadCursor } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, feature, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { isForgotten } from "./forget.ts";
import { digest, graphId, guarded, id, mayRead, nothing, type ReadMessage, readRoom, recordedMessage, type RecordedMessage, recordedMessages } from "./shared.ts";

export const SLICE = "CF-THREADS-18";
export const DIGEST = "CF-THREADS-19";

type SliceData = Omit<ThreadContextSlice, "messages"> & { graphId: string; newestItemId: string; messageIds: string[] };

/** Instructions are always kept; the newest of the rest fill what is left of the budget. About four characters make a token. */
export function fitBudget(messages: readonly ReadMessage[], tokenBudget: number): { kept: ReadMessage[]; omitted: number } {
	const cost = (message: ReadMessage) => Math.ceil(message.text.length / 4);
	const keep = new Set(messages.filter((message) => message.instruction === true));
	let left = tokenBudget;
	for (const message of keep) left -= cost(message);
	for (let at = messages.length - 1; at >= 0; at--) {
		const message = messages[at];
		if (message === undefined || keep.has(message)) continue;
		if (cost(message) > left) break;
		left -= cost(message);
		keep.add(message);
	}
	return { kept: messages.filter((message) => keep.has(message)), omitted: messages.length - keep.size };
}

/** The room as the session's surface reads it now, or why it cannot. */
async function sliceRead(deps: FeatureDeps, data: { surface: string; graphId: string }): Promise<{ messages: ReadMessage[] } | string> {
	const read = await readRoom(deps, data.surface as Surface, data.graphId, "room");
	if (read.ok) return { messages: read.messages };
	return read.refused ? "the session's surface may no longer read this room" : "Delta did not answer; the turn proceeds without the slice";
}

const sliceModule = (() => {
	/** What the guard read, for `data` of the same creation: words are never stored. */
	const pending = new WeakMap<object, { messageIds: string[]; omitted: number }>();
	return feature<SliceData>({
		id: SLICE,
		create: creation({
			role: "surface",
			input: z.object({ graph_id: graphId, session_id: id, newest_item_id: id, token_budget: z.number().int().min(100).max(20_000) }).strict(),
			key: (input) => `${input.session_id}|${input.newest_item_id}`,
			guard: async ({ input, actor, deps, features }) => {
				const read = await sliceRead(deps, { surface: actor.surface, graphId: input.graph_id });
				if (typeof read === "string") return read;
				const readable: ReadMessage[] = [];
				for (const message of read.messages) if (!(await isForgotten(features, message.message_id))) readable.push(message);
				if (readable.at(-1)?.message_id !== input.newest_item_id) return "newest_item_id is not the newest message of the room";
				const { kept, omitted } = fitBudget(readable, input.token_budget);
				pending.set(input as object, { messageIds: kept.map((message) => message.message_id), omitted });
				return null;
			},
			data: ({ input, actor }) => {
				const slice = pending.get(input as object) ?? { messageIds: [], omitted: 0 };
				return { surface: actor.surface, sessionId: input.session_id, graphId: input.graph_id, newestItemId: input.newest_item_id, tokenBudget: input.token_budget, ...slice };
			},
		}),
		actions: {
			inject: action<SliceData, unknown>({
				from: ["assembled"],
				to: "injected",
				role: "owner",
				input: nothing,
				guard: async ({ record, deps }) => {
					const read = await sliceRead(deps, record.data);
					if (typeof read === "string") return read;
					return read.messages.at(-1)?.message_id === record.data.newestItemId ? null : "newer messages arrived; assemble a new slice";
				},
				event: "context.thread.injected",
			}),
			stale: action<SliceData, unknown>({
				from: ["assembled"],
				to: "stale",
				role: "server",
				input: nothing,
				guard: async ({ record, deps }) => {
					const read = await sliceRead(deps, record.data);
					if (typeof read === "string") return read;
					return read.messages.at(-1)?.message_id === record.data.newestItemId ? "no newer message arrived" : null;
				},
			}),
			consume: action<SliceData, unknown>({
				from: ["injected"],
				to: "consumed",
				role: "owner",
				input: nothing,
				guard: async (context) => {
					const { record, deps } = context;
					const data = record.data;
					const mine: FeatureRecord<ThreadReadCursor & { graphId: string }>[] = [];
					for await (const cursor of walkRecords<ThreadReadCursor & { graphId: string }>(context, "CF-THREADS-03", { owner: data.surface as Surface })) {
						if (cursor.data.graphId === data.graphId && cursor.data.surface === data.surface) mine.push(cursor);
					}
					if (mine.some((cursor) => cursor.data.lastItemId === data.newestItemId)) return null;
					const read = await sliceRead(deps, data);
					if (typeof read === "string") return read;
					const newest = read.messages.findIndex((message) => message.message_id === data.newestItemId);
					const passed = newest >= 0 && mine.some((cursor) => read.messages.findIndex((message) => message.message_id === cursor.data.lastItemId) >= newest);
					return passed ? null : "the read cursor has not advanced past the slice";
				},
			}),
		},
		queries: {
			messages: query({
				role: "surface",
				input: z.object({ key: z.string().min(1).max(256) }).strict(),
				run: async ({ input, actor, deps, features }) => {
					const record = await features.get<SliceData>(SLICE, input.key);
					if (record === null || record.owner !== actor.surface || record.state !== "injected") return { messages: [] };
					const read = await sliceRead(deps, record.data);
					if (typeof read === "string") return { messages: [], note: read };
					const wanted = new Set(record.data.messageIds);
					const messages: ReadMessage[] = [];
					for (const message of read.messages) if (wanted.has(message.message_id) && !(await isForgotten(features, message.message_id))) messages.push(message);
					return { messages, omitted: record.data.omitted };
				},
			}),
		},
		observe: {
			wants: (event) => event.payload.action === "room.message",
			handle: async (event, context) => {
				const { features } = context;
				const message = recordedMessage(event);
				if (message === null || message.to !== "room") return;
				for await (const record of walkRecords<SliceData>(context, SLICE, { state: "assembled" })) {
					if (record.data.graphId === message.graphId && record.data.newestItemId !== message.messageId) await features.act(SLICE, record.key, "stale");
				}
			},
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for await (const record of walkRecords<SliceData>(context, SLICE, { state: "injected" })) await context.features.act(SLICE, record.key, "consume");
			},
		},
	});
})();

type DigestData = ThreadDigest & { graphId: string; proposer: string; claims: { text: string; cites: string[] }[]; rangeItemIds: string[]; sourceEvent: string };
/** A digest as `recall` lists it. */
type DigestListing = { key: string; claims: DigestData["claims"] };

const proposal = z
	.object({
		graph_id: graphId,
		thread_id: id,
		from_item_id: id,
		to_item_id: id,
		claims: z.array(z.object({ text: z.string().min(1).max(500), cites: z.array(id).max(20) }).strict()).min(1).max(20),
	})
	.strict();

/** The recorded messages from one item to another, or null while the range is not on the record. */
function range(messages: readonly RecordedMessage[], threadId: string, from: string, to: string): RecordedMessage[] | null {
	const thread = messages.filter((message) => message.threadId === threadId);
	const start = thread.findIndex((message) => message.messageId === from);
	const end = thread.findIndex((message) => message.messageId === to);
	return start < 0 || end < start ? null : thread.slice(start, end + 1);
}

const fullyCited = (data: DigestData): boolean => {
	const known = new Set(data.rangeItemIds);
	return data.claims.every((claim) => claim.cites.length > 0 && claim.cites.every((cite) => known.has(cite)));
};

async function citesForgotten(features: FeatureApi, data: DigestData): Promise<boolean> {
	for (const cited of data.citedItemIds) if (await isForgotten(features, cited)) return true;
	return false;
}

/** A participant sent a message in the thread, or proposed the digest. */
async function participates(context: ServerContext, record: FeatureRecord<DigestData>, surface: string): Promise<boolean> {
	if (record.data.proposer === surface) return true;
	return (await recordedMessages(context.deps, record.data.graphId)).some((message) => message.threadId === record.data.threadId && message.from === surface);
}

const digestModule = (() => {
	const pending = new WeakMap<object, { rangeItemIds: string[]; sourceEvent: string }>();
	/** Memory entry ids written by the confirming guard, for `data` of the same move. */
	const written = new WeakMap<object, string>();
	const keyOf = (input: { thread_id: string; from_item_id: string; to_item_id: string }) => `${input.thread_id}|${input.from_item_id}|${input.to_item_id}`;
	return feature<DigestData>({
		id: DIGEST,
		create: creation({
			role: "surface",
			input: proposal,
			key: keyOf,
			guard: ({ input, actor, deps, features }) =>
				guarded("the ledger", async () => {
					if ((await features.get(DIGEST, keyOf(input))) !== null) return null;
					const read = await readRoom(deps, actor.surface, input.graph_id, "room");
					if (!read.ok) return read.refused ? "only a participant proposes a digest" : "Delta did not answer; the range stays pending";
					const messages = range(await recordedMessages(deps, input.graph_id), input.thread_id, input.from_item_id, input.to_item_id);
					const last = messages?.at(-1);
					if (messages === null || last === undefined) return "the range is not on the record; it stays pending";
					pending.set(input as object, { rangeItemIds: messages.map((message) => message.messageId), sourceEvent: last.eventId });
					return null;
				}),
			data: ({ input, actor }) => {
				const found = pending.get(input as object) ?? { rangeItemIds: [], sourceEvent: "" };
				return { threadId: input.thread_id, fromItemId: input.from_item_id, toItemId: input.to_item_id, citedItemIds: [...new Set(input.claims.flatMap((claim) => claim.cites))], memoryEntryId: null, graphId: input.graph_id, proposer: actor.surface, claims: input.claims, ...found };
			},
			effect: async ({ record, features }) => {
				const cited = await features.act(DIGEST, record.key, "cite");
				if (!cited.ok) await features.act(DIGEST, record.key, "reject");
			},
		}),
		actions: {
			cite: action<DigestData, unknown>({
				from: ["proposed"],
				to: "cited",
				role: "server",
				input: nothing,
				guard: ({ record }) => (fullyCited(record.data) ? null : "a claim cites no item, or an item outside the range"),
			}),
			confirm: action<DigestData, unknown>({
				from: ["cited"],
				to: "accepted",
				role: "peer",
				input: nothing,
				guard: (context) =>
					guarded("memory or the ledger", async () => {
						const { record, actor, deps, features } = context;
						if (!(await participates(context, record, actor.surface))) return "only a participant confirms";
						if (await citesForgotten(features, record.data)) return "a cited item is forgotten";
						const result = await deps.substrate.writeMemory(
							{
								scope: `graph:${record.data.graphId}`,
								kind: "fact",
								text: record.data.claims.map((claim) => `${claim.text} [${claim.cites.join(", ")}]`).join("\n").slice(0, 4000),
								writer: actor.surface,
								graph_id: record.data.graphId,
								source_event: record.data.sourceEvent,
								idempotency_key: `thread-digest:${digest(record.key)}`,
							},
							actor.surface,
						);
						if (result.entry === undefined) return `memory did not store the digest: ${result.reason}`;
						written.set(record, result.entry.id);
						return null;
					}),
				data: ({ record }) => {
					return { ...record.data, memoryEntryId: written.get(record) ?? null };
				},
				event: "room.digest",
			}),
			reject: action<DigestData, unknown>({
				from: ["proposed", "cited"],
				to: "rejected",
				role: "surface",
				input: nothing,
				guard: (context) =>
					guarded("the ledger", async () => {
						const { record, actor } = context;
						if (record.state === "proposed") {
							if (fullyCited(record.data)) return "every claim is cited";
							return actor.isServer || (await participates(context, record, actor.surface)) ? null : "only a participant rejects";
						}
						return actor.surface !== record.data.proposer && (await participates(context, record, actor.surface)) ? null : "only another participant objects";
					}),
			}),
		},
		queries: {
			recall: query({
				role: "surface",
				input: z.object({ graph_id: graphId }).strict(),
				run: async (context) => {
					const { input, actor, deps, features } = context;
					// The grant is checked here as well as by Delta, which may be down.
					const read = (await mayRead(deps, actor.surface, input.graph_id)) ? await readRoom(deps, actor.surface, input.graph_id, "room") : null;
					if (read === null || (!read.ok && read.refused)) return { digests: [], awaiting: [] };
					const digests: DigestListing[] = [];
					/** Cited and not yet confirmed: what a participant reads before it confirms or objects. */
					const awaiting: DigestListing[] = [];
					for await (const record of walkRecords<DigestData>(context, DIGEST, { state: ["cited", "accepted"] })) {
						if (record.data.graphId !== input.graph_id || (await citesForgotten(features, record.data))) continue;
						(record.state === "accepted" ? digests : awaiting).push({ key: record.key, claims: record.data.claims });
					}
					return { digests, awaiting };
				},
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				const { features, deps } = context;
				for await (const record of walkRecords<DigestData>(context, DIGEST, { state: "accepted" })) {
					const entry = record.data.memoryEntryId;
					// Marking an already forgotten entry again changes nothing, so every run may ask.
					if (entry !== null && (await citesForgotten(features, record.data))) await deps.substrate.memoryForget({ reason: "operator", entry_ids: [entry], actor: "human" }, { surface: "substrate" });
				}
			},
		},
	});
})();

export const CONTEXT_MODULES: readonly FeatureModule[] = [sliceModule, digestModule];
