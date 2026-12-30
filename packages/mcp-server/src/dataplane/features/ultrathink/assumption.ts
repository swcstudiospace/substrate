/** CF-ULTRATHINK-03 assumption ledger and CF-ULTRATHINK-18 mid-planning follow-ups. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, query, walkRecords, type ActionContext, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import {
	allRecords, appliedAmendments, digest, isStarted, loadGraph, nodeIdSchema, ownerRefusal, participantFacts, planHead, planIdSchema, planOwnerRefusal,
	proposeAmendment, recordKey, repoRefusal, repoSchema, reworkLanded, shortDigest, textSchema, tokenSchema,
} from "./shared.ts";

const ASSUMPTION = "CF-ULTRATHINK-03";
const FOLLOWUP = "CF-ULTRATHINK-18";

export interface AssumptionData {
	readonly planSessionId: string;
	readonly questionId: string;
	readonly defaultAnswer: string;
	readonly dependents: readonly string[];
	readonly answer?: string;
	readonly answeredBy?: Surface;
	readonly amendment?: string;
}

const assumed = z.object({
	planSessionId: planIdSchema,
	questionId: tokenSchema,
	defaultAnswer: textSchema,
	dependents: z.array(nodeIdSchema).max(64),
	repo: repoSchema,
});

const ownerAnswer = z.object({ answer: textSchema });

const normalized = (answer: string): string => answer.trim().replace(/\s+/g, " ").toLowerCase();

async function dependentNodes(context: ServerContext, data: AssumptionData) {
	const graph = await loadGraph(context.deps, data.planSessionId);
	if (graph === null) throw new Error(`plan ${data.planSessionId} cannot be read`);
	return graph.nodes.filter((node) => data.dependents.includes(node.node_id));
}

const amendmentKey = (key: string): string => `assumption-${shortDigest(key)}`;

/** The owner contradicted the default, so the rework carries the owner's override for work already completed. */
async function rework(context: ServerContext, record: FeatureRecord<AssumptionData>): Promise<void> {
	const { data } = record;
	await proposeAmendment(context, {
		planSessionId: data.planSessionId,
		clientKey: amendmentKey(record.key),
		baseRevision: await planHead(context, data.planSessionId),
		invalidates: data.dependents,
		reason: `assumption ${data.questionId} was contradicted`,
		ownerOverride: true,
		...(record.repo === null ? {} : { repo: record.repo }),
	});
}

export const assumptionModule = feature<AssumptionData>({
	id: ASSUMPTION,
	read: "surface",
	create: creation<AssumptionData, z.infer<typeof assumed>>({
		role: "surface",
		input: assumed,
		key: (input) => recordKey(input.planSessionId, input.questionId),
		repo: (input) => input.repo,
		guard: ({ deps, input }) => repoRefusal(deps, input.planSessionId, input.repo),
		data: ({ input }) => ({ planSessionId: input.planSessionId, questionId: input.questionId, defaultAnswer: input.defaultAnswer, dependents: input.dependents }),
		event: "ultrathink.assumption.recorded",
	}),
	actions: {
		confirm: action<AssumptionData, z.infer<typeof ownerAnswer>>({
			from: ["assumed"],
			to: "confirmed",
			role: "surface",
			input: ownerAnswer,
			guard: async (context) => {
				if (normalized(context.input.answer) !== normalized(context.record.data.defaultAnswer)) return "the answer differs from the default: contradict it instead";
				// The session owner only: a delegate records assumptions but does not answer them.
				return planOwnerRefusal(context, context.record.data.planSessionId);
			},
			data: ({ record, input, actor }) => ({ ...record.data, answer: input.answer, answeredBy: actor.surface }),
		}),
		contradict: action<AssumptionData, z.infer<typeof ownerAnswer>>({
			from: ["assumed"],
			to: "contradicted",
			role: "surface",
			input: ownerAnswer,
			guard: async (context) => {
				if (normalized(context.input.answer) === normalized(context.record.data.defaultAnswer)) return "the answer matches the default: confirm it instead";
				return planOwnerRefusal(context, context.record.data.planSessionId);
			},
			data: ({ record, input, actor }) => ({ ...record.data, answer: input.answer, answeredBy: actor.surface }),
			effect: async (context) => {
				const rework = await context.features.act(ASSUMPTION, context.record.key, "schedule_rework");
				if (!rework.ok) await context.features.act(ASSUMPTION, context.record.key, "drop");
			},
			event: "ultrathink.assumption.contradicted",
		}),
		schedule_rework: action<AssumptionData, unknown>({
			from: ["contradicted"],
			to: "rework_scheduled",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const nodes = await dependentNodes(context, context.record.data);
				return nodes.some((node) => isStarted(node, context.deps.now())) ? null : "no dependent node has started";
			},
			data: ({ record }) => ({ ...record.data, amendment: recordKey(record.data.planSessionId, amendmentKey(record.key)) }),
			effect: async (context) => rework(context, context.moved),
		}),
		drop: action<AssumptionData, unknown>({
			from: ["contradicted"],
			to: "closed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const nodes = await dependentNodes(context, context.record.data);
				return nodes.some((node) => isStarted(node, context.deps.now())) ? "a dependent node has started: schedule rework" : null;
			},
		}),
		close_confirmed: action<AssumptionData, unknown>({
			from: ["confirmed"],
			to: "closed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const nodes = await dependentNodes(context, context.record.data);
				const complete = nodes.filter((node) => node.state === "completed").length === context.record.data.dependents.length;
				return complete ? null : "dependents are not complete";
			},
		}),
		close_reworked: action<AssumptionData, unknown>({
			from: ["rework_scheduled"],
			to: "closed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data, updatedAt } = context.record;
				const applied = await appliedAmendments(context, data.planSessionId);
				return reworkLanded(applied, data.amendment, data.dependents, updatedAt) ? null : "the amendment has not been applied";
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords<AssumptionData>(context, ASSUMPTION, { state: ["contradicted", "confirmed", "rework_scheduled"] })) {
				if (record.state === "confirmed") await context.features.act(ASSUMPTION, record.key, "close_confirmed");
				else if (record.state === "rework_scheduled") {
					// An amendment the effect did not record or submit is made now.
					if (!(await context.features.act(ASSUMPTION, record.key, "close_reworked")).ok) await rework(context, record);
				} else if (!(await context.features.act(ASSUMPTION, record.key, "schedule_rework")).ok) await context.features.act(ASSUMPTION, record.key, "drop");
			}
		},
	},
});

export interface FollowUpData {
	readonly planSessionId: string;
	readonly hostMessageId: string;
	readonly hostSessionId: string;
	readonly seq: number;
	readonly promptDigest: string;
	readonly effect?: "amend" | "replace" | "aside";
	readonly revision?: number;
	readonly newSession?: string;
}

const followUp = z.object({
	planSessionId: planIdSchema,
	hostMessageId: tokenSchema,
	hostSessionId: tokenSchema,
	prompt: z.string().min(1).max(20_000),
	repo: repoSchema,
});

const classification = z.object({ effect: z.enum(["amend", "replace", "aside"]), hostSessionId: tokenSchema });
const restart = z.object({ newSession: planIdSchema });

function followUpsOf(context: ServerContext, planSessionId: string) {
	return allRecords<FollowUpData>(context, FOLLOWUP, { keyPrefix: `${planSessionId}|` });
}

/** Follow-ups apply in the order they were sent. */
async function orderRefusal(context: ActionContext<FollowUpData, unknown>): Promise<string | null> {
	const { data } = context.record;
	const earlier = (await followUpsOf(context, data.planSessionId)).find(
		(other) => other.data.seq < data.seq && (other.state === "queued" || other.state === "classified"),
	);
	return earlier === undefined ? null : `follow-up ${earlier.data.seq} has not been applied yet`;
}

export const followUpModule = feature<FollowUpData>({
	id: FOLLOWUP,
	create: creation<FollowUpData, z.infer<typeof followUp>>({
		role: "surface",
		input: followUp,
		key: (input) => recordKey(input.planSessionId, input.hostMessageId),
		repo: (input) => input.repo,
		// Held from the sequence read to the insert, so two follow-ups never share a number.
		lock: ({ input }) => `ultrathink:followups:${input.planSessionId}`,
		guard: async (context) => (await ownerRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: async (context) => {
			const { input } = context;
			const earlier = await followUpsOf(context, input.planSessionId);
			return {
				planSessionId: input.planSessionId,
				hostMessageId: input.hostMessageId,
				hostSessionId: input.hostSessionId,
				seq: Math.max(0, ...earlier.map((record) => record.data.seq)) + 1,
				promptDigest: digest(input.prompt),
			};
		},
		event: "ultrathink.followup.queued",
	}),
	actions: {
		classify: action<FollowUpData, z.infer<typeof classification>>({
			from: ["queued"],
			to: "classified",
			role: "owner",
			input: classification,
			guard: async ({ record, input, deps }) => {
				if (input.hostSessionId !== record.data.hostSessionId) return "the follow-up belongs to another host session";
				const boundaries = await participantFacts(deps, record.data.planSessionId, "ultrathink.stage.boundary");
				const reached = boundaries.some((event) => Date.parse(event.ts) >= Date.parse(record.createdAt));
				return reached ? null : "the planner has not reached a stage boundary since this follow-up";
			},
			data: ({ record, input }) => ({ ...record.data, effect: input.effect }),
		}),
		fold: action<FollowUpData, unknown>({
			from: ["classified"],
			to: "folded",
			role: "owner",
			input: z.unknown(),
			guard: async (context) => (context.record.data.effect !== "amend" ? "the effect is not amend" : orderRefusal(context)),
			data: async (context) => ({ ...context.record.data, revision: await planHead(context, context.record.data.planSessionId) }),
			event: "ultrathink.followup.applied",
		}),
		restart: action<FollowUpData, z.infer<typeof restart>>({
			from: ["classified"],
			to: "restarted",
			role: "owner",
			input: restart,
			guard: async (context) => {
				if (context.record.data.effect !== "replace") return "the effect is not replace";
				if (context.input.newSession === context.record.data.planSessionId) return "a restart needs a new planning session";
				if ((await loadGraph(context.deps, context.input.newSession)) === null) return "the new planning session is not registered";
				return orderRefusal(context);
			},
			data: ({ record, input }) => ({ ...record.data, newSession: input.newSession }),
			event: "ultrathink.followup.applied",
		}),
		answer_aside: action<FollowUpData, unknown>({
			from: ["classified"],
			to: "answered_aside",
			role: "owner",
			input: z.unknown(),
			guard: (context) => (context.record.data.effect !== "aside" ? "the effect is not aside" : orderRefusal(context)),
			event: "ultrathink.followup.applied",
		}),
	},
	queries: {
		/** A plan with follow-ups not yet applied is possibly outdated; the prompt itself is never blocked. */
		status: query<{ planSessionId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema }),
			run: async (context) => {
				const pending = (await followUpsOf(context, context.input.planSessionId)).filter((record) => record.state === "queued" || record.state === "classified");
				return { possiblyOutdated: pending.length > 0, pending: pending.map((record) => record.data.seq).sort((a, b) => a - b) };
			},
		}),
	},
});
