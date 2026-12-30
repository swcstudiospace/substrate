/** CF-STEERING-09 revoke and supersede, CF-STEERING-12 ordered multi-step sequences. */
import { z } from "zod";
import { STEERING_PRIORITIES } from "../../../planning/steering.ts";
import type { DirectiveSequence, DirectiveSupersession } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type Actor, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { ID, BODY, BINDING, NONE, answerDirective, held, inboxOf, queueDirective, records, sessionAnswer, sessionProof } from "./lib.ts";

const SUPERSESSION = "CF-STEERING-09";
const SEQUENCE = "CF-STEERING-12";

export type SupersessionData = DirectiveSupersession & {
	sessionId: string;
	author: string;
};

/** The inbox's lock decides between this and the session's answer: exactly one wins. */
async function withdraw(deps: FeatureDeps, directiveId: string): Promise<string | null> {
	const record = held(deps, directiveId);
	if (record?.state === "acknowledged" && record.reason === "withdrawn") return null;
	const result = await answerDirective(deps, directiveId, "declined", { reason: "withdrawn" });
	return result.ok ? null : result.reason;
}

const mayWithdraw = (actor: Actor, author: string): string | null => (actor.isOperator || actor.isServer || actor.surface === author ? null : "only the author or an operator may withdraw this directive");

/** Tells a session that may already have read the directive not to act on it. */
async function retract(deps: FeatureDeps, data: SupersessionData, principal: string): Promise<void> {
	const replacement = data.supersededBy === null ? "" : ` Directive ${data.supersededBy} replaces it.`;
	const problem = await queueDirective(deps, {
		id: `retract-${data.directiveId}`.slice(0, 128),
		sessionId: data.sessionId,
		action: "annotate",
		priority: "high",
		body: `Retraction: directive ${data.directiveId} was withdrawn. If you already received it, do not act on it.${replacement}`,
		principal,
	});
	if (problem !== null) throw new Error(problem);
}

interface SupersessionInput {
	directive_id: string;
	superseded_by?: string | undefined;
}

const withdrawal = (to: "revoked" | "superseded") =>
	action<SupersessionData, unknown>({
		from: ["queued"],
		to,
		role: "surface",
		input: NONE,
		guard: async ({ deps, record, actor }) => {
			const { supersededBy, sessionId, author, directiveId } = record.data;
			const refusal = mayWithdraw(actor, author);
			if (refusal !== null) return refusal;
			if (to === "revoked") {
				if (supersededBy !== null) return "this record names a replacement; supersede it instead";
			} else {
				const replacement = supersededBy === null ? null : held(deps, supersededBy);
				if (replacement?.state !== "queued" || replacement.directive.targetSessionId !== sessionId) return "no queued replacement for this session is named";
			}
			return withdraw(deps, directiveId);
		},
		data: ({ record, actor }) => ({ ...record.data, revokedBy: actor.surface }),
		effect: ({ deps, moved, actor }) => retract(deps, moved.data, actor.surface),
		event: to === "revoked" ? "steering.revoked" : "steering.superseded",
	});

export const supersession = feature<SupersessionData>({
	id: SUPERSESSION,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.author,
	create: creation<SupersessionData, SupersessionInput>({
		role: "surface",
		input: z.object({ directive_id: ID, superseded_by: ID.optional() }),
		key: (input) => `${input.directive_id}:${input.superseded_by ?? ""}`,
		guard: ({ deps, input, actor }) => {
			if (inboxOf(deps) === null) return "the steering inbox is not configured; the directive stands";
			const record = held(deps, input.directive_id);
			if (record === null) return "the inbox holds no such directive";
			if (record.state !== "queued") return `the acknowledgement committed first (outcome ${record.outcome})`;
			if (input.superseded_by === input.directive_id) return "a directive cannot replace itself";
			return mayWithdraw(actor, record.directive.author.principalId);
		},
		data: ({ deps, input, actor }) => {
			const record = held(deps, input.directive_id);
			if (record === null) throw new Error("the inbox lost the directive between guard and record");
			return {
				directiveId: input.directive_id,
				supersededBy: input.superseded_by ?? null,
				revokedBy: actor.surface,
				sessionId: record.directive.targetSessionId,
				author: record.directive.author.principalId,
			};
		},
	}),
	actions: {
		revoke: withdrawal("revoked"),
		supersede: withdrawal("superseded"),
		acknowledge: action<SupersessionData, unknown>({
			from: ["queued"],
			to: "acknowledged",
			role: "server",
			input: NONE,
			guard: ({ deps, record }) => (sessionAnswer(held(deps, record.data.directiveId)) !== null ? null : "the session has not answered"),
		}),
	},
	sweep: {
		everySeconds: 10,
		run: async (context) => {
			for (const record of await records<SupersessionData>(context, SUPERSESSION, { state: "queued" })) {
				if (sessionAnswer(held(context.deps, record.data.directiveId)) !== null) await context.features.act(SUPERSESSION, record.key, "acknowledge");
			}
		},
	},
});

interface Step {
	directiveId: string;
	dependsOn: string[];
	action: "annotate" | "redirect" | "pause";
	priority: "low" | "normal" | "high";
	body: string;
}

export type SequenceData = Omit<DirectiveSequence, "steps"> & {
	steps: Step[];
	sessionId: string;
	author: string;
	released: string[];
	applied: string[];
	/** Set when an abort leaves the session paused: the operator is offered a resume. */
	resumeOffered: boolean;
};

interface SequenceInput {
	sequence_id: string;
	session_id: string;
	steps: {
		action: Step["action"];
		body: string;
		priority?: Step["priority"] | undefined;
		depends_on?: number[] | undefined;
	}[];
}

const outcomeOf = (deps: FeatureDeps, id: string): "applied" | "declined" | null => {
	const record = held(deps, id);
	return record?.state === "acknowledged" ? record.outcome : null;
};

const appliedSteps = (deps: FeatureDeps, data: SequenceData): string[] =>
	data.steps.map((step) => step.directiveId).filter((id) => data.applied.includes(id) || outcomeOf(deps, id) === "applied");

const ready = (data: SequenceData, applied: readonly string[]): Step[] =>
	data.steps.filter((step) => !data.released.includes(step.directiveId) && step.dependsOn.every((id) => applied.includes(id)));

async function release(deps: FeatureDeps, data: SequenceData, steps: readonly Step[]): Promise<string | null> {
	for (const step of steps) {
		const problem = await queueDirective(deps, { id: step.directiveId, sessionId: data.sessionId, action: step.action, priority: step.priority, body: step.body, principal: data.author });
		if (problem !== null) return problem;
	}
	return null;
}

const afterStep = (deps: FeatureDeps, data: SequenceData): SequenceData => {
	const applied = appliedSteps(deps, data);
	const released = [...data.released, ...ready(data, applied).map((step) => step.directiveId)];
	return { ...data, applied, released, cursor: applied.length };
};

async function drive(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<SequenceData>(SEQUENCE, key);
	if (record === null || record.state !== "running") return;
	const { deps } = context;
	const { data } = record;
	const declined = data.released.find((id) => outcomeOf(deps, id) === "declined");
	if (declined !== undefined) {
		await context.features.act(SEQUENCE, key, "abort", { directive_id: declined });
		return;
	}
	const applied = appliedSteps(deps, data);
	if (applied.length === data.steps.length) {
		await context.features.act(SEQUENCE, key, "complete");
		return;
	}
	if (applied.length > data.applied.length) await context.features.act(SEQUENCE, key, "advance", { cursor: applied.length });
}

export const sequences = feature<SequenceData>({
	id: SEQUENCE,
	create: creation<SequenceData, SequenceInput>({
		role: "operator",
		input: z.object({
			sequence_id: ID.max(100),
			session_id: ID,
			steps: z
				.array(z.object({ action: z.enum(["annotate", "redirect", "pause"]), body: BODY, priority: z.enum(STEERING_PRIORITIES).optional(), depends_on: z.array(z.number().int().nonnegative()).max(20).optional() }))
				.min(1)
				.max(20),
		}),
		key: (input) => input.sequence_id,
		guard: ({ input }) => (input.steps.every((step, index) => (step.depends_on ?? []).every((at) => at < index)) ? null : "a step may depend only on earlier steps"),
		data: ({ input, actor }) => {
			const id = (index: number): string => `seq-${input.sequence_id}-${index + 1}`;
			return {
				sequenceId: input.sequence_id,
				sessionId: input.session_id,
				author: actor.surface,
				steps: input.steps.map((step, index) => ({
					directiveId: id(index),
					dependsOn: (step.depends_on ?? (index === 0 ? [] : [index - 1])).map(id),
					action: step.action,
					priority: step.priority ?? "normal",
					body: step.body,
				})),
				cursor: 0,
				released: [],
				applied: [],
				resumeOffered: false,
			};
		},
	}),
	actions: {
		start: action<SequenceData, unknown>({
			from: ["drafted"],
			to: "running",
			role: "operator",
			input: NONE,
			guard: ({ deps, record }) => release(deps, record.data, ready(record.data, [])),
			data: ({ record }) => ({ ...record.data, released: ready(record.data, []).map((step) => step.directiveId) }),
			event: "steering.sequence.step",
		}),
		advance: action<SequenceData, { cursor: number }>({
			from: ["running"],
			to: "running",
			// The cursor names the step: advancing to it again is a retry.
			repeat: "replay",
			role: "operator",
			input: z.object({ cursor: z.number().int().positive() }),
			guard: async ({ deps, record, input }) => {
				const applied = appliedSteps(deps, record.data);
				if (applied.length !== input.cursor || applied.length <= record.data.applied.length) return "no further step has applied";
				if (applied.length === record.data.steps.length) return "the last step applied; complete the sequence";
				return release(deps, record.data, ready(record.data, applied));
			},
			data: ({ deps, record }) => afterStep(deps, record.data),
			event: "steering.sequence.step",
		}),
		complete: action<SequenceData, unknown>({
			from: ["running"],
			to: "completed",
			role: "operator",
			input: NONE,
			guard: ({ deps, record }) => (appliedSteps(deps, record.data).length === record.data.steps.length ? null : "not every step has applied"),
			data: ({ deps, record }) => afterStep(deps, record.data),
			event: "steering.sequence.step",
		}),
		abort: action<SequenceData, { directive_id: string }>({
			from: ["running"],
			to: "aborted",
			role: "operator",
			input: z.object({ directive_id: ID }),
			guard: ({ deps, record, input }) =>
				record.data.released.includes(input.directive_id) && outcomeOf(deps, input.directive_id) === "declined" ? null : "no released step was declined or expired",
			data: ({ deps, record }) => {
				const applied = appliedSteps(deps, record.data);
				const paused = record.data.steps.some((step) => step.action === "pause" && applied.includes(step.directiveId));
				return { ...record.data, applied, resumeOffered: paused };
			},
			event: "steering.sequence.aborted",
		}),
	},
	queries: {
		offers: query<{ sequence_id: string; session_binding?: string | undefined }>({
			role: "surface",
			input: z.object({ sequence_id: ID, session_binding: BINDING }),
			run: async (context) => {
				const record = await context.features.get<SequenceData>(SEQUENCE, context.input.sequence_id);
				if (record === null) return { found: false };
				if (!context.actor.isOperator) {
					const refusal = await sessionProof(context.deps, context.actor, record.data.sessionId, context.input.session_binding);
					if (refusal !== null) return { found: false };
				}
				return {
					found: true,
					resume: record.data.resumeOffered ? { session_id: record.data.sessionId, reason: "the sequence aborted after its pause applied" } : null,
				};
			},
		}),
	},
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			for (const record of await records<SequenceData>(context, SEQUENCE, { state: "running" })) await drive(context, record.key);
		},
	},
});

export const SUPERSEDE_MODULES: readonly FeatureModule[] = [supersession, sequences];
