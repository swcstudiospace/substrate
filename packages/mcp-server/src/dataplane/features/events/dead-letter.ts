/** CF-EVENTS-04: one dead letter per message a consumer gave up on, with triage, redrive and discard. */
import { z } from "zod";
import { originalMessageId, REDRIVE_ID } from "../../../fabric-consumer.ts";
import { type DeadLetterCursor, type FabricStore, PostgresFabricStore } from "../../../fabric-outbox.ts";
import type { NatsDelivery } from "../../../planes/nats.ts";
import type { EventDeadLetter, EventRedrive } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { BrokerSource } from "./broker.ts";
import { consumerName, digest, messageOf, NONE } from "./util.ts";

export const DEAD_LETTER = "CF-EVENTS-04";
/** The failure classes a policy may redrive on its own. */
export const TRANSIENT_CLASSES: readonly string[] = ["transient"];
export const POLICY_REDRIVES = 3;
const TRANSIENT_ERROR = /timeout|timed out|unavailable|econn|reset by peer|too many requests|\b50[234]\b/i;

const letterInput = z.object({
	consumer: consumerName,
	streamSeq: z.number().int().min(1),
	attempts: z.number().int().min(1).max(1_000_000),
	error: z.string().max(1_000).default(""),
});
type LetterInput = z.infer<typeof letterInput>;

/** A `fabric_dlq` row, named by its consumer and dedupe key; everything else is read from the store. */
const fabricInput = z.strictObject({ consumer: consumerName, dedupeKey: z.string().min(1).max(512) });
type FabricInput = z.infer<typeof fabricInput>;
type CreateInput = LetterInput | FabricInput;

/** The dead letters `FabricConsumer` writes, or null where there is no database. */
export type FabricLetters = (deps: FeatureDeps) => Pick<FabricStore, "listDeadLetters" | "deadLetter"> | null;

const storedLetters: FabricLetters = ({ sql }) => (sql === null ? null : new PostgresFabricStore(sql));
/** Stored letters ingested per sweep. */
const INGEST_PAGE = 100;

export interface LetterData extends EventDeadLetter {
	readonly msgId: string;
	readonly failureClass: "transient" | "poison" | "schema" | "unknown" | null;
	readonly redrives: number;
	readonly decision: EventRedrive | null;
	/** Set on a letter from `fabric_dlq`: it has no stream sequence and is redriven from the stored message. */
	readonly source?: "fabric";
	readonly redrivenAt?: string;
}

/** The sequence a redrive id names; a stored letter has none. */
function redriveSeq(letter: LetterData): string {
	return letter.source === "fabric" ? "0" : firstSeq(letter);
}

const fabricKey = (consumer: string, dedupeKey: string): string => `${consumer}:fabric:${digest(dedupeKey).slice(0, 32)}`;

/** The sequence that names a letter: the one the message was first parked at. */
function firstSeq(letter: LetterData): string {
	return letter.id.slice(letter.consumer.length + 1);
}

/** The letter a redriven copy of `consumer` belongs to, or null for a first delivery. */
function redriveOf(consumer: string, msgId: string): string | null {
	const match = REDRIVE_ID.exec(msgId);
	return match === null ? null : `${consumer}:${match[2]}`;
}

/** Records that `consumer` gave up on the message at `streamSeq`: a new letter, or the same one parked again after a redrive. */
async function park(broker: BrokerSource, context: ServerContext, input: LetterInput): Promise<boolean> {
	const message = await (await broker(context.deps)).message(input.streamSeq);
	const redriven = message === null ? null : redriveOf(input.consumer, message.msgId);
	const letter = redriven === null ? null : await context.features.get(DEAD_LETTER, redriven);
	if (redriven !== null && letter !== null) {
		// Already parked for this failure: the advisory was seen twice.
		if (letter.state !== "redriven") return true;
		const again = await context.features.act(DEAD_LETTER, redriven, "repark", { streamSeq: input.streamSeq, attempts: input.attempts, error: input.error });
		return again.ok;
	}
	return (await context.features.create(DEAD_LETTER, input)).ok;
}

/**
 * For a consumer's own loop, on its last delivery: parks the letter and only then stops redelivery. If the letter cannot be
 * stored the message is not acknowledged, so the broker keeps it.
 */
export async function parkDelivery(broker: BrokerSource, context: ServerContext, consumer: string, delivery: NatsDelivery, error: string): Promise<boolean> {
	let parked = false;
	if (delivery.streamSequence !== undefined) {
		try {
			parked = await park(broker, context, { consumer, streamSeq: delivery.streamSequence, attempts: delivery.deliveryCount ?? 1, error: error.slice(0, 1_000) });
		} catch {
			parked = false;
		}
	}
	if (!parked) await delivery.nak?.(30_000);
	else if (delivery.term !== undefined) await delivery.term();
	else await delivery.ack();
	return parked;
}

/** The message exists and the consumer spent its delivery limit on it, as the broker reports both. */
async function exhausted(broker: BrokerSource, context: ServerContext, input: LetterInput): Promise<string | null> {
	try {
		const port = await broker(context.deps);
		const state = await port.consumer(input.consumer);
		if (state === null) return `there is no consumer ${input.consumer}`;
		if (state.maxDeliver > 0 && input.attempts < state.maxDeliver) return "the message has not exceeded its delivery limit";
		if (state.ackFloorSeq >= input.streamSeq) return "the consumer has already acknowledged that message";
		return (await port.message(input.streamSeq)) === null ? "the stream holds no message at that sequence" : null;
	} catch (cause) {
		return `the broker did not answer: ${messageOf(cause)}`;
	}
}

/** The body to publish again, or the reason there is none. */
async function parkedPayload(broker: BrokerSource, letters: FabricLetters, context: ActionContext<LetterData, unknown>): Promise<{ payload: string } | string> {
	const { data } = context.record;
	if (data.source === "fabric") {
		const stored = await letters(context.deps)?.deadLetter(data.consumer, data.msgId);
		return stored?.payloadJson === undefined ? "the stored letter holds no payload to redrive" : { payload: stored.payloadJson };
	}
	const message = await (await broker(context.deps)).message(data.streamSeq);
	return message === null ? "the message has aged out of the stream and cannot be redriven" : message;
}

/** Publishes the parked message again under an id that names this redrive and still carries the original. */
async function republish(broker: BrokerSource, letters: FabricLetters, context: ActionContext<LetterData, unknown>): Promise<string | null> {
	const { data } = context.record;
	try {
		const parked = await parkedPayload(broker, letters, context);
		if (typeof parked === "string") return parked;
		const port = await broker(context.deps);
		await port.publish(data.subject, parked.payload, `redrive.${data.redrives + 1}.${redriveSeq(data)}.${data.msgId}`);
		return null;
	} catch (cause) {
		return `the broker did not take the redrive: ${messageOf(cause)}`;
	}
}

export function deadLetterModule(broker: BrokerSource, letters: FabricLetters = storedLetters): FeatureModule {
	/** How far the sweep has read the stored letters; it starts over once it reaches the end, so a late commit is not missed. */
	let cursor: DeadLetterCursor | undefined;

	/** Parks every stored letter not yet held, and parks again a redriven one that failed again. */
	async function ingest(context: ServerContext): Promise<void> {
		const store = letters(context.deps);
		if (store === null) return;
		const page = await store.listDeadLetters(INGEST_PAGE, cursor);
		for (const { consumer, dedupeKey } of page) {
			const key = fabricKey(consumer, dedupeKey);
			const held = await context.features.get<LetterData>(DEAD_LETTER, key);
			if (held === null) await context.features.create(DEAD_LETTER, { consumer, dedupeKey });
			else if (held.state === "redriven") await context.features.act(DEAD_LETTER, key, "refail");
		}
		const last = page.at(-1);
		cursor = last === undefined || page.length < INGEST_PAGE ? undefined : { failedAt: last.failedAt, consumer: last.consumer, dedupeKey: last.dedupeKey };
	}

	return feature<LetterData>({
		id: DEAD_LETTER,
		create: creation<LetterData, CreateInput>({
			// A letter's attempts and error drive the redrive policy, so only the server (from the broker's advisory or the
			// consumer's own loop) and operators assert them.
			role: "operator",
			input: z.union([letterInput, fabricInput]),
			key: (input) => ("dedupeKey" in input ? fabricKey(input.consumer, input.dedupeKey) : `${input.consumer}:${input.streamSeq}`),
			guard: async (context) => {
				const { input } = context;
				if (!("dedupeKey" in input)) return exhausted(broker, context, input);
				return (await letters(context.deps)?.deadLetter(input.consumer, input.dedupeKey)) ? null : "there is no such stored dead letter";
			},
			data: async (context) => {
				const { input } = context;
				if ("dedupeKey" in input) {
					const stored = await letters(context.deps)?.deadLetter(input.consumer, input.dedupeKey);
					if (!stored) throw new Error("the stored letter can no longer be read");
					return {
						id: fabricKey(input.consumer, input.dedupeKey),
						consumer: input.consumer,
						subject: stored.subject ?? "",
						streamSeq: 0,
						attempts: stored.attempts,
						error: stored.error.slice(0, 1_000),
						firstFailedAt: new Date(stored.failedAt).toISOString(),
						msgId: input.dedupeKey,
						failureClass: null,
						redrives: 0,
						decision: null,
						source: "fabric",
					};
				}
				const { consumer, streamSeq, attempts, error } = input;
				const message = await (await broker(context.deps)).message(streamSeq);
				if (message === null) throw new Error("the message can no longer be read");
				return {
					id: `${consumer}:${streamSeq}`,
					consumer,
					subject: message.subject,
					streamSeq,
					attempts,
					error,
					firstFailedAt: context.deps.now().toISOString(),
					msgId: originalMessageId(message.msgId),
					failureClass: null,
					redrives: 0,
					decision: null,
				};
			},
			event: "dlq.parked",
		}),
		actions: {
			triage: action<LetterData, { failureClass: NonNullable<LetterData["failureClass"]> }>({
				from: ["parked"],
				to: "triaged",
				role: "operator",
				input: z.object({ failureClass: z.enum(["transient", "poison", "schema", "unknown"]) }),
				data: ({ record, input }) => ({ ...record.data, failureClass: input.failureClass }),
			}),
			redrive: action<LetterData, { note: string }>({
				from: ["triaged"],
				to: "redriven",
				role: "operator",
				input: z.object({ note: z.string().max(500).default("") }).default({ note: "" }),
				guard: async (context) => {
					const { data } = context.record;
					if (context.actor.isServer && (!TRANSIENT_CLASSES.includes(data.failureClass ?? "") || data.redrives >= POLICY_REDRIVES)) return "the policy redrives only transient letters within its limit";
					// Published before the move, so a letter never reads as redriven without the broker having taken it.
					return republish(broker, letters, context);
				},
				data: ({ record, input, actor, deps }) => ({
					...record.data,
					redrivenAt: deps.now().toISOString(),
					redrives: record.data.redrives + 1,
					decision: { letterId: record.data.id, action: "redrive", decidedBy: actor.surface, note: input.note },
				}),
				event: "dlq.redriven",
			}),
			discard: action<LetterData, { note: string }>({
				from: ["triaged"],
				to: "discarded",
				role: "operator",
				input: z.object({ note: z.string().min(1).max(500) }),
				guard: ({ actor }) => (actor.isServer ? "a discard needs a human" : null),
				data: ({ record, input, actor }) => ({ ...record.data, decision: { letterId: record.data.id, action: "discard", decidedBy: actor.surface, note: input.note } }),
			}),
			repark: action<LetterData, { streamSeq: number; attempts: number; error: string }>({
				from: ["redriven"],
				to: "parked",
				role: "server",
				input: z.object({ streamSeq: z.number().int().min(1), attempts: z.number().int().min(1), error: z.string().max(1_000).default("") }),
				guard: async (context) => {
					const { data } = context.record;
					const message = await (await broker(context.deps)).message(context.input.streamSeq);
					return message?.msgId === `redrive.${data.redrives}.${redriveSeq(data)}.${data.msgId}` ? null : "that message is not this letter's redrive";
				},
				// The letter now points at the failed copy: it is what the next redrive reads.
				data: ({ record, input }) => ({ ...record.data, streamSeq: input.streamSeq, attempts: input.attempts, error: input.error, failureClass: null }),
				event: "dlq.parked",
			}),
			refail: action<LetterData, unknown>({
				from: ["redriven"],
				to: "parked",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const { data } = context.record;
					if (data.source !== "fabric") return "only a stored letter is re-read from the store";
					const stored = await letters(context.deps)?.deadLetter(data.consumer, data.msgId);
					return stored && stored.failedAt > Date.parse(data.redrivenAt ?? "") ? null : "the redrive has not failed";
				},
				data: async ({ record, deps }) => {
					const stored = await letters(deps)?.deadLetter(record.data.consumer, record.data.msgId);
					return stored ? { ...record.data, attempts: stored.attempts, error: stored.error.slice(0, 1_000), failureClass: null } : record.data;
				},
				event: "dlq.parked",
			}),
		},
		sweep: {
			everySeconds: 10,
			run: async (context) => {
				// Stored letters need no broker to be parked; an unreadable store is tried again on the next pass.
				await ingest(context).catch(() => undefined);
				let port: Awaited<ReturnType<BrokerSource>> | null;
				try {
					port = await broker(context.deps);
				} catch {
					port = null;
				}
				for (const advisory of port?.advisories() ?? []) {
					let parked = false;
					try {
						parked = await park(broker, context, { consumer: advisory.consumer, streamSeq: advisory.streamSeq, attempts: Math.max(1, advisory.deliveries), error: "delivery limit exceeded" });
					} catch {
						parked = false;
					}
					// A letter that could not be stored is tried again on the next pass.
					if (!parked) port?.requeue(advisory);
				}
				for await (const letter of walkRecords<LetterData>(context, DEAD_LETTER, { state: ["parked", "triaged"] })) {
					if (letter.state === "parked" && TRANSIENT_ERROR.test(letter.data.error)) await context.features.act(DEAD_LETTER, letter.key, "triage", { failureClass: "transient" });
					else if (letter.state === "triaged") await context.features.act(DEAD_LETTER, letter.key, "redrive", { note: "policy" });
				}
			},
		},
	});
}
