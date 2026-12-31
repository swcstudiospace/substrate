/** CF-GOVERNANCE-03 attested gate precedent ratification and CF-GOVERNANCE-04 ruling withdrawal with reliance recall. */
import { z } from "zod";
import type { GovernancePrecedentRatification, GovernancePrecedentReliance, GovernanceRulingWithdrawal } from "../../catalogue/governance.ts";
import { findPrecedents, PRECEDENT_APPLIED_ACTION, PRECEDENT_MAX_AGE_DAYS, type PrecedentQuery, type PrecedentResult, type PrecedentRow } from "../../../gate-precedent.ts";
import { HTIL_ANSWER_ACTION, HTIL_ASK_ACTION, normaliseShapeText, type HtilQuestionRow } from "../../../loop-htil-bus.ts";
import { operatorSurfaces } from "../../../config.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, query, writerOf, type Actor, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { attempt, events, graphEnded, holdsIn, Id, past, question, Reason, records, sha256, type Questions } from "./common.ts";

const RATIFY = "CF-GOVERNANCE-03";
const WITHDRAW = "CF-GOVERNANCE-04";
const SWEEP_SECONDS = 60;
export const WITHDRAWAL_DISPOSITION_ACTION = "governance.ruling_withdrawal.disposition";

export interface Attestation {
	readonly questionId: string;
	readonly answeredBy: string;
	/** The authenticated surface the answer note carries; null when none does. */
	readonly surface: string | null;
	readonly operatorConfirmed: boolean;
}
export interface RatifyData extends GovernancePrecedentRatification {
	readonly latestAnsweredAt: string;
	readonly attestations: readonly Attestation[];
}
export interface WithdrawData extends GovernanceRulingWithdrawal {
	readonly answerDigest: string;
	readonly reliances: readonly GovernancePrecedentReliance[];
}

export const answerDigestOf = (answer: string): string => sha256(normaliseShapeText(answer));
const ratifyKey = (fingerprint: string, answer: string): string => `${fingerprint}|${answerDigestOf(answer)}`;

async function answered(questions: Questions, context: ServerContext, fingerprint?: string): Promise<HtilQuestionRow[]> {
	const rows = (await questions(context)?.listQuestions()) ?? [];
	return rows.filter((row) => row.status === "answered" && row.answer !== null && (fingerprint === undefined || row.fingerprint === fingerprint));
}

/** Question ids whose answer is withdrawn: they count toward no precedent. */
export async function withdrawnQuestions(context: ServerContext): Promise<Set<string>> {
	return new Set((await records<WithdrawData>(context, WITHDRAW, ["withdrawn", "notifying", "closed"])).map((record) => record.data.questionId));
}

const ANSWER_WRITER_TTL_MS = 60_000;
const ANSWER_WRITER_CAP = 1024;
type AnswerWriterEntry = { writer: Surface; at: number };
/** Proven answer writers, per ledger client, so guards and sweeps do not walk the same question's notes again. */
const answerWriters = new WeakMap<object, Map<string, AnswerWriterEntry>>();

/** Who the answer notes of a question were authenticated as. */
async function writerOfAnswer(context: ServerContext, questionId: string): Promise<Surface | null> {
	const client = context.deps.substrate.greptime;
	const now = context.deps.now().getTime();
	if (client !== null && client !== undefined) {
		const cached = answerWriters.get(client)?.get(questionId);
		if (cached !== undefined && now >= cached.at && now - cached.at < ANSWER_WRITER_TTL_MS) return cached.writer;
	}
	const remember = (writer: Surface): Surface => {
		if (client !== null && client !== undefined) {
			let entries = answerWriters.get(client);
			if (entries === undefined) {
				entries = new Map();
				answerWriters.set(client, entries);
			}
			if (entries.size >= ANSWER_WRITER_CAP) entries.delete(entries.keys().next().value ?? "");
			entries.set(questionId, { writer, at: now });
		}
		return writer;
	};
	for (const note of await events(context, { action: HTIL_ANSWER_ACTION, session_id: `htil:${questionId}` })) {
		const writer = writerOf(note);
		if (writer !== null && writer !== "server") return remember(writer);
	}
	return null;
}

async function attestations(context: ServerContext, rows: readonly HtilQuestionRow[], previous: readonly Attestation[]): Promise<Attestation[]> {
	const out: Attestation[] = [];
	for (const row of rows) {
		const before = previous.find((item) => item.questionId === row.question_id);
		out.push({ questionId: row.question_id, answeredBy: row.answered_by ?? "", surface: await writerOfAnswer(context, row.question_id), operatorConfirmed: before?.operatorConfirmed ?? false });
	}
	return out;
}

const attested = (item: Attestation): boolean => item.operatorConfirmed || item.surface === item.answeredBy;
const misattributed = (item: Attestation): boolean => !item.operatorConfirmed && item.surface !== null && item.surface !== item.answeredBy;

/** The rows of this shape and answer, without withdrawn ones. */
async function supporting(questions: Questions, context: ServerContext, fingerprint: string, answer: string): Promise<HtilQuestionRow[]> {
	const withdrawn = await withdrawnQuestions(context);
	return (await answered(questions, context, fingerprint)).filter((row) => normaliseShapeText(row.answer ?? "") === normaliseShapeText(answer) && !withdrawn.has(row.question_id));
}

/** Later answers of the same shape that disagree and whose author is proven. */
async function disagreements(questions: Questions, context: ServerContext, data: RatifyData): Promise<string[]> {
	const withdrawn = await withdrawnQuestions(context);
	const found: string[] = [];
	for (const row of await answered(questions, context, data.fingerprint)) {
		if (withdrawn.has(row.question_id) || normaliseShapeText(row.answer ?? "") === normaliseShapeText(data.answer)) continue;
		if ((row.answered_at ?? "") > data.latestAnsweredAt && (await writerOfAnswer(context, row.question_id)) === row.answered_by) found.push(row.question_id);
	}
	return found;
}

/**
 * `gate_precedent` over ratified shapes only: withdrawn answers count toward nothing and a binding recommendation
 * needs a ratified record. The caller narrows `rows` to what it may see.
 */
export async function gatePrecedent(context: ServerContext, ask: PrecedentQuery, rows: readonly PrecedentRow[]): Promise<PrecedentResult> {
	const withdrawn = await withdrawnQuestions(context);
	const result = findPrecedents(ask, rows.filter((row) => !withdrawn.has(row.question_id)), context.deps.now().getTime());
	let best = result.best;
	if (best !== null) {
		const record = await context.features.get<RatifyData>(RATIFY, ratifyKey(best.fingerprint, best.top_answer));
		if (record?.state !== "ratified") best = null;
	}
	const matches = result.matches.map((match) => (match === best ? match : { ...match, confidence: "advisory" as const }));
	return { matches, best, recommendation: best === null ? "ask" : "answer-from-precedent" };
}

const RatifyInput = z.strictObject({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), answer: z.string().min(1).max(2000) });
type RatifyInput = z.infer<typeof RatifyInput>;
const AttestInput = z.strictObject({ confirm: z.array(Id).max(50).default([]) });
type AttestInput = z.infer<typeof AttestInput>;
const RecommendInput = z.strictObject({ header: z.string().max(200).default(""), question: z.string().min(1).max(2000), options: z.array(z.strictObject({ label: z.string().min(1).max(200) })).max(12).optional() });
type RecommendInput = z.infer<typeof RecommendInput>;

function ratification(questions: Questions): FeatureModule {
	const fresh = async (context: ServerContext, data: RatifyData, confirm: readonly string[]): Promise<RatifyData> => {
		const rows = await supporting(questions, context, data.fingerprint, data.answer);
		const list = (await attestations(context, rows, data.attestations)).map((item) => (confirm.includes(item.questionId) ? { ...item, operatorConfirmed: true } : item));
		return {
			...data,
			questionIds: rows.map((row) => row.question_id),
			answeredBy: [...new Set(rows.map((row) => row.answered_by ?? ""))],
			latestAnsweredAt: rows.map((row) => row.answered_at ?? "").sort().at(-1) ?? "",
			attestations: list,
		};
	};
	const lock = ({ record }: { record: { data: RatifyData } }) => `precedent|${record.data.fingerprint}`;
	return feature<RatifyData>({
		id: RATIFY,
		create: creation<RatifyData, RatifyInput>({
			role: "surface",
			input: RatifyInput,
			key: (input) => ratifyKey(input.fingerprint, input.answer),
			async guard(context) {
				return (await supporting(questions, context, context.input.fingerprint, context.input.answer)).length > 0 ? null : "no answered question of this shape gave this answer";
			},
			data: (context) => fresh(context, { fingerprint: context.input.fingerprint, answer: context.input.answer, questionIds: [], answeredBy: [], ratifiedBy: null, latestAnsweredAt: "", attestations: [] }, []),
			async effect(context) {
				await attempt(context, RATIFY, context.record.key, ["attest", "contest"]);
			},
		}),
		actions: {
			attest: action<RatifyData, AttestInput>({
				from: ["candidate"],
				to: "attested",
				role: "surface",
				input: AttestInput,
				lock,
				async guard(context) {
					const { record, actor, input } = context;
					if (input.confirm.length > 0 && !actor.isOperator) return "only an operator confirms an answer";
					const data = await fresh(context, record.data, input.confirm);
					return data.attestations.length > 0 && data.attestations.every(attested) ? null : "not every answer is shown to come from the surface it names";
				},
				data: (context) => fresh(context, context.record.data, context.input.confirm),
				event: "governance.precedent.attested",
			}),
			contest: action<RatifyData, Record<string, never>>({
				from: ["candidate", "ratified"],
				to: "contested",
				role: "server",
				input: z.strictObject({}),
				lock,
				async guard(context) {
					const { record } = context;
					if (record.state === "ratified") return (await disagreements(questions, context, record.data)).length > 0 ? null : "no later attested answer disagrees";
					return (await fresh(context, record.data, [])).attestations.some(misattributed) ? null : "no answer note was emitted by another surface";
				},
				data: (context) => fresh(context, context.record.data, []),
				event: "governance.precedent.contested",
			}),
			ratify: action<RatifyData, Record<string, never>>({
				from: ["attested"],
				to: "ratified",
				role: "operator",
				input: z.strictObject({}),
				lock,
				guard({ record, actor }) {
					return record.data.answeredBy.length === 1 && record.data.answeredBy[0] === actor.surface ? "the only answerer does not ratify its own shape" : null;
				},
				data: ({ record, actor }) => ({ ...record.data, ratifiedBy: actor.surface }),
				// A disagreement that landed while ratifying leaves the shape contested.
				async effect(context) {
					await context.features.act(RATIFY, context.record.key, "contest", {});
				},
				event: "governance.precedent.ratified",
			}),
			lapse: action<RatifyData, Record<string, never>>({
				from: ["ratified"],
				to: "lapsed",
				role: "server",
				input: z.strictObject({}),
				guard(context) {
					const age = context.deps.now().getTime() - Date.parse(context.record.data.latestAnsweredAt);
					return age > PRECEDENT_MAX_AGE_DAYS * 86_400_000 ? null : "the newest ruling is within the precedent age limit";
				},
				event: "governance.precedent.lapsed",
			}),
			clear: action<RatifyData, Record<string, never>>({
				from: ["contested"],
				to: "attested",
				role: "surface",
				input: z.strictObject({}),
				lock,
				async guard(context) {
					const data = await fresh(context, context.record.data, []);
					if (data.attestations.length === 0 || !data.attestations.every(attested)) return "a cited answer is still unattested";
					return (await disagreements(questions, context, data)).length === 0 ? null : "a disagreeing answer is not withdrawn";
				},
				data: async (context) => fresh(context, context.record.data, []),
				event: "governance.precedent.attested",
			}),
		},
		queries: {
			recommend: query<RecommendInput>({
				role: "surface",
				input: RecommendInput,
				async run(context) {
					const rows: PrecedentRow[] = [];
					for (const row of await answered(questions, context)) {
						if (context.deps.config.repoScope.enforced && (await context.deps.substrate.scopedGraphRefusal("gate_precedent", context.actor.surface, row.graph_id)) !== null) continue;
						rows.push({ question_id: row.question_id, fingerprint: row.fingerprint, header: row.header, question: row.question, options: row.options, answer: row.answer ?? "", answered_by: row.answered_by ?? "", answered_at: row.answered_at ?? row.updated_at, project: row.project, graph_id: row.graph_id, severity: row.severity });
					}
					return gatePrecedent(context, context.input, rows);
				},
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === HTIL_ANSWER_ACTION,
			async handle(event, context) {
				const id = event.payload["question_id"];
				const row = typeof id === "string" ? await question(questions, context, id) : null;
				if (row?.status !== "answered" || row.answer === null) return;
				await context.features.create(RATIFY, { fingerprint: row.fingerprint, answer: normaliseShapeText(row.answer) });
				for (const record of await records<RatifyData>(context, RATIFY, ["candidate", "ratified"], `${row.fingerprint}|`)) await attempt(context, RATIFY, record.key, ["attest", "contest"]);
			},
		},
		sweep: {
			everySeconds: 300,
			async run(context) {
				for (const record of await records<RatifyData>(context, RATIFY, ["candidate", "ratified", "contested"])) {
					await attempt(context, RATIFY, record.key, record.state === "candidate" ? ["attest", "contest"] : record.state === "ratified" ? ["contest", "lapse"] : ["clear"]);
				}
			},
		},
	});
}

/** Loops that recorded applying the withdrawn answer, one per graph. */
async function reliances(context: ServerContext, data: WithdrawData): Promise<GovernancePrecedentReliance[]> {
	const byGraph = new Map(data.reliances.map((item) => [item.graphId, item]));
	for (const event of await events(context, { action: PRECEDENT_APPLIED_ACTION })) {
		const from = event.payload["from"];
		if (event.graph_id === null || event.payload["applied"] !== true || !Array.isArray(from) || !from.includes(data.questionId) || byGraph.has(event.graph_id)) continue;
		const node = event.payload["node_id"];
		byGraph.set(event.graph_id, { graphId: event.graph_id, nodeId: typeof node === "string" ? node : null, appliedEventId: event.id, disposition: "pending" });
	}
	return [...byGraph.values()];
}

/** A relying graph's claimant (or an operator, to waive) writes its disposition as a note the server stamps. */
async function disposed(context: ServerContext, record: { readonly key: string; readonly data: WithdrawData }): Promise<GovernancePrecedentReliance[]> {
	const list = await reliances(context, record.data);
	const notes = await events(context, { action: WITHDRAWAL_DISPOSITION_ACTION });
	const out: GovernancePrecedentReliance[] = [];
	for (const item of list) {
		let disposition = item.disposition;
		for (const note of notes) {
			const value = note.payload["disposition"];
			const writer = writerOf(note);
			if (disposition !== "pending" || note.payload["key"] !== record.key || note.graph_id !== item.graphId || writer === null || writer === "server") continue;
			if (value === "waived" && operatorSurfaces(context.deps.config).has(writer)) disposition = "waived";
			else if ((value === "reaffirmed" || value === "reasked") && (await holdsIn(context, item.graphId, item.nodeId, writer))) disposition = value;
		}
		out.push({ ...item, disposition });
	}
	return out;
}

const WithdrawInput = z.strictObject({ questionId: Id, reason: Reason, replacementQuestionId: Id.optional() });
type WithdrawInput = z.infer<typeof WithdrawInput>;

function withdrawal(questions: Questions): FeatureModule {
	const mayRequest = async (context: ServerContext, row: HtilQuestionRow, actor: Actor): Promise<boolean> => {
		if (actor.isOperator || actor.isServer || row.answered_by === actor.surface) return true;
		for (const asker of row.askers) if (await holdsIn(context, asker.graph_id, asker.node_id, actor.surface)) return true;
		return (await events(context, { action: HTIL_ASK_ACTION, session_id: `htil:${row.question_id}` })).some((note) => writerOf(note) === actor.surface);
	};
	const flag = async (context: ServerContext, key: string, list: readonly GovernancePrecedentReliance[]): Promise<void> => {
		const flagged = new Set((await events(context, { action: "governance.ruling_withdrawal.reliance_flagged" })).filter((note) => note.payload["key"] === key).map((note) => note.graph_id));
		for (const item of list) {
			if (flagged.has(item.graphId)) continue;
			await context.deps.substrate.emit(
				{ surface: "substrate", kind: "warning", summary: `a gate ruling this loop relied on was withdrawn: ${item.graphId}`, graph_id: item.graphId, session_id: `withdrawal:${key}`.slice(0, 200), action: "governance.ruling_withdrawal.reliance_flagged", payload: { action: "governance.ruling_withdrawal.reliance_flagged", key, applied_event: item.appliedEventId }, idempotency_key: `withdrawn:${sha256(`${key}|${item.graphId}`)}` },
				{ writer: "server" },
			);
		}
	};
	return feature<WithdrawData>({
		id: WITHDRAW,
		create: creation<WithdrawData, WithdrawInput & { answerDigest: string }>({
			role: "surface",
			input: WithdrawInput.extend({ answerDigest: z.string().regex(/^[0-9a-f]{64}$/) }),
			key: (input) => `${input.questionId}|${input.answerDigest}`,
			async guard(context) {
				const row = await question(questions, context, context.input.questionId);
				if (row === null) return "no such question";
				if (row.answer !== null && answerDigestOf(row.answer) !== context.input.answerDigest) return "the digest does not name the stored answer";
				return (await mayRequest(context, row, context.actor)) ? null : "only an asker or the answerer requests a withdrawal";
			},
			async data(context) {
				const { input, actor } = context;
				const row = await question(questions, context, input.questionId);
				return { questionId: input.questionId, fingerprint: row?.fingerprint ?? "", withdrawnBy: actor.surface, reason: input.reason, replacementQuestionId: input.replacementQuestionId ?? null, answerDigest: input.answerDigest, reliances: [] };
			},
			event: "governance.ruling_withdrawal.requested",
		}),
		actions: {
			approve: action<WithdrawData, Record<string, never>>({
				from: ["requested"],
				to: "withdrawn",
				role: "operator",
				input: z.strictObject({}),
				async guard(context) {
					return (await question(questions, context, context.record.data.questionId))?.status === "answered" ? null : "the question is not answered";
				},
				async effect(context) {
					// Never `close` here: an application recorded just after the withdrawal must still be seen.
					await context.features.act(WITHDRAW, context.record.key, "notify", {});
				},
				event: "governance.ruling_withdrawal.applied",
			}),
			reject: action<WithdrawData, Record<string, never>>({
				from: ["requested"],
				to: "rejected",
				role: "operator",
				input: z.strictObject({}),
				async guard(context) {
					if (!context.actor.isServer) return null;
					return (await question(questions, context, context.record.data.questionId))?.status === "answered" ? "an operator decides on an answered question" : null;
				},
			}),
			notify: action<WithdrawData, Record<string, never>>({
				from: ["withdrawn"],
				to: "notifying",
				role: "server",
				input: z.strictObject({}),
				async guard(context) {
					return (await reliances(context, context.record.data)).length > 0 ? null : "no applied event cites the question";
				},
				data: async (context) => ({ ...context.record.data, reliances: await reliances(context, context.record.data) }),
				effect: (context) => flag(context, context.record.key, context.moved.data.reliances),
			}),
			close: action<WithdrawData, Record<string, never>>({
				from: ["withdrawn", "notifying"],
				to: "closed",
				role: "server",
				input: z.strictObject({}),
				async guard(context) {
					const { record } = context;
					if (record.state === "withdrawn") {
						if (!past(context, new Date(Date.parse(record.updatedAt) + SWEEP_SECONDS * 1000).toISOString())) return "no later sweep has looked for applications yet";
						return (await reliances(context, record.data)).length === 0 ? null : "applied events cite the question";
					}
					const list = await disposed(context, record);
					await flag(context, record.key, list);
					for (const item of list) if (item.disposition === "pending" && !(await graphEnded(context, item.graphId))) return `still relying: ${item.graphId}`;
					return null;
				},
				data: async (context) => ({ ...context.record.data, reliances: await disposed(context, context.record) }),
				event: "governance.ruling_withdrawal.closed",
			}),
		},
		sweep: {
			everySeconds: SWEEP_SECONDS,
			async run(context) {
				for (const record of await records<WithdrawData>(context, WITHDRAW, ["requested", "withdrawn", "notifying"])) {
					await attempt(context, WITHDRAW, record.key, record.state === "requested" ? ["reject"] : record.state === "withdrawn" ? ["notify", "close"] : ["close"]);
				}
			},
		},
	});
}

export function gateModules(questions: Questions): readonly FeatureModule[] {
	return [ratification(questions), withdrawal(questions)];
}
