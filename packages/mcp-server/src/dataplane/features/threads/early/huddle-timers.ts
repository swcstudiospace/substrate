/**
 * CF-THREADS-06: a huddle's deadline and turn limit applied when nobody calls. The hold is written by the service's own huddle lane
 * (a due huddle is held before anything else happens to it, and the refused call sends nothing), so it never follows a landing.
 */
import { z } from "zod";
import { HUDDLE_CLOSED_ACTION, HUDDLE_OPENED_ACTION, HUDDLE_TURN_ACTION, type Huddle } from "../../../../huddle.ts";
import { isGuestSurface, type Surface } from "../../../../types.ts";
import type { HuddleTimer } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, huddleOf, idSchema, payloadText, replyProblem } from "./shared.ts";

export const TIMERS = "CF-THREADS-06";

export type TimerData = HuddleTimer & { notify: string[] };

async function named(context: ServerContext, data: TimerData): Promise<Huddle | null> {
	const huddle = await huddleOf(context.deps, data.graphId);
	return huddle?.huddle_id === data.huddleId ? huddle : null;
}

/** Whether the task's current huddle is no longer this timer's, or is landed. */
const over = (huddle: Huddle | null): boolean => huddle === null || huddle.state === "landed";

async function finishFiring(context: ServerContext, record: FeatureRecord<TimerData>): Promise<void> {
	const huddle = await named(context, record.data);
	if (huddle !== null && huddle.state === "active") {
		// The huddle is due, so this holds it and is refused: the words are never sent and no turn is counted.
		await context.deps.substrate.huddleSay(huddle.opened_by as Surface, { graph_id: huddle.graph_id, huddle_id: huddle.huddle_id, text: `limit reached (${record.data.reason})` });
	}
	const moved = await context.features.act(TIMERS, record.key, "accept");
	if (!moved.ok) await context.features.act(TIMERS, record.key, "reschedule");
}

export const huddleTimerModule = feature<TimerData>({
	id: TIMERS,
	create: creation({
		role: "server",
		input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema, reason: z.enum(["deadline", "turn-limit"]) }),
		key: (input) => `${input.huddle_id}|${input.reason}`,
		guard: async ({ input, deps }) => {
			const huddle = await huddleOf(deps, input.graph_id);
			return huddle?.huddle_id === input.huddle_id && huddle.state !== "landed" ? null : "no open huddle of that id";
		},
		data: async ({ input, deps }): Promise<TimerData> => {
			const huddle = await huddleOf(deps, input.graph_id);
			const dueAt = input.reason === "deadline" && huddle !== null ? huddle.deadline_at : deps.now().toISOString();
			return { huddleId: input.huddle_id, graphId: input.graph_id, dueAt, reason: input.reason, notify: [] };
		},
	}),
	actions: {
		fire: action<TimerData, Record<string, never>>({
			from: ["scheduled"],
			to: "firing",
			role: "server",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				if (context.deps.now().getTime() < Date.parse(data.dueAt)) return "not due";
				return over(await named(context, data)) ? "the huddle has landed" : null;
			},
			effect: (context) => finishFiring(context, context.moved),
		}),
		accept: action<TimerData, Record<string, never>>({
			from: ["firing"],
			to: "fired",
			role: "server",
			input: emptySchema,
			guard: async (context) => ((await named(context, context.record.data))?.state === "held" ? null : "the huddle is not held"),
			data: async (context) => {
				const huddle = await named(context, context.record.data);
				return { ...context.record.data, notify: (huddle?.participants ?? []).filter((name) => !isGuestSurface(name)) };
			},
			effect: async ({ deps, moved }) => {
				const { graphId, huddleId, reason, notify } = moved.data;
				const failed: string[] = [];
				for (const to of notify) {
					const sent = await deps.substrate.roomPost("substrate", { graph_id: graphId, to, text: `Huddle ${huddleId} is held (${reason}). A participant may close it with huddle_close.` });
					if (sent.status !== 200) failed.push(`${to}: ${replyProblem(sent.body)}`);
				}
				if (failed.length > 0) throw new Error(`held notice not delivered to ${failed.join(", ")}`);
			},
		}),
		reschedule: action<TimerData, Record<string, never>>({
			from: ["firing"],
			to: "scheduled",
			role: "server",
			input: emptySchema,
			guard: async (context) => ((await named(context, context.record.data))?.state === "held" ? "the huddle is held" : null),
		}),
		cancel: action<TimerData, Record<string, never>>({
			from: ["scheduled"],
			to: "cancelled",
			role: "server",
			input: emptySchema,
			guard: async (context) => (over(await named(context, context.record.data)) ? null : "the huddle has not landed"),
		}),
	},
	observe: {
		wants: (event) => {
			const moved = event.payload["action"];
			return moved === HUDDLE_OPENED_ACTION || moved === HUDDLE_TURN_ACTION || moved === HUDDLE_CLOSED_ACTION;
		},
		handle: async (event, context) => {
			const huddleId = payloadText(event, "huddle_id");
			const graphId = event.graph_id;
			if (huddleId === null || graphId === null) return;
			const { features } = context;
			if (event.payload["action"] === HUDDLE_OPENED_ACTION) await features.create(TIMERS, { graph_id: graphId, huddle_id: huddleId, reason: "deadline" });
			else if (event.payload["action"] === HUDDLE_TURN_ACTION) {
				const huddle = await huddleOf(context.deps, graphId);
				if (huddle?.huddle_id === huddleId && huddle.turns >= huddle.max_turns) await features.create(TIMERS, { graph_id: graphId, huddle_id: huddleId, reason: "turn-limit" });
			} else for (const record of await features.list(TIMERS, { keyPrefix: `${huddleId}|`, state: "scheduled" })) await features.act(TIMERS, record.key, "cancel");
		},
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			for await (const record of walkRecords<TimerData>(context, TIMERS, { state: "firing" })) await finishFiring(context, record);
			for await (const record of walkRecords<TimerData>(context, TIMERS, { state: "scheduled" })) {
				const fired = await context.features.act(TIMERS, record.key, "fire");
				if (!fired.ok) await context.features.act(TIMERS, record.key, "cancel");
			}
		},
	},
	observedEvents: ["huddle.held"],
});
