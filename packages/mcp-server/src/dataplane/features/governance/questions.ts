/** CF-GOVERNANCE-05 deduplicated asker answer delivery and CF-GOVERNANCE-06 expired blocking question disposition. */
import { z } from "zod";
import type { GovernanceAnswerDelivery, GovernanceDeliveryReceipt, GovernanceExpiredDecision, GovernanceExpiryDisposition } from "../../catalogue/governance.ts";
import { HTIL_ANSWER_ACTION, HTIL_EXPIRED_ACTION, type HtilAsker, type HtilQuestionRow } from "../../../loop-htil-bus.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, graphEnded, graphOf, holdsIn, Id, parties, past, question, Reason, records, sha256, stash, type Questions } from "./common.ts";

const DELIVERY = "CF-GOVERNANCE-05";
const EXPIRED = "CF-GOVERNANCE-06";
const RETRY_BUDGET = 5;
const CLAIM_SECONDS = 1800;

export interface DeliveryData extends GovernanceAnswerDelivery, Omit<GovernanceDeliveryReceipt, "deliveryKey"> {}
export interface ExpiredData extends GovernanceExpiredDecision {
	readonly asking: readonly HtilAsker[];
	readonly claimedBy: Surface | null;
	readonly claimUntil: string | null;
	readonly disposition?: GovernanceExpiryDisposition & { readonly reason: string | null };
}

const deliveryKey = (questionId: string, graphId: string, askerQuestionId: string): string => `${questionId}|${graphId}|${askerQuestionId}`;

/** `repo` is the asking graph's, so repository scope applies to who reads the delivery. */
const DeliveryInput = z.strictObject({ questionId: Id, graphId: Id, askerQuestionId: Id, repo: z.string().max(256).nullable().default(null) });
type DeliveryInput = z.infer<typeof DeliveryInput>;

function delivery(questions: Questions): FeatureModule {
	/** Refused emits per record; the count is stored with the move that ends it. */
	const attempts = new Map<string, number>();
	const stored = stash<string>();
	/** Emits the answer to the asker's graph; a reason when the ledger did not store it. */
	const send = async (context: ServerContext, data: DeliveryData, key: string): Promise<{ eventId: string } | { reason: string }> => {
		const row = await question(questions, context, data.questionId);
		if (row?.status !== "answered" || row.answer === null) return { reason: "the answer cannot be read" };
		try {
			const result = await context.deps.substrate.emit(
				{
					surface: "substrate",
					kind: "note",
					summary: `htil answer: ${data.askerQuestionId}`,
					graph_id: data.graphId,
					...(data.nodeId === null ? {} : { node_id: data.nodeId }),
					session_id: `htil-delivery:${sha256(key).slice(0, 32)}`,
					action: HTIL_ANSWER_ACTION,
					payload: { action: HTIL_ANSWER_ACTION, question_id: data.askerQuestionId, source_question_id: data.questionId, graph_id: data.graphId, project: data.project, answer: row.answer, delivery: key },
					idempotency_key: `answer-delivery:${sha256(key)}`,
				},
				{ writer: "server" },
			);
			return result.stored ? { eventId: result.event.id } : { reason: "the ledger did not store the answer" };
		} catch {
			return { reason: "the ledger is down" };
		}
	};
	const deliver = (name: "deliver" | "retry") =>
		action<DeliveryData, Record<string, never>>({
			from: [name === "deliver" ? "owed" : "failed"],
			to: "delivered",
			role: "server",
			input: z.strictObject({}),
			async guard(context) {
				const sent = await send(context, context.record.data, context.record.key);
				if ("eventId" in sent) return stored.put(context, sent.eventId);
				attempts.set(context.record.key, (attempts.get(context.record.key) ?? context.record.data.attempts) + 1);
				return sent.reason;
			},
			data(context) {
				const tries = (attempts.get(context.record.key) ?? context.record.data.attempts) + 1;
				attempts.delete(context.record.key);
				return { ...context.record.data, eventId: stored.take(context) ?? null, attempts: tries };
			},
			event: "governance.answer_delivery.delivered",
		});
	const ensure = async (context: ServerContext, row: HtilQuestionRow): Promise<void> => {
		for (const asker of row.askers) {
			const key = deliveryKey(row.question_id, asker.graph_id, asker.question_id);
			if ((await context.features.get(DELIVERY, key)) === null) await context.features.create(DELIVERY, { questionId: row.question_id, graphId: asker.graph_id, askerQuestionId: asker.question_id, repo: (await graphOf(context, asker.graph_id))?.repo ?? null });
		}
	};
	return feature<DeliveryData>({
		id: DELIVERY,
		read: "surface",
		create: creation<DeliveryData, DeliveryInput>({
			role: "server",
			input: DeliveryInput,
			key: (input) => deliveryKey(input.questionId, input.graphId, input.askerQuestionId),
			repo: (input) => input.repo,
			async guard(context) {
				const row = await question(questions, context, context.input.questionId);
				if (row?.status !== "answered") return "the question is not answered";
				return row.askers.some((asker) => asker.graph_id === context.input.graphId && asker.question_id === context.input.askerQuestionId) ? null : "the question does not list this asker";
			},
			async data(context) {
				const { input } = context;
				const row = await question(questions, context, input.questionId);
				const asker = row?.askers.find((item) => item.graph_id === input.graphId && item.question_id === input.askerQuestionId);
				return { questionId: input.questionId, graphId: input.graphId, askerQuestionId: input.askerQuestionId, project: asker?.project ?? "", nodeId: asker?.node_id || null, answerDigest: sha256(row?.answer ?? ""), eventId: null, consumedBy: null, attempts: 0 };
			},
			async effect(context) {
				await attempt(context, DELIVERY, context.record.key, ["moot", "deliver"]);
			},
			event: "governance.answer_delivery.owed",
		}),
		actions: {
			deliver: deliver("deliver"),
			retry: deliver("retry"),
			fail: action<DeliveryData, Record<string, never>>({
				from: ["owed"],
				to: "failed",
				role: "server",
				input: z.strictObject({}),
				guard: ({ record }) => ((attempts.get(record.key) ?? 0) >= RETRY_BUDGET ? null : "the retry budget is not spent"),
				data: ({ record }) => ({ ...record.data, attempts: attempts.get(record.key) ?? record.data.attempts }),
				event: "governance.answer_delivery.failed",
			}),
			consume: action<DeliveryData, Record<string, never>>({
				from: ["delivered"],
				to: "consumed",
				role: "surface",
				input: z.strictObject({}),
				async guard(context) {
					const { record, actor } = context;
					return actor.isOperator || (await holdsIn(context, record.data.graphId, record.data.nodeId, actor.surface)) ? null : "only the asking node's lease holder or an operator acknowledges";
				},
				data: ({ record, actor }) => ({ ...record.data, consumedBy: actor.surface }),
				event: "governance.answer_delivery.consumed",
			}),
			moot: action<DeliveryData, Record<string, never>>({
				from: ["owed", "delivered"],
				to: "moot",
				role: "server",
				input: z.strictObject({}),
				async guard(context) {
					return (await graphEnded(context, context.record.data.graphId)) ? null : "the asking graph is not terminal";
				},
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === HTIL_ANSWER_ACTION && event.payload["delivery"] === undefined,
			async handle(event, context) {
				const id = event.payload["question_id"];
				const row = typeof id === "string" ? await question(questions, context, id) : null;
				if (row?.status === "answered") await ensure(context, row);
			},
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				// From the rows, not the events: an answer saved whose emit failed, or an asker attached late, is still owed.
				for (const row of (await questions(context)?.listQuestions()) ?? []) if (row.status === "answered") await ensure(context, row);
				for (const record of await records<DeliveryData>(context, DELIVERY, ["owed", "failed", "delivered"])) {
					await attempt(context, DELIVERY, record.key, record.state === "owed" ? ["moot", "deliver", "fail"] : record.state === "failed" ? ["retry"] : ["moot"]);
				}
			},
		},
	});
}

async function liveAskers(context: ServerContext, asking: readonly HtilAsker[]): Promise<HtilAsker[]> {
	const live: HtilAsker[] = [];
	for (const asker of asking) if (!(await graphEnded(context, asker.graph_id))) live.push(asker);
	return live;
}
async function holdsAsking(context: ServerContext, data: ExpiredData, surface: Surface): Promise<boolean> {
	for (const asker of data.asking) if (await holdsIn(context, asker.graph_id, asker.node_id || null, surface)) return true;
	return false;
}

const Accept = z.strictObject({ reason: Reason });
type Accept = z.infer<typeof Accept>;
const Reask = z.strictObject({ successorQuestionId: Id });
type Reask = z.infer<typeof Reask>;

function expired(questions: Questions): FeatureModule {
	const decided = (record: { key: string; data: ExpiredData }, choice: GovernanceExpiryDisposition["choice"], by: Surface, successor: string | null, reason: string | null): ExpiredData => ({
		...record.data,
		disposition: { questionId: record.data.questionId, choice, decidedBy: by, successorQuestionId: successor, reason },
	});
	const holder = ({ record, actor }: { record: { data: ExpiredData }; actor: { surface: Surface; isOperator: boolean } }): string | null =>
		actor.isOperator || actor.surface === record.data.claimedBy ? null : "only the claimer or an operator decides";
	const lock = ({ record }: { record: { key: string } }) => `expired|${record.key}`;
	return feature<ExpiredData>({
		id: EXPIRED,
		read: parties<ExpiredData>((data) => [data.claimedBy]),
		create: creation<ExpiredData, { questionId: string }>({
			role: "server",
			input: z.strictObject({ questionId: Id }),
			key: (input) => input.questionId,
			async guard(context) {
				const row = await question(questions, context, context.input.questionId);
				return row?.status === "expired" && row.blocking ? null : "the question is not an expired blocking question";
			},
			async data(context) {
				const row = await question(questions, context, context.input.questionId);
				if (row === null) throw new Error("the bus cannot be read");
				return { questionId: row.question_id, askers: row.askers.map((asker) => `${asker.project}|${asker.graph_id}|${asker.question_id}`), asking: row.askers, blocking: row.blocking, defaultAnswer: row.default_answer, expiredAt: row.expired_at ?? row.updated_at, claimedBy: null, claimUntil: null };
			},
			event: "governance.expired_question.opened",
		}),
		actions: {
			claim: action<ExpiredData, Record<string, never>>({
				from: ["orphaned"],
				to: "claimed",
				role: "surface",
				input: z.strictObject({}),
				lock,
				async guard(context) {
					return context.actor.isOperator || (await holdsAsking(context, context.record.data, context.actor.surface)) ? null : "only an operator or an asking node's lease holder claims";
				},
				data: (context) => ({ ...context.record.data, claimedBy: context.actor.surface, claimUntil: after(context, CLAIM_SECONDS) }),
				event: "governance.expired_question.claimed",
			}),
			release: action<ExpiredData, Record<string, never>>({
				from: ["claimed"],
				to: "orphaned",
				role: "server",
				input: z.strictObject({}),
				guard: (context) => (context.record.data.claimUntil !== null && past(context, context.record.data.claimUntil) ? null : "the claim window has not passed"),
				data: ({ record }) => ({ ...record.data, claimedBy: null, claimUntil: null }),
			}),
			reask: action<ExpiredData, Reask>({
				from: ["claimed"],
				to: "reasked",
				role: "surface",
				input: Reask,
				async guard(context) {
					const denied = holder(context);
					if (denied !== null) return denied;
					const [old, next] = [await question(questions, context, context.record.data.questionId), await question(questions, context, context.input.successorQuestionId)];
					if (old === null || next?.status !== "open" || next.fingerprint !== old.fingerprint) return "the successor is not an open question of the same shape";
					const missing = (await liveAskers(context, context.record.data.asking)).filter((asker) => !next.askers.some((item) => item.graph_id === asker.graph_id));
					return missing.length === 0 ? null : `the successor does not carry ${missing.map((asker) => asker.graph_id).join(", ")}`;
				},
				data: ({ record, actor, input }) => decided(record, "reask", actor.surface, input.successorQuestionId, null),
				event: "governance.expired_question.reasked",
			}),
			default: action<ExpiredData, Accept>({
				from: ["claimed"],
				to: "defaulted",
				role: "operator",
				input: Accept,
				guard: ({ record }) => (record.data.defaultAnswer === null ? "the question records no default" : null),
				data: ({ record, actor, input }) => decided(record, "accept_default", actor.surface, null, input.reason),
				event: "governance.expired_question.defaulted",
			}),
			abandon: action<ExpiredData, Record<string, never>>({
				from: ["orphaned", "claimed"],
				to: "abandoned",
				role: "surface",
				input: z.strictObject({}),
				async guard(context) {
					const { record, actor } = context;
					if (record.state === "claimed" && actor.isOperator) return null;
					return (await liveAskers(context, record.data.asking)).length === 0 ? null : "an asking graph is still live";
				},
				data: ({ record, actor }) => decided(record, "abandon", actor.surface, null, null),
				event: "governance.expired_question.abandoned",
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === HTIL_EXPIRED_ACTION,
			async handle(event, context) {
				const id = event.payload["question_id"];
				if (typeof id === "string") await context.features.create(EXPIRED, { questionId: id });
			},
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				for (const row of (await questions(context)?.listQuestions()) ?? []) {
					if (row.status === "expired" && row.blocking && (await context.features.get(EXPIRED, row.question_id)) === null) await context.features.create(EXPIRED, { questionId: row.question_id });
				}
				for (const record of await records<ExpiredData>(context, EXPIRED, ["orphaned", "claimed"])) await attempt(context, EXPIRED, record.key, record.state === "claimed" ? ["release"] : ["abandon"]);
			},
		},
	});
}

export function questionModules(questions: Questions): readonly FeatureModule[] {
	return [delivery(questions), expired(questions)];
}
