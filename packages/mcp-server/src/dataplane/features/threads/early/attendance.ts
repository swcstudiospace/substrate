/** CF-THREADS-09: an invited surface followed from notice to answer. Guests are neither counted nor named. */
import { z } from "zod";
import { scopeRepoId } from "../../../../event.ts";
import { HUDDLE_CLOSED_ACTION, HUDDLE_HELD_ACTION, HUDDLE_OPENED_ACTION, HUDDLE_TURN_ACTION, HUDDLE_WAKE_ACTION, type Huddle, huddleAsOf } from "../../../../huddle.ts";
import type { SurfaceWake } from "../../../../room-wake.ts";
import { isGuestSurface, type Surface } from "../../../../types.ts";
import type { HuddleAttendance } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureRecord, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, grantRefusal, huddleNotes, huddleOf, idSchema, payloadText, replyProblem, surfaceSchema, turnTakers } from "./shared.ts";

export const ATTENDANCE = "CF-THREADS-09";

export type AttendanceData = Omit<HuddleAttendance, "state"> & { graphId: string; noticedBy: "wake" | "session" | "turn" | null };

/** The task's huddle if it is still this one, read as of now. */
async function named(context: ServerContext, data: AttendanceData): Promise<Huddle | null> {
	const huddle = await huddleOf(context.deps, data.graphId);
	return huddle?.huddle_id === data.huddleId ? huddleAsOf(huddle, context.deps.now().getTime()) : null;
}

async function turnOf(context: ServerContext, data: AttendanceData): Promise<number | null> {
	for (const note of await huddleNotes(context.deps, data.graphId)) {
		const turn = note.payload["turn"];
		if (note.payload["action"] === HUDDLE_TURN_ACTION && note.payload["huddle_id"] === data.huddleId && note.payload["by"] === data.surface && typeof turn === "number") return turn;
	}
	return null;
}

/** How a live session came to hold the notice: a wake receipt on the ledger, or a session seen since the huddle opened. */
async function evidence(context: ServerContext, huddle: Huddle, data: AttendanceData): Promise<{ by: "wake" | "session" | "turn"; wake: SurfaceWake } | null> {
	const surface = data.surface as Surface;
	const receipt = huddle.wakes.flatMap((wake) => wake.surfaces).filter((line) => line.surface === surface);
	const woken = receipt.find((line) => line.woken > 0);
	if (woken !== undefined) return { by: "wake", wake: woken };
	if (huddle.turned_by.includes(surface)) return { by: "turn", wake: data.wake };
	const graph = await context.deps.substrate.getGraph(data.graphId);
	const repoId = scopeRepoId(graph?.repo ?? null);
	if (repoId === "") return null;
	const listed = await context.deps.substrate.listLiveSessions({ surface: "substrate", isOperator: true }, { repoId, limit: 200 });
	const opened = Date.parse(huddle.opened_at);
	if (!listed.sessions.some((session) => session.surface === surface && Date.parse(session.last_seen_at ?? session.updated_at) >= opened)) return null;
	// A session that already holds a queued notice needs no second one.
	const queued = receipt.find((line) => (line.queued ?? 0) > 0);
	return queued === undefined ? { by: "session", wake: { surface, woken: 1 } } : { by: "wake", wake: queued };
}

const found = new WeakMap<object, { by: "wake" | "session" | "turn"; wake: SurfaceWake }>();

async function advance(context: ServerContext, record: FeatureRecord<AttendanceData>): Promise<void> {
	const { features } = context;
	let state = record.state;
	if (state === "invited") {
		const moved = await features.act(ATTENDANCE, record.key, "notice", { at: context.deps.now().getTime() });
		if (moved.ok) state = "noticed";
	}
	if (state === "noticed" && (await features.act(ATTENDANCE, record.key, "answer")).ok) return;
	if (state === "invited" || state === "noticed") await features.act(ATTENDANCE, record.key, "absent");
}

export const attendanceModule = feature<AttendanceData>({
	id: ATTENDANCE,
	create: creation({
		role: "server",
		input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema, surface: surfaceSchema }),
		key: (input) => `${input.huddle_id}|${input.surface}`,
		guard: async ({ input, deps }) => {
			if (isGuestSurface(input.surface)) return "a guest is never counted";
			const huddle = await huddleOf(deps, input.graph_id);
			if (huddle?.huddle_id !== input.huddle_id) return "that is not the task's current huddle";
			return huddle.participants.includes(input.surface) && input.surface !== huddle.opened_by ? null : "not an invited surface";
		},
		data: ({ input }): AttendanceData => ({ graphId: input.graph_id, huddleId: input.huddle_id, surface: input.surface, wake: { surface: input.surface, woken: 0 }, answeredTurn: null, noticedBy: null }),
		event: "huddle.attendance",
	}),
	actions: {
		notice: action<AttendanceData, { at: number }>({
			from: ["invited"],
			to: "noticed",
			role: "server",
			input: z.object({ at: z.number().int() }),
			guard: async (context) => {
				const huddle = await named(context, context.record.data);
				if (huddle === null) return "the huddle is gone";
				const proof = await evidence(context, huddle, context.record.data);
				// After the huddle ends only its own turn shows a surface saw it.
				if (proof === null || (huddle.state !== "active" && proof.by !== "turn")) return "no live session holds the notice";
				found.set(context.input, proof);
				return null;
			},
			data: ({ record, input }) => {
				const proof = found.get(input);
				return proof === undefined ? record.data : { ...record.data, wake: proof.wake, noticedBy: proof.by };
			},
			effect: async ({ deps, moved }) => {
				const { graphId, huddleId, surface, noticedBy } = moved.data;
				if (noticedBy !== "session") return;
				const sent = await deps.substrate.roomPost("substrate", { graph_id: graphId, to: surface, text: `Huddle ${huddleId} waits for your turn. Read it with room_read, source room, then answer with huddle_say.` });
				if (sent.status !== 200) throw new Error(`huddle notice not delivered: ${replyProblem(sent.body)}`);
			},
			event: "huddle.attendance",
		}),
		answer: action<AttendanceData, Record<string, never>>({
			from: ["noticed"],
			to: "answered",
			role: "server",
			input: emptySchema,
			guard: async (context) => ((await turnOf(context, context.record.data)) === null ? "no turn taken" : null),
			data: async (context) => ({ ...context.record.data, answeredTurn: await turnOf(context, context.record.data) }),
			event: "huddle.attendance",
		}),
		absent: action<AttendanceData, Record<string, never>>({
			from: ["noticed", "invited"],
			to: "absent",
			role: "server",
			input: emptySchema,
			guard: async (context) => {
				const { data } = context.record;
				if ((await named(context, data))?.state === "active") return "the huddle has not ended";
				const took = turnTakers(await huddleNotes(context.deps, data.graphId), data.huddleId);
				return took.includes(data.surface) ? "the surface took a turn" : null;
			},
			event: "huddle.attendance",
		}),
	},
	queries: {
		attendance: query({
			role: "surface",
			input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema }),
			run: async ({ input, actor, deps, features }) => {
				const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
				if (denied !== null) return { refused: denied };
				try {
					const records = await features.list<AttendanceData>(ATTENDANCE, { keyPrefix: `${input.huddle_id}|` });
					return { attendance: records.filter((record) => record.data.graphId === input.graph_id).map((record) => ({ surface: record.data.surface, state: record.state, answered_turn: record.data.answeredTurn })) };
				} catch {
					const huddle = await huddleOf(deps, input.graph_id);
					return { attendance: "unknown", wakes: huddle?.huddle_id === input.huddle_id ? huddle.wakes : [] };
				}
			},
		}),
	},
	observe: {
		wants: (event) => {
			const moved = event.payload["action"];
			return moved === HUDDLE_OPENED_ACTION || moved === HUDDLE_WAKE_ACTION || moved === HUDDLE_TURN_ACTION || moved === HUDDLE_HELD_ACTION || moved === HUDDLE_CLOSED_ACTION;
		},
		handle: async (event, context) => {
			const huddleId = payloadText(event, "huddle_id");
			if (huddleId === null || event.graph_id === null) return;
			const { features } = context;
			if (event.payload["action"] === HUDDLE_OPENED_ACTION) {
				const huddle = await huddleOf(context.deps, event.graph_id);
				if (huddle?.huddle_id !== huddleId) return;
				for (const surface of huddle.participants) {
					if (surface !== huddle.opened_by && !isGuestSurface(surface)) await features.create(ATTENDANCE, { graph_id: event.graph_id, huddle_id: huddleId, surface });
				}
			}
			for (const record of await features.list<AttendanceData>(ATTENDANCE, { keyPrefix: `${huddleId}|`, state: ["invited", "noticed"] })) await advance(context, record);
		},
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for await (const record of walkRecords<AttendanceData>(context, ATTENDANCE, { state: ["invited", "noticed"] })) await advance(context, record);
		},
	},
});
