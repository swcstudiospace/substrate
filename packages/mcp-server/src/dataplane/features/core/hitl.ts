/** CF-CORE-03 cross-host HITL question routing: published to other surfaces' rooms, answered once, read once. */
import { z } from "zod";
import type { RemoteQuestion, RunId } from "../../catalogue/core.ts";
import { operatorSurfaces } from "../../../config.ts";
import { action, creation, feature, writerOf, type FeatureModule } from "../../engine/types.ts";
import { allRecords, Id, LEDGER_DOWN, field, actionOf, Short, SurfaceName, Text, Empty } from "./shared.ts";
import { runEnded, runOwner } from "./run.ts";
import type { Surface } from "../../../types.ts";

const QUESTION = "CF-CORE-03";
const ANSWER_ACTION = "loop.htil.answer";

export interface QuestionData extends Pick<RemoteQuestion, "runId" | "questionId" | "options" | "blocking"> {
	readonly question: string;
	readonly surfaces: readonly Surface[];
	readonly approvers: readonly Surface[];
	readonly routedTo?: readonly Surface[];
	readonly answer?: string;
	readonly answeredBy?: string;
	readonly withdrawnWhy?: string;
}

const QuestionInput = z.strictObject({
	runId: Id,
	questionId: Id,
	question: Text,
	options: z.array(Short).max(16).default([]),
	blocking: z.boolean().default(true),
	surfaces: z.array(SurfaceName).min(1).max(8),
	approvers: z.array(SurfaceName).max(8).default([]),
});
type QuestionInput = z.infer<typeof QuestionInput>;

/** What `route` published, handed from its guard to its data. */
const published = new Map<string, Surface[]>();

const hitl = feature<QuestionData>({
	id: QUESTION,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || record.data.surfaces.includes(actor.surface) || record.data.approvers.includes(actor.surface),
	create: creation<QuestionData, QuestionInput>({
		role: "surface",
		input: QuestionInput,
		key: (input) => `${input.runId}|${input.questionId}`,
		conflict: ({ record, actor }) => (actor.isServer || actor.surface === record.owner ? null : "another surface holds this key"),
		async guard(context) {
			const { actor } = context;
			if (actor.isServer || actor.isOperator) return null;
			const owner = await runOwner(context, context.input.runId);
			if (owner === undefined) return "the run's owner cannot be read";
			return owner === null || owner === actor.surface ? null : "only the run owner asks its questions";
		},
		data: ({ input }) => ({
			runId: input.runId as RunId,
			questionId: input.questionId,
			question: input.question,
			options: input.options,
			blocking: input.blocking,
			surfaces: input.surfaces,
			approvers: input.approvers,
		}),
		async effect(context) {
			await context.features.act(QUESTION, context.record.key, "route", {});
		},
		event: "core.hitl.asked",
	}),
	actions: {
		route: action<QuestionData, Record<string, never>>({
			from: ["asked"],
			to: "routed",
			role: "surface",
			input: Empty,
			async guard(context) {
				const { record } = context;
				const sent: Surface[] = [];
				const choices = record.data.options.length === 0 ? "" : ` Options: ${record.data.options.join(" | ")}`;
				const text = `Question ${record.data.questionId} of ${record.data.runId}: ${record.data.question}${choices}`.slice(0, 4000);
				for (const surface of record.data.surfaces) {
					try {
						const reply = await context.deps.substrate.roomPost(record.owner, { graph_id: record.data.runId, to: surface, text });
						if (reply.status === 200) sent.push(surface);
					} catch {
						// An unreachable surface is left out; the question is routed only if one surface has it.
					}
				}
				if (sent.length === 0) return "the remote route is unavailable; the host's local queue stays authoritative";
				published.set(record.key, sent);
				return null;
			},
			data({ record }) {
				const routedTo = published.get(record.key) ?? [];
				published.delete(record.key);
				return { ...record.data, routedTo };
			},
		}),
		answer: action<QuestionData, { answer: string; by?: Surface | undefined }>({
			from: ["routed"],
			to: "answered",
			role: "surface",
			/** `by` is the server's: the surface the HITL bus authenticated as answering. */
			input: z.strictObject({ answer: Text, by: SurfaceName.optional() }),
			event: "core.hitl.answered",
			guard(context) {
				const { record, actor, input, deps } = context;
				if (input.by !== undefined && !actor.isServer) return "only the server answers for another surface";
				const by = input.by ?? actor.surface;
				const permitted = actor.isOperator || by === record.owner || record.data.approvers.includes(by) || operatorSurfaces(deps.config).has(by) || (actor.isServer && input.by === undefined);
				return permitted ? null : "only the run owner or an appointed approver answers";
			},
			data: ({ record, actor, input }) => ({ ...record.data, answer: input.answer, answeredBy: input.by ?? actor.surface }),
		}),
		read: action<QuestionData, { runId: string }>({
			from: ["answered"],
			to: "delivered",
			role: "owner",
			input: z.strictObject({ runId: Id }),
			guard: ({ record, input }) => (input.runId === record.data.runId ? null : "the answer belongs to another run"),
		}),
		withdraw: action<QuestionData, Record<string, never>>({
			from: ["asked", "routed"],
			to: "withdrawn",
			role: "owner",
			input: Empty,
			async guard(context) {
				const ended = await runEnded(context, context.record.data.runId, context.record.createdAt);
				if (ended === null) return LEDGER_DOWN;
				return ended ? null : "the run has not been cancelled";
			},
			data: ({ record }) => ({ ...record.data, withdrawnWhy: "the run was cancelled" }),
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end" || event.payload["action"] === ANSWER_ACTION,
		async handle(event, context) {
			if (event.graph_id === null) return;
			const writer = writerOf(event);
			const answer = field(event, "answer");
			for (const record of await allRecords<QuestionData>(context, QUESTION, { keyPrefix: `${event.graph_id}|`, state: ["asked", "routed"] })) {
				if (event.kind === "session.end") {
					await context.features.act(QUESTION, record.key, "withdraw", {});
					continue;
				}
				// An unstamped answer is nobody's word.
				if (writer !== null && actionOf(event) === ANSWER_ACTION && field(event, "question_id") === record.data.questionId && answer !== null) {
					await context.features.act(QUESTION, record.key, "answer", { answer: answer.slice(0, 4000), ...(writer === "server" ? {} : { by: writer }) });
				}
			}
		},
	},
	// A graph can reach its terminal state after the last session ended.
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<QuestionData>(context, QUESTION, { state: ["asked", "routed"] })) await context.features.act(QUESTION, record.key, "withdraw", {});
		},
	},
});

export const hitlModules: readonly FeatureModule[] = [hitl];
