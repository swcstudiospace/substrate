/** CF-SWARM-11: a swarm question relayed onto the Substrate HTIL bus, answered once by a human. */
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import { HTIL_ANSWER_ACTION, htilEventInput } from "../../../loop-htil-bus.ts";
import type { HtilBus, HtilQuestionRow } from "../../../loop-htil-bus.ts";
import { SURFACES } from "../../../types.ts";
import type { Surface } from "../../../types.ts";
import type { SwarmHitlAnswer, SwarmHitlRelay } from "../../catalogue/swarm.ts";
import { action, creation, feature, query } from "../../engine/types.ts";
import type { FeatureDeps, FeatureRecord, Writer } from "../../engine/types.ts";
import { everyRecord, sha256Hex } from "./shared.ts";

const ID = "CF-SWARM-11";

export interface HitlData {
	readonly relay: SwarmHitlRelay;
	readonly graphId: string;
	readonly nodeId: string | null;
	readonly project: string;
	readonly header: string;
	readonly question: string;
	readonly why: string | null;
	readonly options: readonly { readonly label: string; readonly description?: string | undefined }[];
	readonly answer: SwarmHitlAnswer | null;
}

const id = z.string().min(1).max(128);
const INPUT = z.object({
	fingerprint: id,
	swarmTaskId: id,
	graphId: id,
	nodeId: id.optional(),
	project: id,
	header: z.string().min(1).max(200),
	question: z.string().min(1).max(4000),
	why: z.string().min(1).max(2000).optional(),
	options: z.array(z.object({ label: z.string().min(1).max(200), description: z.string().min(1).max(500).optional() })).max(8).optional(),
	expiresAt: z.iso.datetime(),
});
const ANSWER = z.object({ answer: z.string().min(1).max(4000), answeredBy: z.enum(SURFACES).optional() });
const NONE = z.object({}).strict();

/** `writer` is who the bus's ledger events are stamped as: the asking surface, or the server for its own words. */
function busOf(deps: FeatureDeps, surface: Surface, writer: Writer): HtilBus | null {
	const { substrate } = deps;
	return (
		substrate.index?.htilBus({
			emit: async (record) => {
				await substrate.emit(htilEventInput(surface, record), { writer });
			},
			now: () => deps.now(),
		}) ?? null
	);
}

/** The bus answer, when it can be proved a human gave it: routing makes `answered_by` the authenticated surface. */
function humanAnswer(deps: FeatureDeps, item: HtilQuestionRow | null): SwarmHitlAnswer | null {
	if (item === null || item.status !== "answered" || item.answer === null || item.answered_by === null || item.answered_at === null) return null;
	if (!deps.config.htil.routing || !(operatorSurfaces(deps.config) as Set<string>).has(item.answered_by)) return null;
	return { questionId: item.question_id, answer: item.answer, answeredBy: item.answered_by, answeredAt: item.answered_at };
}

/** Records an answer that lost the race, on the ledger. True when the ledger stored it. */
async function recordLate(deps: FeatureDeps, record: FeatureRecord<HitlData>, answer: string, answeredBy: string): Promise<boolean> {
	const stored = await deps.substrate.emit({
		surface: "substrate",
		kind: "note",
		summary: `late answer to swarm question ${record.data.relay.fingerprint}`,
		graph_id: record.data.graphId,
		session_id: `swarm-hitl:${record.data.relay.fingerprint}`,
		idempotency_key: `swarm-hitl-late:${sha256Hex(JSON.stringify([record.key, answer, answeredBy]))}`,
		payload: { action: "swarm.hitl.late-answer", fingerprint: record.data.relay.fingerprint, answer, answered_by: answeredBy, first_answered_by: record.data.answer?.answeredBy },
	}, { writer: "server" });
	return stored.stored;
}

/** Tells the other channel the question is settled, so nobody is asked twice. */
async function closeOnBus(deps: FeatureDeps, record: FeatureRecord<HitlData>): Promise<void> {
	const answer = record.data.answer;
	if (answer === null) return;
	const bus = busOf(deps, "substrate", "server");
	const item = await bus?.get(answer.questionId);
	if (bus !== null && item?.status === "open") await bus.answer({ question_id: item.question_id, answer: answer.answer, answered_by: answer.answeredBy });
}

function answering(from: "local" | "relayed") {
	return action<HitlData, z.infer<typeof ANSWER>>({
		from: [from],
		to: "answered",
		role: "operator",
		input: ANSWER,
		data: ({ record, input, actor, deps }) => ({
			...record.data,
			answer: {
				questionId: record.data.relay.questionId,
				answer: input.answer,
				answeredBy: actor.isServer && input.answeredBy !== undefined ? input.answeredBy : actor.surface,
				answeredAt: deps.now().toISOString(),
			},
		}),
		effect: ({ deps, moved }) => closeOnBus(deps, moved),
		event: "swarm.hitl.answered",
	});
}

const relayed = new WeakMap<FeatureRecord, string>();

export const hitlRelay = feature<HitlData>({
	id: ID,
	create: creation<HitlData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => input.fingerprint,
		guard: ({ input, deps }) => (Date.parse(input.expiresAt) <= deps.now().getTime() ? "the deadline has already passed" : null),
		data: ({ input }) => ({
			relay: { questionId: `swarm-${sha256Hex(input.fingerprint).slice(0, 24)}`, swarmTaskId: input.swarmTaskId, fingerprint: input.fingerprint, expiresAt: input.expiresAt },
			graphId: input.graphId,
			nodeId: input.nodeId ?? null,
			project: input.project,
			header: input.header,
			question: input.question,
			why: input.why ?? null,
			options: input.options ?? [],
			answer: null,
		}),
		effect: async ({ features, record }) => {
			await features.act(ID, record.key, "relay");
		},
	}),
	actions: {
		relay: action<HitlData, z.infer<typeof NONE>>({
			from: ["local"],
			to: "relayed",
			role: "owner",
			input: NONE,
			/* Asking is idempotent on the question id, and the move means "Substrate accepted it", so the ask happens here. */
			guard: async ({ record, deps }) => {
				const bus = busOf(deps, record.owner, record.owner);
				if (bus === null) return "Substrate is unreachable: the question stays in the local queue";
				const { data } = record;
				try {
					const { item } = await bus.ask({
						question_id: data.relay.questionId,
						project: data.project,
						graph_id: data.graphId,
						...(data.nodeId === null ? {} : { node_id: data.nodeId }),
						header: data.header,
						question: data.question,
						...(data.why === null ? {} : { why: data.why }),
						options: [...data.options],
					});
					relayed.set(record, item.question_id);
					return null;
				} catch (cause) {
					return `Substrate did not accept the question: ${cause instanceof Error ? cause.message.slice(0, 300) : "unknown"}`;
				}
			},
			data: ({ record, deps }) => ({
				...record.data,
				relay: { ...record.data.relay, questionId: relayed.get(record) ?? record.data.relay.questionId, relayedAt: deps.now().toISOString() },
			}),
			event: "swarm.hitl.relayed",
		}),
		"answer-at-terminal": answering("local"),
		answer: answering("relayed"),
		resolve: action<HitlData, z.infer<typeof NONE>>({
			from: ["relayed"],
			to: "answered",
			role: "server",
			input: NONE,
			guard: async ({ record, deps }) => {
				const bus = busOf(deps, "substrate", "server");
				if (bus === null) return "Substrate is unreachable";
				return humanAnswer(deps, await bus.get(record.data.relay.questionId)) === null ? "no answer from a human principal has returned" : null;
			},
			data: async ({ record, deps }) => ({ ...record.data, answer: humanAnswer(deps, (await busOf(deps, "substrate", "server")?.get(record.data.relay.questionId)) ?? null) }),
			event: "swarm.hitl.answered",
		}),
		expire: action<HitlData, z.infer<typeof NONE>>({
			from: ["relayed"],
			to: "expired",
			role: "server",
			input: NONE,
			guard: ({ record, deps }) => (Date.parse(record.data.relay.expiresAt) > deps.now().getTime() ? "the deadline has not passed" : null),
		}),
	},
	queries: {
		/* A second answer cannot move an answered record, so this records it as late instead of dropping it. */
		submit: query<{ key: string; answer: string }>({
			role: "operator",
			input: z.object({ key: id, answer: z.string().min(1).max(4000) }),
			run: async ({ input, actor, features, deps }) => {
				const record = await features.get<HitlData>(ID, input.key);
				if (record === null) return { accepted: false, late: false, problem: "no such question" };
				if (record.state === "local" || record.state === "relayed") {
					const moved = await features.act<HitlData>(ID, input.key, record.state === "local" ? "answer-at-terminal" : "answer", { answer: input.answer, answeredBy: actor.surface });
					if (moved.ok) return { accepted: true, late: false, answer: moved.record.data.answer };
				}
				const settled = await features.get<HitlData>(ID, input.key);
				if (settled === null || settled.state === "local" || settled.state === "relayed") return { accepted: false, late: false, problem: "the answer was not applied" };
				return { accepted: false, late: true, recorded: await recordLate(deps, settled, input.answer, actor.surface), first: settled.data.answer };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === HTIL_ANSWER_ACTION,
		handle: async (event, context) => {
			const { features, deps } = context;
			const questionId = event.payload["question_id"];
			const { answer, answered_by: answeredBy } = event.payload;
			/* Every question still waiting, and the recently answered ones a late answer can be about. */
			const waiting = await everyRecord<HitlData>(context, ID, { state: "relayed" });
			for (const record of [...waiting, ...(await features.list<HitlData>(ID, { state: "answered", limit: 500 }))]) {
				if (record.data.relay.questionId !== questionId) continue;
				if (record.state === "relayed") await features.act(ID, record.key, "resolve");
				else if (typeof answer === "string" && typeof answeredBy === "string" && (record.data.answer?.answer !== answer || record.data.answer.answeredBy !== answeredBy)) {
					await recordLate(deps, record, answer, answeredBy);
				}
			}
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const { features } = context;
			for (const record of await everyRecord<HitlData>(context, ID, { state: "local" })) await features.act(ID, record.key, "relay");
			for (const record of await everyRecord<HitlData>(context, ID, { state: "relayed" })) {
				if (!(await features.act(ID, record.key, "resolve")).ok) await features.act(ID, record.key, "expire");
			}
		},
	},
});
