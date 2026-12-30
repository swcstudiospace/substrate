/** CF-ULTRATHINK-07 competing plan contests and CF-ULTRATHINK-11 node outcome calibration. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, walkLedger, walkRecords, type ActionContext, type ServerContext } from "../../engine/types.ts";
import {
	AMENDMENT, allRecords, facts, isTerminal, loadGraph, nodeIdSchema, ownerRefusal, payloadString, planHead, planIdSchema, planOwnerRefusal, recordKey,
	reporter, repoRefusal, repoSchema, tokenSchema,
} from "./shared.ts";

const CONTEST = "CF-ULTRATHINK-07";
const CALIBRATION = "CF-ULTRATHINK-11";
/** Labels a rubric revision needs. */
export const LABELS_PER_RUBRIC = 5;

export interface Candidate {
	readonly engine: string;
	readonly proposer: Surface;
	readonly planDigest: string;
	readonly score?: number;
}

export interface ContestData {
	readonly planSessionId: string;
	readonly ordinal: number;
	readonly rubric: string;
	readonly deadline: string;
	readonly candidates: readonly Candidate[];
	readonly judge?: Surface;
	readonly winner?: string;
	readonly tied?: readonly string[];
	/** The first valid candidate, used when the contest was cancelled. */
	readonly fallback?: string;
}

const contest = z.object({
	planSessionId: planIdSchema,
	ordinal: z.number().int().min(1),
	rubric: z.string().min(1).max(4000),
	deadlineSeconds: z.number().int().min(10).max(86_400).default(600),
	repo: repoSchema,
});
const scores = z.object({ scores: z.array(z.object({ engine: tokenSchema, score: z.number().min(0).max(100) })).min(2).max(32) });
const pick = z.object({ engine: tokenSchema });

/** The candidates reported by the deadline, one per engine: an engine's first submission stands. */
async function candidatesOf(context: ServerContext, key: string, data: ContestData): Promise<Candidate[]> {
	const events = await facts(context.deps, data.planSessionId, "ultrathink.contest.candidate");
	const byEngine = new Map<string, Candidate>();
	for (let index = events.length - 1; index >= 0; index -= 1) {
		const event = events[index];
		if (event === undefined || event.payload["contest"] !== key || Date.parse(event.ts) > Date.parse(data.deadline)) continue;
		const engine = payloadString(event, "engine");
		const planDigest = payloadString(event, "planDigest");
		// The proposer is whoever appended the candidate, so it cannot be passed off as another's to judge it.
		const proposer = reporter(event);
		if (proposer !== null && engine !== null && planDigest !== null && !byEngine.has(engine)) byEngine.set(engine, { engine, proposer, planDigest });
	}
	return [...byEngine.values()];
}

const reached = (data: ContestData, now: Date): boolean => Date.parse(data.deadline) <= now.getTime();

/** The judge's scores for every candidate, with those sharing the top score. */
function judged(context: ActionContext<ContestData, z.infer<typeof scores>>): { refusal: string } | { candidates: Candidate[]; top: string[] } {
	const { record, input, actor } = context;
	if (record.data.candidates.some((candidate) => candidate.proposer === actor.surface)) return { refusal: "a proposer cannot judge" };
	if (record.data.judge !== actor.surface) return { refusal: "only the contest's judge may score it" };
	const given = new Map(input.scores.map((entry) => [entry.engine, entry.score]));
	const candidates: Candidate[] = [];
	for (const candidate of record.data.candidates) {
		const score = given.get(candidate.engine);
		if (score === undefined) return { refusal: `candidate ${candidate.engine} has no score` };
		candidates.push({ ...candidate, score });
	}
	if (given.size !== candidates.length) return { refusal: "scores name an engine that is not a candidate" };
	const best = Math.max(...candidates.map((candidate) => candidate.score ?? 0));
	return { candidates, top: candidates.filter((candidate) => candidate.score === best).map((candidate) => candidate.engine) };
}

export const contestModule = feature<ContestData>({
	id: CONTEST,
	read: "surface",
	create: creation<ContestData, z.infer<typeof contest>>({
		role: "surface",
		input: contest,
		key: (input) => recordKey(input.planSessionId, input.ordinal),
		repo: (input) => input.repo,
		guard: async (context) => (await ownerRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input, deps }) => ({
			planSessionId: input.planSessionId,
			ordinal: input.ordinal,
			rubric: input.rubric,
			deadline: new Date(deps.now().getTime() + input.deadlineSeconds * 1000).toISOString(),
			candidates: [],
		}),
		event: "ultrathink.contest.opened",
	}),
	actions: {
		judge: action<ContestData, unknown>({
			from: ["collecting"],
			to: "judging",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { record, deps, actor } = context;
				if (!reached(record.data, deps.now())) return "candidates are still being collected";
				const candidates = await candidatesOf(context, record.key, record.data);
				if (candidates.length < 2) return "fewer than two candidates arrived by the deadline";
				return candidates.some((candidate) => candidate.proposer === actor.surface) ? "a proposer cannot judge" : null;
			},
			data: async (context) => ({ ...context.record.data, judge: context.actor.surface, candidates: await candidatesOf(context, context.record.key, context.record.data) }),
		}),
		cancel: action<ContestData, unknown>({
			from: ["collecting"],
			to: "cancelled",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				if (!reached(context.record.data, context.deps.now())) return "the deadline has not passed";
				return (await candidatesOf(context, context.record.key, context.record.data)).length < 2 ? null : "at least two candidates arrived";
			},
			data: async (context) => {
				const candidates = await candidatesOf(context, context.record.key, context.record.data);
				const first = candidates[0];
				return { ...context.record.data, candidates, ...(first === undefined ? {} : { fallback: first.engine }) };
			},
		}),
		select: action<ContestData, z.infer<typeof scores>>({
			from: ["judging"],
			to: "selected",
			role: "surface",
			input: scores,
			guard: (context) => {
				const result = judged(context);
				if ("refusal" in result) return result.refusal;
				return result.top.length === 1 ? null : "the top scores are equal: record a tie";
			},
			data: (context) => {
				const result = judged(context);
				const winner = "top" in result ? result.top[0] : undefined;
				return "candidates" in result && winner !== undefined ? { ...context.record.data, candidates: result.candidates, winner } : context.record.data;
			},
			event: "ultrathink.contest.selected",
		}),
		tie: action<ContestData, z.infer<typeof scores>>({
			from: ["judging"],
			to: "tied",
			role: "surface",
			input: scores,
			guard: (context) => {
				const result = judged(context);
				if ("refusal" in result) return result.refusal;
				return result.top.length > 1 ? null : "one candidate has the highest score";
			},
			data: (context) => {
				const result = judged(context);
				return "candidates" in result ? { ...context.record.data, candidates: result.candidates, tied: result.top } : context.record.data;
			},
		}),
		pick: action<ContestData, z.infer<typeof pick>>({
			from: ["tied"],
			to: "selected",
			role: "surface",
			input: pick,
			guard: async (context) => {
				if (!context.record.data.tied?.includes(context.input.engine)) return "pick one of the tied candidates";
				return planOwnerRefusal(context, context.record.data.planSessionId);
			},
			data: ({ record, input }) => ({ ...record.data, winner: input.engine }),
			event: "ultrathink.contest.selected",
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for await (const record of walkRecords(context, CONTEST, { state: "collecting" })) await context.features.act(CONTEST, record.key, "cancel");
		},
	},
});

export interface CalibrationData {
	readonly planSessionId: string;
	readonly nodeId: string;
	readonly planRevision: number;
	readonly predictedSteps: number;
	readonly predictedRisk: number;
	readonly actualSteps?: number;
	readonly failed?: boolean;
	readonly executors?: readonly Surface[];
	readonly verdict?: "accurate" | "under" | "over";
	readonly scorer?: Surface;
	readonly rubricVersion?: number;
	readonly excludedWhy?: string;
}

const prediction = z.object({
	planSessionId: planIdSchema,
	nodeId: nodeIdSchema,
	planRevision: z.number().int().min(1),
	predictedSteps: z.number().int().min(0).max(10_000),
	predictedRisk: z.number().min(0).max(1),
	repo: repoSchema,
});
const label = z.object({ verdict: z.enum(["accurate", "under", "over"]) });
const rubric = z.object({ rubricVersion: z.number().int().min(1) });

async function graphNode(context: ServerContext, data: CalibrationData) {
	const graph = await loadGraph(context.deps, data.planSessionId);
	const node = graph?.nodes.find((candidate) => candidate.node_id === data.nodeId);
	return graph === null || node === undefined ? null : { graph, node };
}

/** Whether an applied amendment newer than the prediction invalidated the node. */
async function amendedSince(context: ServerContext, data: CalibrationData): Promise<boolean> {
	const applied = await allRecords<{ revision?: number; invalidatedNodes: readonly string[] }>(context, AMENDMENT, {
		state: "applied",
		keyPrefix: `${data.planSessionId}|`,
	});
	return applied.some((record) => (record.data.revision ?? 0) > data.planRevision && record.data.invalidatedNodes.includes(data.nodeId));
}

export const calibrationModule = feature<CalibrationData>({
	id: CALIBRATION,
	read: "surface",
	create: creation<CalibrationData, z.infer<typeof prediction>>({
		role: "surface",
		input: prediction,
		key: (input) => recordKey(input.planSessionId, input.nodeId, input.planRevision),
		repo: (input) => input.repo,
		guard: async (context) => {
			const { input } = context;
			const head = await planHead(context, input.planSessionId);
			if (input.planRevision > head) return `planRevision ${input.planRevision} is newer than the plan head ${head}`;
			return repoRefusal(context.deps, input.planSessionId, input.repo);
		},
		data: ({ input }) => ({
			planSessionId: input.planSessionId,
			nodeId: input.nodeId,
			planRevision: input.planRevision,
			predictedSteps: input.predictedSteps,
			predictedRisk: input.predictedRisk,
		}),
	}),
	actions: {
		observe: action<CalibrationData, unknown>({
			from: ["predicted"],
			to: "observed",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const found = await graphNode(context, context.record.data);
				return found !== null && isTerminal(found.node) ? null : "the node has not reached a terminal state";
			},
			data: async (context) => {
				const { data } = context.record;
				const found = await graphNode(context, data);
				const executors = new Set<Surface>();
				// A client's event counts for the surface that appended it, the server's own for the surface it names.
				for await (const event of walkLedger(context.deps, { graph_id: data.planSessionId, node_id: data.nodeId })) executors.add(reporter(event) ?? event.surface);
				if (found?.node.claimed_by) executors.add(found.node.claimed_by);
				return {
					...data,
					actualSteps: found?.graph.steps.filter((step) => step.node_id === data.nodeId).length ?? 0,
					failed: found?.node.state !== "completed",
					executors: [...executors],
				};
			},
			event: "ultrathink.calibration.observed",
		}),
		label: action<CalibrationData, z.infer<typeof label>>({
			from: ["observed"],
			to: "labelled",
			role: "surface",
			input: label,
			guard: ({ record, actor }) => (record.data.executors?.includes(actor.surface) ? "an executor cannot score its own node" : null),
			data: ({ record, input, actor }) => ({ ...record.data, verdict: input.verdict, scorer: actor.surface }),
		}),
		apply: action<CalibrationData, z.infer<typeof rubric>>({
			from: ["labelled"],
			to: "applied",
			role: "operator",
			input: rubric,
			guard: async (context) => {
				const labelled = await allRecords(context, CALIBRATION, { state: ["labelled", "applied"] });
				return labelled.length >= LABELS_PER_RUBRIC ? null : `a rubric revision needs ${LABELS_PER_RUBRIC} labels; ${labelled.length} exist`;
			},
			data: ({ record, input }) => ({ ...record.data, rubricVersion: input.rubricVersion }),
			event: "ultrathink.calibration.applied",
		}),
		exclude: action<CalibrationData, unknown>({
			from: ["observed"],
			to: "excluded",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await amendedSince(context, context.record.data)) ? null : "the node was not amended mid-flight"),
			data: ({ record }) => ({ ...record.data, excludedWhy: "the node was amended mid-flight" }),
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && event.node_id !== null,
		handle: async (event, context) => {
			const predicted = await allRecords(context, CALIBRATION, { state: "predicted", keyPrefix: `${event.graph_id}|${event.node_id}|` });
			for (const record of predicted) await context.features.act(CALIBRATION, record.key, "observe");
		},
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			for await (const record of walkRecords(context, CALIBRATION, { state: "predicted" })) await context.features.act(CALIBRATION, record.key, "observe");
			for await (const record of walkRecords(context, CALIBRATION, { state: "observed" })) await context.features.act(CALIBRATION, record.key, "exclude");
		},
	},
});
