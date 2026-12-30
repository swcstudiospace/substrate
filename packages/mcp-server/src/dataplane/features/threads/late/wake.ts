/** CF-THREADS-20 (agent wake loop breaker) and CF-THREADS-21 (operator instruction execution tracking). */
import { z } from "zod";
import type { OperatorInstruction, WakeChain } from "../../../catalogue/threads.ts";
import { action, creation, type FeatureDeps, type FeatureModule, type FeatureRecord, feature, query, type ServerContext, walkLedger, walkRecords, writerOf } from "../../../engine/types.ts";
import { deliveredText, graphId, guarded, id, mayRead, nothing, recordedMessage, recordedMessages, surfaceName } from "./shared.ts";

export const WAKE = "CF-THREADS-20";
export const INSTRUCTION = "CF-THREADS-21";
export const WAKE_HOP_LIMIT = 6;
/** Two surfaces alternating reach this and the hop limit together. */
const SURFACE_REPEATS_MAX = WAKE_HOP_LIMIT / 2;
const CHAIN_IDLE_MS = 15 * 60_000;

type ChainData = Pick<WakeChain, "rootMessageId" | "hops" | "surfaces" | "suppressedReason"> & { graphId: string; lastAt: string; lastMessageId: string };

const limitBroken = (data: ChainData, surface: string): "cycle" | "hop-limit" | null => {
	if (data.hops + 1 > WAKE_HOP_LIMIT) return "hop-limit";
	return data.surfaces.filter((name) => name === surface).length + 1 > SURFACE_REPEATS_MAX ? "cycle" : null;
};

/** A post as the service ledgers it, before delivery. */
async function posted(deps: FeatureDeps, graph: string, messageId: string, surface: string): Promise<boolean> {
	for await (const event of walkLedger(deps, { graph_id: graph, action: "room.post" })) {
		if (event.id === messageId) return event.surface === surface && writerOf(event) === surface;
	}
	return false;
}

const reply = z.object({ message_id: id, surface: surfaceName }).strict();

async function openChain(features: ServerContext["features"], graph: string): Promise<FeatureRecord<ChainData> | undefined> {
	const chains = await features.list<ChainData>(WAKE, { keyPrefix: `${graph}|`, state: ["open", "suppressed"], limit: 1 });
	return chains[0];
}

const wakeModule = (() => {
	/** Lookups that failed open to the steering queue's own rate limits. */
	let fallbacks = 0;
	return feature<ChainData>({
		id: WAKE,
		create: creation({
			role: "server",
			input: z.object({ graph_id: graphId, root_message_id: id, surface: surfaceName }).strict(),
			key: (input) => `${input.graph_id}|${input.root_message_id}`,
			guard: ({ input, deps }) => guarded("the ledger", async () => ((await posted(deps, input.graph_id, input.root_message_id, input.surface)) ? null : "no such post is on the ledger")),
			data: ({ input, deps }) => ({ graphId: input.graph_id, rootMessageId: input.root_message_id, hops: 1, surfaces: [input.surface], suppressedReason: null, lastAt: deps.now().toISOString(), lastMessageId: input.root_message_id }),
		}),
		actions: {
			extend: action<ChainData, z.infer<typeof reply>>({
				from: ["open"],
				to: "open",
				// A reply delivered again is one hop.
				repeat: "replay",
				role: "server",
				input: reply,
				guard: ({ record, input, deps }) =>
					guarded("the ledger", async () => {
						if (limitBroken(record.data, input.surface) !== null) return "the chain is at its limit";
						return (await posted(deps, record.data.graphId, input.message_id, input.surface)) ? null : "no such post is on the ledger";
					}),
				data: ({ record, input, deps }) => ({ ...record.data, hops: record.data.hops + 1, surfaces: [...record.data.surfaces, input.surface], lastAt: deps.now().toISOString(), lastMessageId: input.message_id }),
			}),
			suppress: action<ChainData, z.infer<typeof reply>>({
				from: ["open"],
				to: "suppressed",
				role: "server",
				input: reply,
				guard: ({ record, input }) => (limitBroken(record.data, input.surface) === null ? "the chain is within its limit" : null),
				data: ({ record, input, deps }) => ({ ...record.data, suppressedReason: limitBroken(record.data, input.surface), lastAt: deps.now().toISOString(), lastMessageId: input.message_id }),
				event: "room.wake.suppressed",
			}),
			reopen: action<ChainData, { message_id?: string | undefined }>({
				from: ["suppressed"],
				to: "open",
				role: "operator",
				input: z.object({ message_id: id.optional() }).strict(),
				guard: ({ record, input, actor, deps }) =>
					guarded("the ledger", async () => {
						if (input.message_id === undefined) return actor.isOperator && !actor.isServer ? null : "an operator or a human post reopens a chain";
						const messages = await recordedMessages(deps, record.data.graphId);
						return messages.some((message) => message.messageId === input.message_id && message.from.startsWith("human:")) ? null : "that message was not typed by a person";
					}),
				data: ({ record, input, deps }) => ({ ...record.data, hops: 0, surfaces: [], suppressedReason: null, lastAt: deps.now().toISOString(), lastMessageId: input.message_id ?? record.data.lastMessageId }),
			}),
			close: action<ChainData, unknown>({
				from: ["open"],
				to: "closed",
				role: "server",
				input: nothing,
				guard: ({ record, deps }) => (deps.now().getTime() - Date.parse(record.data.lastAt) >= CHAIN_IDLE_MS ? null : "the chain is still active"),
			}),
		},
		queries: {
			may_wake: query({
				role: "surface",
				input: z.object({ graph_id: graphId }).strict(),
				run: async ({ input, features }) => {
					try {
						return { wake: (await openChain(features, input.graph_id))?.state !== "suppressed" };
					} catch {
						fallbacks += 1;
						return { wake: true, fallback: "queue rate limits" };
					}
				},
			}),
			stats: query({ role: "operator", input: nothing, run: async () => ({ fallbacks }) }),
		},
		observe: {
			wants: (event) => event.graph_id !== null && (event.payload.action === "room.post" || event.payload.action === "room.message"),
			handle: async (event, { features }) => {
				const graph = event.graph_id;
				if (graph === null) return;
				const chain = await openChain(features, graph);
				const typed = recordedMessage(event);
				if (typed !== null) {
					if (typed.from.startsWith("human:") && chain?.state === "suppressed") await features.act(WAKE, chain.key, "reopen", { message_id: typed.messageId });
					return;
				}
				if (event.payload.action !== "room.post" || writerOf(event) !== event.surface || chain?.data.lastMessageId === event.id || chain?.state === "suppressed") return;
				const input = { message_id: event.id, surface: event.surface };
				if (chain === undefined) await features.create(WAKE, { graph_id: graph, root_message_id: event.id, surface: event.surface });
				else if (!(await features.act(WAKE, chain.key, "extend", input)).ok) await features.act(WAKE, chain.key, "suppress", input);
			},
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for await (const record of walkRecords<ChainData>(context, WAKE, { state: "open" })) await context.features.act(WAKE, record.key, "close");
			},
		},
		observedEvents: ["room.wake"],
	});
})();

type InstructionData = Pick<OperatorInstruction, "from" | "consumedBy" | "outcome"> & { graphId: string; threadId: string; messageId: string; to: string; leaseExpiresAt: string | null; reason: string | null; receiptEventId: string | null };

const holderOf = (surface: string, sessionId: string): string => `${surface}/${sessionId}`;
const session = z.object({ session_id: id }).strict();

const instructionModule = feature<InstructionData>({
	id: INSTRUCTION,
	create: creation({
		role: "server",
		input: z.object({ graph_id: graphId, thread_id: id, message_id: id }).strict(),
		key: (input) => `${input.thread_id}|${input.message_id}`,
		guard: ({ input, deps }) =>
			guarded("Delta or the ledger", async () => {
				const message = (await recordedMessages(deps, input.graph_id)).find((entry) => entry.messageId === input.message_id && entry.threadId === input.thread_id);
				if (message === undefined) return "no such message was delivered to that thread";
				const read = await deliveredText(deps, input.graph_id, message.to, input.message_id);
				return read?.instruction === true && read.author !== undefined ? null : "not an instruction typed by a listed operator";
			}),
		data: async ({ input, deps }) => {
			const message = (await recordedMessages(deps, input.graph_id)).find((entry) => entry.messageId === input.message_id && entry.threadId === input.thread_id);
			if (message === undefined) throw new Error("the instruction left the record");
			return { graphId: input.graph_id, threadId: input.thread_id, messageId: input.message_id, from: message.from, to: message.to, consumedBy: null, outcome: null, leaseExpiresAt: null, reason: null, receiptEventId: null };
		},
	}),
	actions: {
		claim: action<InstructionData, { session_id: string; ttl_s: number }>({
			from: ["unclaimed"],
			to: "claimed",
			role: "surface",
			input: z.object({ session_id: id, ttl_s: z.number().int().min(60).max(3600).default(1800) }).strict(),
			guard: async ({ record, actor, deps }) => {
				const data = record.data;
				if (data.to !== "room" && data.to !== actor.surface) return "the instruction is addressed to another surface";
				return deps.config.deltaRooms.surfaces.includes(actor.surface) && (await mayRead(deps, actor.surface, data.graphId)) ? null : "this surface may not read the room";
			},
			data: ({ record, input, actor, deps }) => ({ ...record.data, consumedBy: holderOf(actor.surface, input.session_id), leaseExpiresAt: new Date(deps.now().getTime() + input.ttl_s * 1000).toISOString(), reason: null }),
			event: "room.instruction.claimed",
		}),
		done: action<InstructionData, { session_id: string; receipt_event_id: string }>({
			from: ["claimed"],
			to: "done",
			role: "surface",
			input: z.object({ session_id: id, receipt_event_id: id }).strict(),
			guard: ({ record, input, actor, deps }) =>
				guarded("the ledger", async () => {
					if (record.data.consumedBy !== holderOf(actor.surface, input.session_id)) return "only the claiming session reports";
					for await (const event of walkLedger(deps, { session_id: input.session_id })) {
						if (event.id !== input.receipt_event_id) continue;
						const writer = writerOf(event);
						if (event.surface === actor.surface && (writer === actor.surface || writer === "server")) return null;
						break;
					}
					return "the receipt event is not on this session's record";
				}),
			data: ({ record, input }) => ({ ...record.data, outcome: "done", receiptEventId: input.receipt_event_id }),
			event: "room.instruction.done",
		}),
		decline: action<InstructionData, { session_id: string; reason: string }>({
			from: ["claimed"],
			to: "declined",
			role: "surface",
			input: z.object({ session_id: id, reason: z.string().trim().min(1).max(500) }).strict(),
			guard: ({ record, input, actor }) => (record.data.consumedBy === holderOf(actor.surface, input.session_id) ? null : "only the claiming session refuses"),
			data: ({ record, input }) => ({ ...record.data, outcome: "declined", reason: input.reason }),
		}),
		release: action<InstructionData, unknown>({
			from: ["claimed"],
			to: "unclaimed",
			role: "server",
			input: nothing,
			guard: ({ record, deps }) => (record.data.leaseExpiresAt !== null && deps.now().getTime() >= Date.parse(record.data.leaseExpiresAt) ? null : "the claiming session's lease is live"),
			data: ({ record }) => ({ ...record.data, consumedBy: null, leaseExpiresAt: null }),
		}),
	},
	queries: {
		actionable: query({
			role: "surface",
			input: session.extend({ thread_id: id, message_id: id }),
			run: async ({ input, actor, features }) => {
				try {
					const record = await features.get<InstructionData>(INSTRUCTION, `${input.thread_id}|${input.message_id}`);
					if (record === null) return { actionable: false };
					return { actionable: record.state === "unclaimed" || (record.state === "claimed" && record.data.consumedBy === holderOf(actor.surface, input.session_id)), state: record.state };
				} catch {
					return { actionable: false, note: "the instruction store did not answer; do not act on it" };
				}
			},
		}),
	},
	observe: {
		wants: (event) => event.payload.action === "room.message" && typeof event.payload.from === "string" && event.payload.from.startsWith("human:"),
		handle: async (event, { features }) => {
			const message = recordedMessage(event);
			if (message !== null) await features.create(INSTRUCTION, { graph_id: message.graphId, thread_id: message.threadId, message_id: message.messageId });
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const { features, deps } = context;
			for await (const record of walkRecords<InstructionData>(context, INSTRUCTION, { state: "claimed" })) {
				if (record.data.leaseExpiresAt !== null && deps.now().getTime() >= Date.parse(record.data.leaseExpiresAt)) await features.act(INSTRUCTION, record.key, "release");
			}
		},
	},
});

export const WAKE_MODULES: readonly FeatureModule[] = [wakeModule, instructionModule];
