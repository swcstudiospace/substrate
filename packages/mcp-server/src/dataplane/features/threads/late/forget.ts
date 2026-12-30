/**
 * CF-THREADS-13 (governed forget for thread messages) and CF-THREADS-14 (salted message commitments).
 * Both act on the same fact: a tombstone withholds a message's words and destroys the salt that could prove them.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { S3Like } from "../../../../blob-store-s3.ts";
import { createR2Client } from "../../../../r2.ts";
import type { MessageCommitment, MessageTombstone } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureApi, type FeatureDeps, type FeatureModule, feature, query, type ServerContext, walkLedger, walkRecords, writerOf } from "../../../engine/types.ts";
import { deliveredText, digest, graphId, guarded, id, mayRead, nothing, readRoom, recordedMessage, recordedMessages, surfaceName } from "./shared.ts";

export const FORGET = "CF-THREADS-13";
export const COMMITMENT = "CF-THREADS-14";
export const WITHHELD = "[withheld: forgotten]";
const SALT_BUCKET = "room-salts";

/** Removes one message from its Delta thread; false when Delta did not confirm. Delta offers no removal today. */
export type MessageRemover = (threadId: string, messageId: string) => Promise<boolean>;
export type RemoverFor = (deps: FeatureDeps) => MessageRemover | null;
/** The object store a salt or an artefact lives in, or null when none is configured. */
export type StoreFor = (deps: FeatureDeps) => S3Like | null;

/** One R2 client per configuration, for one bucket. */
export function r2Store(bucket: string): StoreFor {
	const clients = new WeakMap<object, S3Like>();
	return (deps) => {
		const settings = deps.config.fabricDataplane.r2;
		if (settings === null) return null;
		let client = clients.get(settings);
		if (client === undefined) {
			client = createR2Client(settings, bucket);
			clients.set(settings, client);
		}
		return client;
	};
}

type TombstoneData = MessageTombstone & { graphId: string };
type CommitmentData = Omit<MessageCommitment, "action"> & { graphId: string };

export async function isForgotten(features: FeatureApi, messageId: string): Promise<boolean> {
	return (await features.list(FORGET, { keyPrefix: `${messageId}|`, limit: 1 })).length > 0;
}

/** Erases every commitment to a forgotten message. */
async function eraseCommitments(context: ServerContext, threadId: string, messageId: string): Promise<void> {
	const record = await context.features.get(COMMITMENT, `${threadId}|${messageId}`);
	if (record === null || record.state === "erased") return;
	if (record.state === "anchored") await context.features.act(COMMITMENT, record.key, "open");
	await context.features.act(COMMITMENT, record.key, "erase");
}

function forgetModule(removerFor: RemoverFor): FeatureModule {
	const remove = async (deps: FeatureDeps, data: TombstoneData): Promise<boolean> => {
		const remover = removerFor(deps);
		if (remover === null) return false;
		try {
			return await remover(data.threadId, data.messageId);
		} catch {
			return false;
		}
	};
	return feature<TombstoneData>({
		id: FORGET,
		create: creation({
			role: "operator",
			input: z.object({ forget_id: id, graph_id: graphId, thread_id: id, message_id: id }).strict(),
			key: (input) => `${input.message_id}|${input.forget_id}`,
			guard: ({ input, deps }) =>
				guarded("the ledger", async () => {
					let recorded = false;
					for await (const event of walkLedger(deps, { action: "memory.forget" })) {
						// An unstamped event is nobody's word.
						recorded = event.payload.forget_id === input.forget_id && writerOf(event) !== null;
						if (recorded) break;
					}
					if (!recorded) return "no governed forget with this id is on the ledger";
					const messages = await recordedMessages(deps, input.graph_id);
					return messages.some((message) => message.messageId === input.message_id && message.threadId === input.thread_id) ? null : "no such message was delivered to that thread";
				}),
			data: ({ input }) => ({ graphId: input.graph_id, threadId: input.thread_id, messageId: input.message_id, forgetId: input.forget_id, reach: "unreachable" }),
			event: "room.message.forgotten",
			effect: async (context) => {
				const { record, features } = context;
				await eraseCommitments(context, record.data.threadId, record.data.messageId);
				const redacted = await features.act(FORGET, record.key, "redact");
				if (!redacted.ok) await features.act(FORGET, record.key, "unreachable");
			},
		}),
		actions: {
			redact: action<TombstoneData, unknown>({
				from: ["requested", "unreachable"],
				to: "redacted",
				role: "operator",
				input: nothing,
				guard: async ({ record, deps }) => ((await remove(deps, record.data)) ? null : "Delta did not confirm the removal"),
				data: ({ record }) => ({ ...record.data, reach: "redacted" }),
			}),
			unreachable: action<TombstoneData, unknown>({
				from: ["requested"],
				to: "unreachable",
				role: "server",
				input: nothing,
				guard: ({ deps }) => (removerFor(deps) === null ? null : "Delta offers removal; redact instead"),
			}),
		},
		queries: {
			receipt: query({
				role: "operator",
				input: z.object({ forget_id: id }).strict(),
				run: async (context) => {
					const { input } = context;
					const records = [];
					for await (const record of walkRecords<TombstoneData>(context, FORGET)) if (record.data.forgetId === input.forget_id) records.push(record);
					const left = records.filter((record) => record.state !== "redacted").map((record) => record.data.messageId);
					const complete = records.length > 0 && left.length === 0;
					return { forget_id: input.forget_id, complete, not_reached: complete ? [] : ["delta threads"], messages: records.length, unreached_message_ids: left };
				},
			}),
			room_read: query({
				role: "surface",
				input: z.object({ graph_id: graphId, source: z.enum(["room", "inbox"]) }).strict(),
				run: async ({ input, actor, deps, features }) => {
					const read = await readRoom(deps, actor.surface, input.graph_id, input.source);
					if (!read.ok) return { ok: false, error: read.error };
					const messages = [];
					for (const message of read.messages) messages.push((await isForgotten(features, message.message_id)) ? { ...message, text: WITHHELD } : message);
					return { ok: true, messages };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords<TombstoneData>(context, FORGET, { state: ["requested", "unreachable"] })) {
					await eraseCommitments(context, record.data.threadId, record.data.messageId);
					if (removerFor(context.deps) !== null) await context.features.act(FORGET, record.key, "redact");
					else if (record.state === "requested") await context.features.act(FORGET, record.key, "unreachable");
				}
			},
		},
	});
}

const commitmentOf = (salt: Uint8Array, text: string): string => digest(salt, text);

async function readSalt(store: S3Like, ref: string): Promise<Uint8Array | null> {
	return (await store.exists(ref)) ? new Uint8Array(await store.file(ref).arrayBuffer()) : null;
}

async function hourAnchored(deps: FeatureDeps, at: string): Promise<boolean> {
	const events = await deps.ledger({ session_id: `anchor:${at.slice(0, 13)}`, limit: 50 });
	return events.some((event) => writerOf(event) === "server" && event.payload.action === "anchor" && typeof event.payload.tx_sig === "string");
}

function commitmentModule(storeFor: StoreFor): FeatureModule {
	/** Deliveries left without a commitment because the salt store did not answer. */
	let uncommitted = 0;
	/** The words read by the guard, handed to `data` of the same creation so they are read once and never stored. */
	const pending = new WeakMap<object, { salt: Uint8Array; text: string; from: string; to: string; sentAt: string | null }>();
	return feature<CommitmentData>({
		id: COMMITMENT,
		create: creation({
			role: "server",
			input: z.object({ graph_id: graphId, thread_id: id, message_id: id }).strict(),
			key: (input) => `${input.thread_id}|${input.message_id}`,
			guard: async ({ input, deps, features }) => {
				const key = `${input.thread_id}|${input.message_id}`;
				if ((await features.get(COMMITMENT, key)) !== null) return null;
				if (await isForgotten(features, input.message_id)) return "the message is forgotten";
				let found: { from: string; to: string };
				let words: { text: string; sent_at: string | null };
				try {
					const message = (await recordedMessages(deps, input.graph_id)).find((entry) => entry.messageId === input.message_id && entry.threadId === input.thread_id);
					if (message === undefined) return "no such message was delivered to that thread";
					const read = await deliveredText(deps, input.graph_id, message.to, input.message_id);
					if (read === null) return "Delta no longer returns the message";
					found = message;
					words = read;
				} catch {
					return "Delta or the ledger did not answer";
				}
				const store = storeFor(deps);
				try {
					if (store === null) throw new Error("no salt store");
					const ref = `salt/${input.thread_id}/${input.message_id}`;
					let salt = await readSalt(store, ref);
					if (salt === null) {
						salt = randomBytes(32);
						await store.write(ref, salt);
					}
					pending.set(input as object, { salt, text: words.text, from: found.from, to: found.to, sentAt: words.sent_at });
				} catch {
					uncommitted += 1;
					return "the salt store did not answer; the delivery stays recorded without a commitment";
				}
				return null;
			},
			data: ({ input }) => {
				const words = pending.get(input as object);
				if (words === undefined) throw new Error("commitment words were not read");
				return { graphId: input.graph_id, graph_id: input.graph_id, thread_id: input.thread_id, message_id: input.message_id, from: words.from, to: words.to, sent_at: words.sentAt, saltRef: `salt/${input.thread_id}/${input.message_id}`, commitment: commitmentOf(words.salt, words.text) };
			},
			event: "room.message.committed",
		}),
		actions: {
			anchor: action<CommitmentData, unknown>({
				from: ["committed"],
				to: "anchored",
				role: "server",
				input: nothing,
				guard: ({ record, deps }) => guarded("the ledger", async () => ((await hourAnchored(deps, record.createdAt)) ? null : "the hour root covering this commitment is not anchored yet")),
			}),
			open: action<CommitmentData, unknown>({
				from: ["anchored"],
				to: "verifiable",
				role: "server",
				input: nothing,
				guard: ({ record, deps }) =>
					guarded("the salt store", async () => {
						const store = storeFor(deps);
						return store !== null && (await store.exists(record.data.saltRef)) ? null : "the salt is not present";
					}),
			}),
			erase: action<CommitmentData, unknown>({
				from: ["committed", "verifiable"],
				to: "erased",
				role: "server",
				input: nothing,
				guard: ({ record, deps, features }) =>
					guarded("the salt store", async () => {
						if (!(await isForgotten(features, record.data.message_id))) return "the message is not forgotten";
						const store = storeFor(deps);
						if (store === null) return "the salt store is not configured";
						await store.delete(record.data.saltRef);
						return (await store.exists(record.data.saltRef)) ? "the salt was not destroyed" : null;
					}),
			}),
		},
		queries: {
			verify: query({
				role: "surface",
				input: z.object({ thread_id: id, message_id: id, source: surfaceName.optional() }).strict(),
				run: async ({ input, actor, deps, features }) => {
					const record = await features.get<CommitmentData>(COMMITMENT, `${input.thread_id}|${input.message_id}`);
					if (record === null || !(await mayRead(deps, actor.surface, record.data.graphId))) return { verdict: "not-found" };
					const base = { commitment: record.data.commitment };
					if (record.state === "erased") return { ...base, verdict: "unverifiable-salt-erased" };
					try {
						const store = storeFor(deps);
						const salt = store === null ? null : await readSalt(store, record.data.saltRef);
						const message = await deliveredText(deps, record.data.graphId, record.data.to, input.message_id);
						if (salt === null || message === null) return { ...base, verdict: "unavailable" };
						return { ...base, verdict: commitmentOf(salt, message.text) === record.data.commitment ? "match" : "mismatch" };
					} catch {
						return { ...base, verdict: "unavailable" };
					}
				},
			}),
			stats: query({ role: "operator", input: nothing, run: async () => ({ uncommitted }) }),
		},
		observe: {
			wants: (event) => event.payload.action === "room.message",
			handle: async (event, context) => {
				const message = recordedMessage(event);
				if (message !== null) await context.features.create(COMMITMENT, { graph_id: message.graphId, thread_id: message.threadId, message_id: message.messageId });
			},
		},
		sweep: {
			everySeconds: 600,
			run: async (context) => {
				for await (const record of walkRecords<CommitmentData>(context, COMMITMENT, { state: ["committed", "anchored"] })) {
					if (await isForgotten(context.features, record.data.message_id)) await eraseCommitments(context, record.data.thread_id, record.data.message_id);
					else if (record.state === "committed") {
						if ((await context.features.act(COMMITMENT, record.key, "anchor")).ok) await context.features.act(COMMITMENT, record.key, "open");
					} else await context.features.act(COMMITMENT, record.key, "open");
				}
			},
		},
	});
}

export function forgetModules(ports: { readonly remover?: RemoverFor; readonly salts?: StoreFor } = {}): readonly FeatureModule[] {
	return [forgetModule(ports.remover ?? (() => null)), commitmentModule(ports.salts ?? r2Store(SALT_BUCKET))];
}
