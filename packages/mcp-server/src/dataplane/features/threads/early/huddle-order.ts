/**
 * CF-THREADS-07: the cross-instance order of a huddle's turns. A turn commits against the record's epoch before anything is sent, so two
 * instances cannot both take the last one; a turn the service never noted is given back. Only the server takes a turn (the `huddle_say`
 * tool does it for the speaker and answers what the send answered). A close is sent before the record lands.
 */
import { z } from "zod";
import { HUDDLE_CLOSED_ACTION, HUDDLE_OPENED_ACTION, HUDDLE_TEXT_MAX, HUDDLE_TURN_ACTION } from "../../../../huddle.ts";
import type { OrderedHuddle } from "../../../catalogue/threads.ts";
import { type Actor, action, creation, feature, type FeatureDeps, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, grantRefusal, huddleOf, idSchema, payloadText, replyProblem, surfaceSchema } from "./shared.ts";

export const ORDERED = "CF-THREADS-07";

export type OrderedData = Omit<OrderedHuddle, "state">;

/** Current room access, asked on every call. */
function accessRefusal(deps: FeatureDeps, data: OrderedData, actor: Actor, access: "read" | "write"): string | null {
	if (actor.isServer) return null;
	if (!data.participants.includes(actor.surface)) return "not a participant of the huddle";
	return grantRefusal(deps, actor.surface, data.graph_id, access);
}

const pastDeadline = (deps: FeatureDeps, data: OrderedData): boolean => deps.now().getTime() >= Date.parse(data.deadline_at);

const saySchema = z.object({ epoch: z.number().int().min(0), text: z.string().trim().min(1).max(HUDDLE_TEXT_MAX), by: surfaceSchema });
const closeSchema = z.object({ summary: z.string().trim().min(1).max(HUDDLE_TEXT_MAX) });
type CloseInput = z.infer<typeof closeSchema>;

/** Huddles this process is closing, until when: the service's close note reaches the observer before the closer's move is committed. */
const closingHere = new Map<string, number>();
const CLOSING_MS = 60_000;

function closing(from: "active" | "held") {
	return action<OrderedData, CloseInput>({
		from: [from],
		to: "landed",
		role: "surface",
		input: closeSchema,
		guard: async ({ record, actor, input, deps }) => {
			if (from === "active" && !actor.isServer && actor.surface !== record.data.opened_by) return `only ${record.data.opened_by} may close the huddle while it is open`;
			const denied = accessRefusal(deps, record.data, actor, "write");
			// The server moves this only for a huddle the service already closed.
			if (denied !== null || actor.isServer) return denied;
			const { graph_id: graphId, huddle_id: huddleId } = record.data;
			closingHere.set(huddleId, deps.now().getTime() + CLOSING_MS);
			const reply = await deps.substrate.huddleClose(actor.surface, { graph_id: graphId, huddle_id: huddleId, summary: input.summary });
			if (reply.status === 200) return null;
			closingHere.delete(huddleId);
			return `huddle close was not delivered: ${replyProblem(reply.body)}`;
		},
		data: ({ record, actor }) => ({ ...record.data, closed_by: actor.surface, epoch: record.data.epoch + 1 }),
		effect: async ({ actor, input, features, moved }) => {
			if (actor.isServer) return;
			const { graph_id: graphId, huddle_id: huddleId } = moved.data;
			closingHere.delete(huddleId);
			await features.create("CF-THREADS-08", { graph_id: graphId, huddle_id: huddleId, summary: input.summary });
		},
		event: "huddle.landed",
	});
}

export const orderedHuddleModule = feature<OrderedData>({
	id: ORDERED,
	// The turn order holds no words, and every participant advances the one record.
	read: (actor, record) => actor.isOperator || record.data.participants.includes(actor.surface),
	create: creation({
		role: "surface",
		input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema }),
		key: (input) => input.huddle_id,
		guard: async ({ input, actor, deps }) => {
			const huddle = await huddleOf(deps, input.graph_id);
			if (huddle?.huddle_id !== input.huddle_id) return "that is not the task's current huddle";
			return accessRefusal(deps, { ...huddle, epoch: 0 }, actor, "read");
		},
		state: async ({ input, deps }) => (await huddleOf(deps, input.graph_id))?.state ?? "active",
		data: async ({ input, deps }): Promise<OrderedData> => {
			const huddle = await huddleOf(deps, input.graph_id);
			if (huddle === null) throw new Error("the huddle is gone from the ledger");
			const { state: _, ...rest } = huddle;
			return { ...rest, epoch: huddle.turns };
		},
	}),
	actions: {
		say: action<OrderedData, z.infer<typeof saySchema>>({
			from: ["active"],
			to: "active",
			// A retried turn carries the same epoch: it is counted and sent once.
			repeat: "replay",
			role: "server",
			input: saySchema,
			guard: ({ record, input, deps }) => {
				const { data } = record;
				const denied = accessRefusal(deps, data, { surface: input.by, isOperator: false, isServer: false }, "write");
				if (denied !== null) return denied;
				if (data.turns >= data.max_turns) return "turn-limit: no turns remain";
				if (pastDeadline(deps, data)) return "deadline: the huddle is past its deadline";
				return input.epoch === data.epoch ? null : `stale-epoch: the huddle is at epoch ${data.epoch}; retry on fresh state`;
			},
			data: ({ record }) => ({ ...record.data, turns: record.data.turns + 1, epoch: record.data.epoch + 1 }),
			effect: async ({ input, deps, features, moved }) => {
				const { graph_id: graphId, huddle_id: huddleId } = moved.data;
				let problem: string;
				try {
					const reply = await deps.substrate.huddleSay(input.by, { graph_id: graphId, huddle_id: huddleId, text: input.text });
					if (reply.status === 200) return;
					problem = replyProblem(reply.body);
				} catch (cause) {
					problem = cause instanceof Error ? cause.message : String(cause);
				}
				// A turn the service noted stays counted even when Delta refused it, as the service counts it; one never noted is given back.
				const huddle = await huddleOf(deps, graphId);
				if (huddle?.huddle_id === huddleId && huddle.turns < moved.data.turns) await features.act(ORDERED, moved.key, "unsay", { epoch: moved.data.epoch });
				throw new Error(`the turn was not sent: ${problem}`);
			},
		}),
		unsay: action<OrderedData, { epoch: number }>({
			from: ["active"],
			to: "active",
			role: "server",
			input: z.object({ epoch: z.number().int().min(1) }),
			guard: ({ record, input }) => (input.epoch === record.data.epoch ? null : "the huddle moved since that turn"),
			data: ({ record }) => ({ ...record.data, turns: record.data.turns - 1, epoch: record.data.epoch - 1 }),
		}),
		// A turn the service already noted (the plain huddle_say tool).
		record: action<OrderedData, { turns: number }>({
			from: ["active"],
			to: "active",
			repeat: "replay",
			role: "server",
			input: z.object({ turns: z.number().int().min(1) }),
			guard: async ({ record, input, deps }) => {
				const huddle = await huddleOf(deps, record.data.graph_id);
				return huddle?.huddle_id === record.data.huddle_id && huddle.turns === input.turns && input.turns > record.data.turns ? null : "no new turn";
			},
			data: ({ record, input }) => ({ ...record.data, turns: input.turns, epoch: record.data.epoch + 1 }),
		}),
		hold: action<OrderedData, Record<string, never>>({
			from: ["active"],
			to: "held",
			role: "server",
			input: emptySchema,
			guard: ({ record, deps }) => (record.data.turns >= record.data.max_turns || pastDeadline(deps, record.data) ? null : "no limit is reached"),
			data: ({ record, deps }) => ({ ...record.data, held_reason: pastDeadline(deps, record.data) ? "deadline" : "turn-limit", epoch: record.data.epoch + 1 }),
			event: "huddle.held",
		}),
		close: closing("active"),
		close_held: closing("held"),
	},
	observe: {
		wants: (event) => {
			const moved = event.payload["action"];
			return moved === HUDDLE_OPENED_ACTION || moved === HUDDLE_TURN_ACTION || moved === HUDDLE_CLOSED_ACTION;
		},
		handle: async (event, { deps, features }) => {
			const huddleId = payloadText(event, "huddle_id");
			if (huddleId === null || event.graph_id === null) return;
			if (event.payload["action"] === HUDDLE_OPENED_ACTION) {
				await features.create(ORDERED, { graph_id: event.graph_id, huddle_id: huddleId });
				return;
			}
			if (event.payload["action"] === HUDDLE_CLOSED_ACTION && (closingHere.get(huddleId) ?? 0) > deps.now().getTime()) return;
			const record = await features.get<OrderedData>(ORDERED, huddleId);
			const huddle = await huddleOf(deps, event.graph_id);
			if (record === null || huddle?.huddle_id !== huddleId) return;
			if (event.payload["action"] === HUDDLE_TURN_ACTION) {
				if (record.state === "active" && huddle.turns > record.data.turns) await features.act(ORDERED, huddleId, "record", { turns: huddle.turns });
			} else if (record.state !== "landed") await features.act(ORDERED, huddleId, record.state === "held" ? "close_held" : "close", { summary: "closed through huddle_close" });
		},
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			const { deps, features } = context;
			for await (const record of walkRecords<OrderedData>(context, ORDERED, { state: "active" })) {
				if (record.data.turns >= record.data.max_turns || pastDeadline(deps, record.data)) await features.act(ORDERED, record.key, "hold");
			}
		},
	},
	observedEvents: ["huddle.turn"],
});
