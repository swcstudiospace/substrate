/** CF-THREADS-10: a held huddle's successor keeps the link to the question, the participants and how often it was held. */
import { z } from "zod";
import { HUDDLE_CLOSED_ACTION, HUDDLE_HELD_ACTION, HUDDLE_TEXT_MAX, huddleAsOf } from "../../../../huddle.ts";
import { isGuestSurface } from "../../../../types.ts";
import type { HuddleLineage } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureDeps, type FeatureRecord, query, type ServerContext, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, grantRefusal, huddleNotes, huddleOf, idSchema, payloadText, replyProblem } from "./shared.ts";

export const LINEAGE = "CF-THREADS-10";
/** After this many holds in one chain only an operator reopens it. */
export const HOLDS_MAX = 3;

/** `huddleId` is the successor's, empty until one is opened. */
export type LineageData = HuddleLineage & { graphId: string; holds: number; turnsSpent: number };

/** The record whose successor `huddleId` is. */
async function predecessorOf(context: Pick<ServerContext, "features" | "deps">, huddleId: string): Promise<FeatureRecord<LineageData> | null> {
	for await (const record of walkRecords<LineageData>(context, LINEAGE)) if (record.data.huddleId === huddleId) return record;
	return null;
}

async function noted(deps: FeatureDeps, data: LineageData, moved: string): Promise<boolean> {
	return (await huddleNotes(deps, data.graphId)).some((note) => note.payload["action"] === moved && note.payload["huddle_id"] === data.huddleId);
}

const reopenSchema = z.object({ question: z.string().trim().min(1).max(HUDDLE_TEXT_MAX) });
type Reopen = z.infer<typeof reopenSchema>;
const opened = new WeakMap<Reopen, string>();

export const lineageModule = feature<LineageData>({
	id: LINEAGE,
	create: creation({
		role: "surface",
		input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema }),
		key: (input) => input.huddle_id,
		guard: async ({ input, actor, deps }) => {
			const huddle = await huddleOf(deps, input.graph_id);
			if (huddle?.huddle_id !== input.huddle_id || huddleAsOf(huddle, deps.now().getTime()).state !== "held") return "the huddle is not held";
			return actor.isServer || actor.isOperator || huddle.participants.includes(actor.surface) ? null : "not a participant of the huddle";
		},
		data: async (context): Promise<LineageData> => {
			const { input, deps } = context;
			const huddle = await huddleOf(deps, input.graph_id);
			const parent = await predecessorOf(context, input.huddle_id);
			return {
				huddleId: "",
				predecessorId: input.huddle_id,
				carriedParticipants: (huddle?.participants ?? []).filter((name) => !isGuestSurface(name)),
				openQuestion: "",
				graphId: input.graph_id,
				holds: (parent?.data.holds ?? 0) + 1,
				turnsSpent: (parent?.data.turnsSpent ?? 0) + (huddle?.turns ?? 0),
			};
		},
	}),
	actions: {
		reopen: action<LineageData, Reopen>({
			from: ["held"],
			to: "reopened",
			role: "surface",
			input: reopenSchema,
			guard: async ({ record, input, actor, deps }) => {
				const { data } = record;
				if (!actor.isOperator && !data.carriedParticipants.includes(actor.surface)) return "only a participant of the held huddle reopens it";
				if (data.holds >= HOLDS_MAX && !actor.isOperator) return `the chain was held ${data.holds} times: an operator must reopen it`;
				if (data.huddleId !== "") return `already reopened as ${data.huddleId}: reopen that one`;
				const denied = actor.isOperator ? null : grantRefusal(deps, actor.surface, data.graphId, "write");
				if (denied !== null) return denied;
				// The service keeps one open huddle per task, so of two callers only one gets a successor.
				const reply = await deps.substrate.huddleOpen(actor.surface, { graph_id: data.graphId, question: input.question, surfaces: data.carriedParticipants.filter((name) => name !== actor.surface) });
				const id = reply.body["huddle_id"];
				if (reply.status !== 200 || typeof id !== "string") return `the successor was not opened: ${replyProblem(reply.body)}`;
				opened.set(input, id);
				return null;
			},
			data: ({ record, input }) => ({ ...record.data, huddleId: opened.get(input) ?? "", openQuestion: input.question }),
			event: "huddle.reopened",
		}),
		resolve: action<LineageData, Record<string, never>>({
			from: ["reopened"],
			to: "resolved",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps }) => ((await noted(deps, record.data, HUDDLE_CLOSED_ACTION)) ? null : "the successor has not landed"),
		}),
		rehold: action<LineageData, Record<string, never>>({
			from: ["reopened"],
			to: "held",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps }) => ((await noted(deps, record.data, HUDDLE_HELD_ACTION)) ? null : "the successor is not held"),
		}),
	},
	queries: {
		lineage: query({
			role: "surface",
			input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema }),
			run: async (context) => {
				const { input, actor, deps } = context;
				const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
				if (denied !== null) return { refused: denied };
				try {
					const link = await predecessorOf(context, input.huddle_id);
					if (link === null || link.data.graphId !== input.graph_id) return { predecessor: null, note: "no link is stored" };
					return { predecessor: link.data.predecessorId, participants: link.data.carriedParticipants, holds: link.data.holds, turns_spent: link.data.turnsSpent };
				} catch {
					return { predecessor: null, note: "the link could not be read" };
				}
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === HUDDLE_HELD_ACTION || event.payload["action"] === HUDDLE_CLOSED_ACTION,
		handle: async (event, context) => {
			const { features } = context;
			const huddleId = payloadText(event, "huddle_id");
			if (huddleId === null || event.graph_id === null) return;
			const parent = await predecessorOf(context, huddleId);
			if (event.payload["action"] === HUDDLE_CLOSED_ACTION) {
				if (parent !== null) await features.act(LINEAGE, parent.key, "resolve");
				return;
			}
			await features.create(LINEAGE, { graph_id: event.graph_id, huddle_id: huddleId });
			if (parent !== null) await features.act(LINEAGE, parent.key, "rehold");
		},
	},
});
