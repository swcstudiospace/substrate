/**
 * CF-THREADS-02: room posts that wait and retry in order. A post Delta refuses gives up after a bound; one that meets an outage waits it
 * out. An operator requeues a dead post by creating `{ requeue }`: the copy keeps its sequence, so Delta is checked for it first.
 */
import { z } from "zod";
import { DELTA_ROOM_MESSAGE_MAX, DELTA_ROOM_READ_MAX } from "../../../../delta-rooms.ts";
import { redact } from "../../../../redact.ts";
import { ROOM_MESSAGE_ACTION, type RoomDelivery } from "../../../../room-record.ts";
import type { Surface } from "../../../../types.ts";
import type { ThreadOutboxEntry } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { audienceRefusal } from "./audience.ts";
import { emptySchema, graphIdSchema, grantRefusal, replyProblem, surfaceSchema } from "./shared.ts";

export const OUTBOX = "CF-THREADS-02";
export const OUTBOX_QUEUE_MAX = 50;
export const OUTBOX_ATTEMPTS_MAX = 5;
const SEND_TIMEOUT_MS = 90_000;
const OUTAGE_BACKOFF_MAX_MS = 5 * 60_000;
/** Room left in a Delta message for the producer-sequence marker. */
const MARKER_MAX = 60;

export type OutboxData = Omit<ThreadOutboxEntry, "state"> &
	RoomDelivery & { text: string; outages: number; sendingSince: string | null; nextAttemptAt: string | null; lastError: string | null };

/** Sends that count against the bound: an outage says nothing about the message. */
const spent = (data: OutboxData): number => data.attempts - data.outages;

const laneOf = (graphId: string, surface: string): string => `${graphId}:${surface}|`;
const laneOfData = (data: OutboxData): string => laneOf(data.graph_id, data.from);
/** Carried in the message so a redelivery can find what Delta already accepted. */
const markerOf = (data: OutboxData): string => `[post ${data.from}#${data.producerSequence}]`;

/** Sends the lowest waiting sequence of a lane; the guard refuses it while another is in flight or backing off. */
async function drain(context: ServerContext, lane: string): Promise<void> {
	const waiting = await context.features.list<OutboxData>(OUTBOX, { keyPrefix: lane, state: "recorded", limit: 500 });
	const next = waiting.sort((a, b) => a.data.producerSequence - b.data.producerSequence)[0];
	if (next !== undefined) await context.features.act(OUTBOX, next.key, "send");
}

/** The id Delta gave the message if it already holds it; undefined when Delta did not answer, false when it refused the read. */
async function findPosted(context: ServerContext, data: OutboxData): Promise<string | false | null | undefined> {
	const toRoom = data.to === "room";
	const read = await context.deps.substrate.roomRead((toRoom ? data.from : data.to) as Surface, { graph_id: data.graph_id, source: toRoom ? "room" : "inbox", limit: DELTA_ROOM_READ_MAX });
	const messages = read.body["messages"];
	if (read.status !== 200 || !Array.isArray(messages)) return read.status >= 500 ? undefined : false;
	const marker = markerOf(data);
	for (const message of messages as Array<{ from?: unknown; text?: unknown; message_id?: unknown }>) {
		if (message.from === data.from && typeof message.text === "string" && message.text.includes(marker) && typeof message.message_id === "string") return message.message_id;
	}
	return null;
}

async function settleFailure(context: ServerContext, record: FeatureRecord<OutboxData>, reason: string, outage: boolean): Promise<void> {
	const input = { reason: redact(reason).slice(0, 200) };
	if (outage || spent(record.data) < OUTBOX_ATTEMPTS_MAX) await context.features.act(OUTBOX, record.key, "retry", { ...input, outage });
	else await context.features.act(OUTBOX, record.key, "fail", input);
}

async function deliver(context: ServerContext, record: FeatureRecord<OutboxData>): Promise<void> {
	const { data } = record;
	let outcome: { id: string } | { problem: string; outage: boolean };
	try {
		const found = data.attempts > 1 ? await findPosted(context, data) : null;
		if (found === undefined || found === false) outcome = { problem: "cannot check what Delta already holds", outage: found === undefined };
		else if (found !== null) outcome = { id: found };
		else {
			const reply = await context.deps.substrate.roomPost(data.from as Surface, { graph_id: data.graph_id, ...(data.to === "room" ? {} : { to: data.to }), text: `${data.text}\n${markerOf(data)}` });
			const id = reply.body["message_id"];
			const problem = replyProblem(reply.body);
			outcome = reply.status === 200 ? { id: typeof id === "string" ? id : "" } : { problem, outage: problem === "delta-unavailable" };
		}
	} catch (cause) {
		outcome = { problem: cause instanceof Error ? cause.message : String(cause), outage: false };
	}
	if ("id" in outcome) await context.features.act(OUTBOX, record.key, "ack", { message_id: outcome.id });
	else await settleFailure(context, record, outcome.problem, outcome.outage);
}

const reasonSchema = z.object({ reason: z.string().max(200) });
const retrySchema = reasonSchema.extend({ outage: z.boolean() });
const postSchema = z.strictObject({ graph_id: graphIdSchema, to: surfaceSchema.optional(), text: z.string().trim().min(1).max(DELTA_ROOM_MESSAGE_MAX - MARKER_MAX), sequence: z.number().int().min(0) });
const requeueSchema = z.strictObject({ requeue: z.string().min(1).max(250) });
const createSchema = z.union([postSchema, requeueSchema]);

export const outboxModule = feature<OutboxData>({
	id: OUTBOX,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.from,
	create: creation({
		role: "surface",
		input: createSchema,
		key: (input, actor) => ("requeue" in input ? `${input.requeue}#r` : `${laneOf(input.graph_id, actor.surface)}${input.sequence}`),
		guard: async ({ input, actor, deps, features }) => {
			if ("requeue" in input) {
				if (!actor.isOperator && !actor.isServer) return "only an operator requeues a post";
				return (await features.get(OUTBOX, input.requeue))?.state === "dead" ? null : "only a dead post is requeued";
			}
			if (input.to === actor.surface) return "to must be another surface; omit it to post to the room";
			const denied = grantRefusal(deps, actor.surface, input.graph_id, "write");
			if (denied !== null) return denied;
			const queued = await features.list(OUTBOX, { keyPrefix: laneOf(input.graph_id, actor.surface), state: ["recorded", "sending"], limit: OUTBOX_QUEUE_MAX });
			return queued.length < OUTBOX_QUEUE_MAX ? null : `outbox-full: ${queued.length} posts already wait for Delta (limit ${OUTBOX_QUEUE_MAX})`;
		},
		data: async ({ input, actor, features }): Promise<OutboxData> => {
			if ("requeue" in input) {
				const dead = await features.get<OutboxData>(OUTBOX, input.requeue);
				if (dead === null) throw new Error("the dead post is gone");
				// Every earlier send counts as an outage: the bound starts again, and Delta is still checked before sending.
				return { ...dead.data, outboxId: `${input.requeue}#r`, outages: dead.data.attempts, sendingSince: null, nextAttemptAt: null, lastError: null };
			}
			return {
				action: ROOM_MESSAGE_ACTION,
				graph_id: input.graph_id,
				thread_id: "",
				message_id: "",
				from: actor.surface,
				to: input.to ?? "room",
				sent_at: null,
				outboxId: `${laneOf(input.graph_id, actor.surface)}${input.sequence}`,
				producerSequence: input.sequence,
				attempts: 0,
				outages: 0,
				text: input.text,
				sendingSince: null,
				nextAttemptAt: null,
				lastError: null,
			};
		},
		effect: (context) => drain(context, laneOfData(context.record.data)),
	}),
	actions: {
		send: action<OutboxData, Record<string, never>>({
			from: ["recorded"],
			to: "sending",
			role: "server",
			input: emptySchema,
			guard: async (context) => {
				const { record, deps, features } = context;
				const { data } = record;
				if (data.nextAttemptAt !== null && deps.now().getTime() < Date.parse(data.nextAttemptAt)) return "backing off after a failed send";
				const lane = await features.list<OutboxData>(OUTBOX, { keyPrefix: laneOfData(data), state: ["recorded", "sending"], limit: 500 });
				if (lane.some((other) => other.key !== record.key && other.state === "sending")) return "the sender's lane is busy";
				if (lane.some((other) => other.state === "recorded" && other.data.producerSequence < data.producerSequence)) return "an earlier post waits first";
				return audienceRefusal(context, data.graph_id);
			},
			data: ({ record, deps }) => ({ ...record.data, attempts: record.data.attempts + 1, sendingSince: deps.now().toISOString() }),
			effect: (context) => deliver(context, context.moved),
		}),
		ack: action<OutboxData, { message_id: string }>({
			from: ["sending"],
			to: "delivered",
			role: "server",
			input: z.object({ message_id: z.string().max(200) }),
			// Delta holds the words now; the registry keeps none.
			data: ({ record, input, deps }) => ({ ...record.data, text: "", message_id: input.message_id, sent_at: deps.now().toISOString(), lastError: null }),
			effect: (context) => drain(context, laneOfData(context.moved.data)),
		}),
		retry: action<OutboxData, z.infer<typeof retrySchema>>({
			from: ["sending"],
			to: "recorded",
			role: "server",
			input: retrySchema,
			guard: ({ record, input }) => (input.outage || spent(record.data) < OUTBOX_ATTEMPTS_MAX ? null : "no attempts remain"),
			data: ({ record, input, deps }) => {
				const outages = record.data.outages + (input.outage ? 1 : 0);
				const wait = input.outage ? Math.min(OUTAGE_BACKOFF_MAX_MS, 1000 * 2 ** (outages - 1)) : 1000 * 2 ** (spent(record.data) - 1);
				return { ...record.data, outages, sendingSince: null, lastError: input.reason, nextAttemptAt: new Date(deps.now().getTime() + wait).toISOString() };
			},
		}),
		fail: action<OutboxData, { reason: string }>({
			from: ["sending"],
			to: "dead",
			role: "server",
			input: reasonSchema,
			guard: ({ record }) => (spent(record.data) >= OUTBOX_ATTEMPTS_MAX ? null : "attempts remain"),
			data: ({ record, input }) => ({ ...record.data, sendingSince: null, lastError: input.reason }),
			effect: (context) => drain(context, laneOfData(context.moved.data)),
			event: "room.post.dead",
		}),
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			const { features, deps } = context;
			// A send that outlived its timeout (a crash between Delta accepting and the ack) is looked for before it is sent again.
			for await (const record of walkRecords<OutboxData>(context, OUTBOX, { state: "sending" })) {
				const since = record.data.sendingSince;
				if (since === null || deps.now().getTime() - Date.parse(since) < SEND_TIMEOUT_MS) continue;
				const found = await findPosted(context, record.data);
				if (typeof found === "string") await features.act(OUTBOX, record.key, "ack", { message_id: found });
				else await settleFailure(context, record, "send timed out", found === undefined);
			}
			const lanes = new Set<string>();
			for await (const record of walkRecords<OutboxData>(context, OUTBOX, { state: "recorded" })) lanes.add(laneOfData(record.data));
			for (const lane of lanes) await drain(context, lane);
		},
	},
	observedEvents: ["room.post", "room.post_failed"],
});
