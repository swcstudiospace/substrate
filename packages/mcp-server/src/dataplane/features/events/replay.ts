/** CF-EVENTS-03: rewinds a consumer onto a new durable generation, so acknowledgements of the old one move nothing. */
import { z } from "zod";
import type { EventReplayCursor, EventReplayRequest } from "../../catalogue/events.ts";
import { action, type ActionContext, creation, feature, type FeatureModule, type FeatureRecord, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { BrokerSource } from "./broker.ts";
import { consumerName, messageOf, NONE } from "./util.ts";

export const REPLAY = "CF-EVENTS-03";
export const DRAIN_TIMEOUT_MS = 300_000;

const replayInput = z.object({
	consumer: consumerName,
	generation: z.number().int().min(1).max(1_000_000),
	fromSeq: z.number().int().min(1),
	toSeq: z.number().int().min(1).optional(),
	reason: z.string().min(1).max(500),
});
type ReplayInput = z.infer<typeof replayInput>;

export interface ReplayData {
	readonly request: EventReplayRequest;
	readonly cursor: EventReplayCursor;
	/** The durable this generation replaces. */
	readonly from: string;
	readonly approvedAt: string | null;
	/** The new generation holds the consumer's position. */
	readonly switched: boolean;
	readonly completedAt: string | null;
}

export function durableOf(consumer: string, generation: number): string {
	return generation === 0 ? consumer : `${consumer}_g${generation}`;
}

async function replaysOf(context: Pick<ServerContext, "features" | "deps">, consumer: string): Promise<FeatureRecord<ReplayData>[]> {
	return Array.fromAsync(walkRecords<ReplayData>(context, REPLAY, { keyPrefix: `${consumer}:` }));
}

/** The generation whose durable consumer is the live one. */
async function currentGeneration(context: Pick<ServerContext, "features" | "deps">, consumer: string): Promise<number> {
	return (await replaysOf(context, consumer)).reduce((highest, record) => (record.data.switched ? Math.max(highest, record.data.cursor.generation) : highest), 0);
}

function newDurable(data: ReplayData): string {
	return durableOf(data.cursor.consumer, data.cursor.generation);
}

async function replayable(broker: BrokerSource, context: ServerContext, consumer: string, fromSeq: number): Promise<string | null> {
	try {
		const port = await broker(context.deps);
		const state = await port.consumer(durableOf(consumer, await currentGeneration(context, consumer)));
		if (state === null) return `there is no consumer ${consumer}`;
		if (state.metadata["replay_safe"] !== "true") return `${consumer} has not declared itself replay safe`;
		const { firstSeq } = await port.streamState();
		return fromSeq >= firstSeq ? null : `the range has aged out of the stream (it starts at ${firstSeq}); the replay is refused`;
	} catch (cause) {
		return `the broker did not answer: ${messageOf(cause)}`;
	}
}

async function guardState(broker: BrokerSource, context: ActionContext<ReplayData, unknown>, name: string, ready: (state: { pending: number; ackPending: number; ackFloorSeq: number }) => string | null): Promise<string | null> {
	try {
		const state = await (await broker(context.deps)).consumer(name);
		return state === null ? `there is no consumer ${name}` : ready(state);
	} catch (cause) {
		return `the broker did not answer: ${messageOf(cause)}`;
	}
}

export function replayModule(broker: BrokerSource): FeatureModule {
	return feature<ReplayData>({
		id: REPLAY,
		create: creation<ReplayData, ReplayInput>({
			role: "operator",
			input: replayInput,
			key: (input) => `${input.consumer}:${input.generation}`,
			guard: async (context) => {
				const { consumer, generation, fromSeq, toSeq } = context.input;
				const earlier = await replaysOf(context, consumer);
				if (earlier.some((record) => record.state !== "live" || (record.data.approvedAt === null && record.data.completedAt === null))) return `${consumer} already has a replay open`;
				// An abandoned generation keeps its number, so the next one is above every earlier request.
				const next = earlier.reduce((highest, record) => Math.max(highest, record.data.cursor.generation), 0) + 1;
				if (generation !== next) return `the next generation of ${consumer} is ${next}`;
				if (toSeq !== undefined && toSeq < fromSeq) return "toSeq is before fromSeq";
				return replayable(broker, context, consumer, fromSeq);
			},
			data: async (context) => {
				const { consumer, generation, fromSeq, toSeq, reason } = context.input;
				const target = toSeq ?? (await (await broker(context.deps)).streamState()).lastSeq;
				return {
					request: { consumer, fromSeq, reason, requestedBy: context.actor.surface, ...(toSeq === undefined ? {} : { toSeq }) },
					cursor: { consumer, generation, position: fromSeq, target },
					from: durableOf(consumer, await currentGeneration(context, consumer)),
					approvedAt: null,
					switched: false,
					completedAt: null,
				};
			},
		}),
		actions: {
			approve: action<ReplayData, unknown>({
				from: ["live"],
				to: "pausing",
				role: "operator",
				input: NONE,
				guard: async (context) => {
					if (context.actor.isServer) return "only an operator approves a replay";
					const { data } = context.record;
					if (data.approvedAt !== null) return "this generation was already replayed or abandoned";
					return replayable(broker, context, data.cursor.consumer, data.request.fromSeq);
				},
				data: ({ record, deps }) => ({ ...record.data, approvedAt: deps.now().toISOString() }),
				effect: async (context) => {
					await (await broker(context.deps)).pauseConsumer(context.moved.data.from, new Date(context.deps.now().getTime() + DRAIN_TIMEOUT_MS * 2));
				},
				event: "events.replay.started",
			}),
			handover: action<ReplayData, unknown>({
				from: ["pausing"],
				to: "replaying",
				role: "server",
				input: NONE,
				// The new durable is created here: "the new one holds the cursor" is the condition of the move, and the copy is idempotent.
				guard: async (context) => {
					const { data } = context.record;
					const drained = await guardState(broker, context, data.from, (state) => (state.ackPending === 0 ? null : "the old generation has not drained"));
					if (drained !== null) return drained;
					try {
						await (await broker(context.deps)).copyConsumer(data.from, newDurable(data), data.request.fromSeq);
						return null;
					} catch (cause) {
						return `the new generation could not be created: ${messageOf(cause)}`;
					}
				},
				data: ({ record }) => ({ ...record.data, switched: true }),
				effect: async (context) => {
					await (await broker(context.deps)).deleteConsumer(context.moved.data.from);
				},
			}),
			abandon: action<ReplayData, unknown>({
				from: ["pausing"],
				to: "live",
				role: "operator",
				input: NONE,
				// Also for a drained consumer: a new generation that cannot be created must not leave the old one paused.
				guard: (context) => (context.deps.now().getTime() - Date.parse(context.record.data.approvedAt ?? "") < DRAIN_TIMEOUT_MS ? "draining has not timed out" : null),
				effect: async (context) => {
					await (await broker(context.deps)).pauseConsumer(context.moved.data.from, null);
				},
			}),
			reached: action<ReplayData, unknown>({
				from: ["replaying"],
				to: "catching_up",
				role: "server",
				input: NONE,
				// A filtered consumer's ack floor stops at its last matching message, so nothing left to deliver is also there.
				guard: (context) => guardState(broker, context, newDurable(context.record.data), (state) => (state.ackFloorSeq >= context.record.data.cursor.target || (state.pending === 0 && state.ackPending === 0) ? null : "the target is not reached")),
				data: ({ record }) => ({ ...record.data, cursor: { ...record.data.cursor, position: record.data.cursor.target } }),
			}),
			caught_up: action<ReplayData, unknown>({
				from: ["catching_up"],
				to: "live",
				role: "server",
				input: NONE,
				guard: (context) => guardState(broker, context, newDurable(context.record.data), (state) => (state.pending === 0 && state.ackPending === 0 ? null : "lag has not returned to zero")),
				data: ({ record, deps }) => ({ ...record.data, completedAt: deps.now().toISOString() }),
				event: "events.replay.completed",
			}),
		},
		queries: {
			/** What a worker of `consumer` binds to; a worker holding another generation is fenced. */
			durable: query<{ consumer: string }>({
				role: "surface",
				input: z.object({ consumer: consumerName }),
				run: async (context) => {
					const generation = await currentGeneration(context, context.input.consumer);
					return { consumer: context.input.consumer, generation, durable: durableOf(context.input.consumer, generation) };
				},
			}),
		},
		sweep: {
			everySeconds: 5,
			run: async (context) => {
				for await (const record of walkRecords<ReplayData>(context, REPLAY, { state: ["pausing", "replaying", "catching_up"] })) {
					if (record.state === "pausing") {
						if (!(await context.features.act(REPLAY, record.key, "handover")).ok) await context.features.act(REPLAY, record.key, "abandon");
					} else {
						await context.features.act(REPLAY, record.key, record.state === "replaying" ? "reached" : "caught_up");
					}
				}
			},
		},
	});
}
