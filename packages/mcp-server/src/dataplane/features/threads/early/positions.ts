/**
 * CF-THREADS-08: who endorsed or objected to a huddle's summary. An `outcome` record holds the summary and the aggregate state; a `position`
 * record holds one participant's stance on it.
 */
import { z } from "zod";
import { HUDDLE_TEXT_MAX } from "../../../../huddle.ts";
import type { HuddlePosition } from "../../../catalogue/threads.ts";
import { action, creation, feature, type FeatureApi, type FeatureRecord, query, walkRecords } from "../../../engine/types.ts";
import { emptySchema, graphIdSchema, grantRefusal, huddleNotes, huddleOf, idSchema, sha256, turnTakers } from "./shared.ts";

export const POSITIONS = "CF-THREADS-08";
export const POSITION_WINDOW_MS = 30 * 60_000;

export interface OutcomeData {
	kind: "outcome";
	huddleId: string;
	graphId: string;
	summary: string;
	summaryCommitment: string;
	/** Which closing of the huddle this is, from 1. */
	sequence: number;
	turnTakers: string[];
	windowEndsAt: string;
}
export type PositionData = HuddlePosition & { kind: "position"; graphId: string };
type Data = OutcomeData | PositionData;

const outcomeKey = (huddleId: string, commitment: string): string => `${huddleId}|outcome|${commitment}`;
const positionKey = (huddleId: string, surface: string, commitment: string): string => `${huddleId}|${surface}|${commitment}`;

async function latestOutcome(features: FeatureApi, huddleId: string): Promise<FeatureRecord<OutcomeData> | null> {
	const outcomes = await features.list<OutcomeData>(POSITIONS, { keyPrefix: `${huddleId}|outcome|`, limit: 100 });
	return outcomes.sort((a, b) => b.data.sequence - a.data.sequence)[0] ?? null;
}

async function positions(features: FeatureApi, outcome: OutcomeData): Promise<FeatureRecord<PositionData>[]> {
	const all = await features.list<Data>(POSITIONS, { keyPrefix: `${outcome.huddleId}|`, limit: 500 });
	return all.filter((record): record is FeatureRecord<PositionData> => record.data.kind === "position" && record.data.summaryCommitment === outcome.summaryCommitment);
}

const dissenters = (stances: readonly FeatureRecord<PositionData>[]): string[] => stances.filter((record) => record.data.stance === "dissent").map((record) => record.data.surface);
const unanimous = (outcome: OutcomeData, stances: readonly FeatureRecord<PositionData>[]): boolean =>
	outcome.turnTakers.length > 0 && outcome.turnTakers.every((surface) => stances.some((record) => record.data.surface === surface && record.data.stance === "endorse"));

/** Moves the outcome, and the positions that share its fate, to what the positions now say. */
async function settle(features: FeatureApi, huddleId: string): Promise<void> {
	const outcome = await latestOutcome(features, huddleId);
	if (outcome === null) return;
	const stances = await positions(features, outcome.data);
	if (dissenters(stances).length > 0) {
		await features.act(POSITIONS, outcome.key, "contest");
		for (const record of stances) if (record.data.stance === "dissent" && record.state === "open") await features.act(POSITIONS, record.key, "contest");
		return;
	}
	await features.act(POSITIONS, outcome.key, "endorse");
	if ((await features.get(POSITIONS, outcome.key))?.state !== "endorsed") return;
	for (const record of stances) if (record.state === "open") await features.act(POSITIONS, record.key, "endorse");
}

const commitmentSchema = z.string().regex(/^[0-9a-f]{64}$/);
const createSchema = z.union([
	z.strictObject({ graph_id: graphIdSchema, huddle_id: idSchema, summary: z.string().trim().min(1).max(HUDDLE_TEXT_MAX) }),
	z.strictObject({ graph_id: graphIdSchema, huddle_id: idSchema, stance: z.enum(["endorse", "dissent", "abstain"]), summary_commitment: commitmentSchema }),
]);

export const positionModule = feature<Data>({
	id: POSITIONS,
	create: creation({
		role: "surface",
		input: createSchema,
		key: (input, actor) => ("summary" in input ? outcomeKey(input.huddle_id, sha256(input.summary)) : positionKey(input.huddle_id, actor.surface, input.summary_commitment)),
		guard: async ({ input, actor, deps, features }) => {
			const huddle = await huddleOf(deps, input.graph_id);
			if (huddle?.huddle_id !== input.huddle_id) return "that is not the task's current huddle";
			if ("summary" in input) {
				if (huddle.state !== "landed") return "the huddle has not landed";
				if (!actor.isServer && actor.surface !== huddle.closed_by) return "only the closer records its summary";
				// The close note holds no words to check a summary against, so one that positions have settled is not replaced.
				const standing = await latestOutcome(features, input.huddle_id);
				const settled = standing !== null && (standing.state === "contested" || standing.state === "endorsed");
				return settled && standing.data.summaryCommitment !== sha256(input.summary) ? `the outcome is already ${standing.state}; a new summary does not replace it` : null;
			}
			if (!huddle.participants.includes(actor.surface)) return "a participant records only its own position";
			const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
			if (denied !== null) return denied;
			const outcome = await latestOutcome(features, input.huddle_id);
			if (outcome === null) return "no summary has been recorded for the huddle";
			if (outcome.data.summaryCommitment !== input.summary_commitment) return "stale: the summary has changed since";
			if (outcome.state === "endorsed" || outcome.state === "lapsed") return `the outcome is already ${outcome.state}`;
			return deps.now().getTime() < Date.parse(outcome.data.windowEndsAt) ? null : "the position window has ended";
		},
		data: async ({ input, actor, deps, features }): Promise<Data> => {
			if (!("summary" in input)) return { kind: "position", graphId: input.graph_id, huddleId: input.huddle_id, surface: actor.surface, stance: input.stance, summaryCommitment: input.summary_commitment };
			return {
				kind: "outcome",
				huddleId: input.huddle_id,
				graphId: input.graph_id,
				summary: input.summary,
				summaryCommitment: sha256(input.summary),
				sequence: ((await latestOutcome(features, input.huddle_id))?.data.sequence ?? 0) + 1,
				turnTakers: turnTakers(await huddleNotes(deps, input.graph_id), input.huddle_id),
				windowEndsAt: new Date(deps.now().getTime() + POSITION_WINDOW_MS).toISOString(),
			};
		},
		effect: async ({ record, features }) => {
			if (record.data.kind === "position") await settle(features, record.data.huddleId);
		},
		event: "huddle.position",
	}),
	actions: {
		endorse: action<Data, Record<string, never>>({
			from: ["open"],
			to: "endorsed",
			role: "server",
			input: emptySchema,
			guard: async ({ record, features }) => {
				const { data } = record;
				if (data.kind === "position") return (await latestOutcome(features, data.huddleId))?.state === "endorsed" ? null : "the outcome is not endorsed";
				const stances = await positions(features, data);
				return unanimous(data, stances) && dissenters(stances).length === 0 ? null : "not every participant who took a turn has endorsed";
			},
			event: "huddle.position",
		}),
		contest: action<Data, Record<string, never>>({
			from: ["open"],
			to: "contested",
			role: "server",
			input: emptySchema,
			guard: async ({ record, features }) => {
				const { data } = record;
				if (data.kind === "position") return data.stance === "dissent" ? null : "this position does not dissent";
				return dissenters(await positions(features, data)).length > 0 ? null : "nobody dissents";
			},
			event: "huddle.position",
		}),
		withdraw: action<Data, Record<string, never>>({
			from: ["contested"],
			to: "endorsed",
			role: "surface",
			input: emptySchema,
			guard: async ({ record, actor, deps, features }) => {
				const { data } = record;
				if (data.kind === "outcome") {
					if (!actor.isServer) return "an outcome follows its positions";
					return dissenters(await positions(features, data)).length === 0 ? null : "a dissent stands";
				}
				if (actor.surface !== data.surface) return "a participant withdraws only its own dissent";
				const outcome = await latestOutcome(features, data.huddleId);
				if (outcome?.data.summaryCommitment !== data.summaryCommitment) return "stale: the summary has changed since";
				return deps.now().getTime() < Date.parse(outcome.data.windowEndsAt) ? null : "the position window has ended";
			},
			data: ({ record }) => (record.data.kind === "position" ? { ...record.data, stance: "endorse" } : record.data),
			effect: async ({ moved, features }) => {
				if (moved.data.kind !== "position") return;
				await features.act(POSITIONS, outcomeKey(moved.data.huddleId, moved.data.summaryCommitment), "withdraw");
			},
			event: "huddle.position",
		}),
		lapse: action<Data, Record<string, never>>({
			from: ["open"],
			to: "lapsed",
			role: "server",
			input: emptySchema,
			guard: async ({ record, deps, features }) => {
				const { data } = record;
				if (data.kind === "position") return (await latestOutcome(features, data.huddleId))?.state === "lapsed" ? null : "the outcome has not lapsed";
				if (deps.now().getTime() < Date.parse(data.windowEndsAt)) return "the window is still open";
				return unanimous(data, await positions(features, data)) ? "every participant endorsed" : null;
			},
			event: "huddle.position",
		}),
	},
	queries: {
		recall: query({
			role: "surface",
			input: z.object({ graph_id: graphIdSchema, huddle_id: idSchema }),
			run: async ({ input, actor, deps, features }) => {
				const denied = grantRefusal(deps, actor.surface, input.graph_id, "read");
				if (denied !== null) return { refused: denied };
				try {
					const outcome = await latestOutcome(features, input.huddle_id);
					if (outcome === null || outcome.data.graphId !== input.graph_id) return { state: "lapsed", summary: null, dissenters: [] };
					return { state: outcome.state, summary: outcome.data.summary, summary_commitment: outcome.data.summaryCommitment, dissenters: dissenters(await positions(features, outcome.data)) };
				} catch {
					return { state: "lapsed", summary: null, dissenters: [] };
				}
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			const { features } = context;
			for await (const record of walkRecords<Data>(context, POSITIONS, { state: "open" })) {
				if (record.data.kind !== "outcome") continue;
				const moved = await features.act(POSITIONS, record.key, "lapse");
				if (moved.ok) for (const stance of await positions(features, record.data)) await features.act(POSITIONS, stance.key, "lapse");
			}
		},
	},
});
