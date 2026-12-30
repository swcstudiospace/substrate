/** CF-PLANNING-16: each gated node gets one HTIL question, and only an operator's answer decides it. */
import { z } from "zod";
import { operatorSurfaces } from "../../../config.ts";
import { GPC_STATE_MAP, orderTransitions, transitionFromPayload, type GpcTransition } from "../../../gpc/machine.ts";
import { HTIL_ANSWER_ACTION, htilEventInput, type HtilBus, type HtilQuestionRow } from "../../../loop-htil-bus.ts";
import type { PlanningGateDecision, PlanningGateQuestion } from "../../catalogue/planning.ts";
import { action, creation, feature, walkLedger, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, Empty, Id, sha256 } from "./shared.ts";

const ID = "CF-PLANNING-16";
const APPROVE = "approve";
const REJECT = "reject";

export interface GateData extends PlanningGateQuestion {
	readonly project: string;
	readonly decision?: PlanningGateDecision;
}

/** The sequence of the gate the node stands in, or null when it is not gated. */
export async function openGate(context: ServerContext, graphId: string, nodeId: string): Promise<number | null> {
	const transitions: GpcTransition[] = [];
	for await (const event of walkLedger(context.deps, { graph_id: graphId, action: "loop.transition" }, 100_000)) {
		const transition = transitionFromPayload(event.payload);
		if (transition !== null && transition.node_id === nodeId) transitions.push(transition);
	}
	let gate: number | null = null;
	for (const transition of orderTransitions(transitions)) {
		if (GPC_STATE_MAP[transition.to_state] !== "gated") gate = null;
		else gate ??= transition.seq;
	}
	return gate;
}

function busOf(deps: FeatureDeps): HtilBus | null {
	return (
		deps.substrate.index?.htilBus({
			emit: async (record) => {
				await deps.substrate.emit(htilEventInput("substrate", record), { writer: "server" });
			},
			now: () => deps.now(),
		}) ?? null
	);
}

/** The bus answer, only when routing proves an operator gave it and it is one of the offered words. */
function operatorAnswer(deps: FeatureDeps, item: HtilQuestionRow | null): PlanningGateDecision | null {
	if (item === null || item.status !== "answered" || item.answer === null || item.answered_by === null || item.answered_at === null) return null;
	if (!deps.config.htil.routing || !(operatorSurfaces(deps.config) as Set<string>).has(item.answered_by)) return null;
	const word = item.answer.trim().toLowerCase();
	return word === APPROVE || word === REJECT ? { questionId: item.question_id, verdict: word, answeredBy: item.answered_by, answeredAt: item.answered_at } : null;
}

const left = async (context: ServerContext & { record: FeatureRecord<GateData> }): Promise<boolean> => {
	const { graphId, nodeId, gateSeq } = context.record.data;
	return (await openGate(context, graphId, nodeId)) !== gateSeq;
};

const decided = async (context: ServerContext & { record: FeatureRecord<GateData> }, verdict: "approve" | "reject"): Promise<PlanningGateDecision | string> => {
	const bus = busOf(context.deps);
	if (bus === null) return "the HTIL bus is unavailable";
	const answer = operatorAnswer(context.deps, await bus.get(context.record.data.questionId));
	if (answer === null || answer.verdict !== verdict) return "no operator answer says so";
	return (await left(context)) ? "the node has left this gate" : answer;
};

const answering = (verdict: "approve" | "reject", to: string) =>
	action<GateData, object>({
		from: ["asked"],
		to,
		role: "server",
		input: Empty,
		async guard(context) {
			const answer = await decided(context, verdict);
			return typeof answer === "string" ? answer : null;
		},
		async data(context) {
			const answer = await decided(context, verdict);
			return typeof answer === "string" ? context.record.data : { ...context.record.data, decision: answer };
		},
		event: "planning.gate.answered",
	});

/** Takes a gate record as far as it can go; a bus that is down leaves it for the next sweep. */
async function advance(context: ServerContext, record: FeatureRecord<GateData>): Promise<void> {
	for (const move of record.state === "pending" ? ["drop", "ask"] : ["approve", "reject", "obsolete"]) {
		if ((await context.features.act(ID, record.key, move)).ok) return;
	}
}

/** Raises the question of a gated node, and retires the questions of gates it has left. */
export async function observeGate(context: ServerContext, graphId: string, nodeId: string): Promise<void> {
	await context.lock(`planning-gate:${graphId}|${nodeId}`, async () => {
		const gateSeq = await openGate(context, graphId, nodeId);
		for (const record of await allRecords<GateData>(context, ID, { keyPrefix: `${graphId}|${nodeId}|`, state: ["pending", "asked"] })) await advance(context, record);
		if (gateSeq === null) return;
		const graph = await context.deps.substrate.index?.getGraph(graphId);
		const made = await context.features.create<GateData>(ID, { graphId, nodeId, gateSeq, project: graph?.repo ?? graphId });
		if (!made.ok) throw new Error(made.error);
		if (made.record.state === "pending") await advance(context, made.record);
	});
}

const Input = z.strictObject({ graphId: Id, nodeId: Id, gateSeq: z.number().int().min(0), project: z.string().min(1).max(200) });
type Input = z.infer<typeof Input>;

export const gateQuestions: FeatureModule = feature<GateData>({
	id: ID,
	read: "surface",
	create: creation<GateData, Input>({
		role: "server",
		input: Input,
		key: (input) => `${input.graphId}|${input.nodeId}|${input.gateSeq}`,
		data: ({ input }) => ({ ...input, questionId: `gate-${sha256(`${input.graphId}|${input.nodeId}|${input.gateSeq}`).slice(0, 24)}` }),
	}),
	actions: {
		ask: action<GateData, object>({
			from: ["pending"],
			to: "asked",
			role: "server",
			input: Empty,
			// Asking is idempotent on the question id; the move means the bus holds the question.
			async guard(context) {
				if (await left(context)) return "the node has left the gate";
				const bus = busOf(context.deps);
				if (bus === null) return "the HTIL bus is unavailable";
				const { graphId, nodeId, gateSeq, project, questionId } = context.record.data;
				const existing = await bus.get(questionId);
				if (existing === null) {
					await bus.ask({
						question_id: questionId,
						project,
						graph_id: graphId,
						node_id: nodeId,
						header: `Gate ${nodeId}`.slice(0, 200),
						question: `Node ${nodeId} of ${graphId} is gated (gate ${gateSeq}). Approve or reject it?`,
						options: [{ label: APPROVE }, { label: REJECT }],
						route_to: [...operatorSurfaces(context.deps.config)],
					});
				}
				return null;
			},
			event: "planning.gate.asked",
		}),
		drop: action<GateData, object>({ from: ["pending"], to: "obsolete", role: "server", input: Empty, guard: async (context) => ((await left(context)) ? null : "the node is still gated"), event: "planning.gate.obsoleted" }),
		approve: answering("approve", "approved"),
		reject: answering("reject", "rejected"),
		obsolete: action<GateData, object>({ from: ["asked"], to: "obsolete", role: "server", input: Empty, guard: async (context) => ((await left(context)) ? null : "the node is still in this gate"), event: "planning.gate.obsoleted" }),
	},
	observe: {
		wants: (event) => {
			const name = event.action ?? event.payload["action"];
			return name === "loop.transition" || name === HTIL_ANSWER_ACTION;
		},
		async handle(event, context) {
			const nodeId = event.node_id ?? (typeof event.payload["node_id"] === "string" ? event.payload["node_id"] : null);
			if (event.graph_id !== null && nodeId !== null) await observeGate(context, event.graph_id, nodeId);
		},
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await allRecords<GateData>(context, ID, { state: ["pending", "asked"] })) await advance(context, record);
		},
	},
});
