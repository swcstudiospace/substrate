/** CF-SWARM-10: earlier graphs, their outcomes and lessons, served to a planner. */
import { z } from "zod";
import { isGranted, scopeRepoId } from "../../../repo-scope.ts";
import type { Surface } from "../../../types.ts";
import type { SwarmPriorGraphHit, SwarmPriorGraphQuery } from "../../catalogue/swarm.ts";
import { action, creation, feature } from "../../engine/types.ts";
import type { FeatureApi, FeatureDeps, FeatureRecord } from "../../engine/types.ts";
import { everyRecord, reason, sha256Hex } from "./shared.ts";

const ID = "CF-SWARM-10";
const TIMEOUT_MS = 3_000;
const LOOKBACK_MS = 90 * 86_400_000;
const CANDIDATES = 50;
const TERMINAL = new Set(["completed", "canceled", "merged", "closed", "done"]);

export interface PriorGraphData {
	readonly query: SwarmPriorGraphQuery;
	readonly repoHead: string;
	readonly planner: Surface;
	readonly hits: readonly SwarmPriorGraphHit[];
	readonly degraded: boolean;
	readonly reason: string | null;
	readonly round: number;
	readonly askedAt: string | null;
}

const INPUT = z.object({
	operation: z.enum(["list", "history", "similarity"]),
	repo: z.string().max(200).regex(/^[^/\s]+\/[^/\s]+$/),
	goal: z.string().min(1).max(2000),
	limit: z.number().int().min(1).max(20),
	repoHead: z.string().regex(/^[0-9a-f]{7,64}$/),
});
const HITS = z
	.array(z.object({ graphId: z.string().min(1).max(200), similarity: z.number().min(0).max(1), outcome: z.string().max(64), lessonRefs: z.array(z.string().max(200)).max(20) }))
	.max(20);
const SERVE = z.object({ hits: HITS });
const DEGRADE = z.object({ reason: z.string().max(300) });
const NONE = z.object({}).strict();

const words = (text: string): Set<string> => new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []);

async function search(deps: FeatureDeps, data: PriorGraphData): Promise<SwarmPriorGraphHit[]> {
	const { index } = deps.substrate;
	if (index === null) throw new Error("the graph index is not configured");
	const scope = deps.config.repoScope;
	const wanted = scopeRepoId(data.query.repo).toLowerCase();
	const goal = words(data.query.goal);
	const recent = await index.recentGraphs(deps.now().getTime() - LOOKBACK_MS, 200);
	const readable = recent.filter(({ repo }) => {
		if (repo === null) return false;
		if (data.query.operation !== "similarity" && scopeRepoId(repo).toLowerCase() !== wanted) return false;
		return scope === undefined || !scope.enforced || isGranted(scope, data.planner, scopeRepoId(repo));
	});
	const hits: SwarmPriorGraphHit[] = [];
	for (const { graph_id: graphId } of readable.slice(0, CANDIDATES)) {
		const graph = await index.getGraph(graphId);
		const outcome = graph?.status ?? "unknown";
		if (data.query.operation === "history" && !TERMINAL.has(outcome)) continue;
		const events = await deps.ledger({ graph_id: graphId, limit: 100 });
		const seen = words(events.map((event) => event.summary).join(" "));
		let shared = 0;
		for (const word of goal) if (seen.has(word)) shared += 1;
		const similarity = goal.size === 0 ? 0 : shared / goal.size;
		if (data.query.operation === "similarity" && similarity === 0) continue;
		const lessons = await deps.substrate.graphTeachables(graphId);
		hits.push({ graphId, similarity, outcome, lessonRefs: lessons.filter((lesson) => !lesson.tampered).slice(0, 20).map((lesson) => `event:${lesson.event_id}`) });
	}
	if (data.query.operation === "similarity") hits.sort((a, b) => b.similarity - a.similarity);
	return hits.slice(0, data.query.limit);
}

async function retrieve(features: FeatureApi, deps: FeatureDeps, record: FeatureRecord<PriorGraphData>): Promise<void> {
	let timer: Timer | undefined;
	let failure: string;
	try {
		const timeout = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("the prior-graph read timed out")), TIMEOUT_MS);
		});
		const hits = await Promise.race([search(deps, record.data), timeout]);
		const served = await features.act(ID, record.key, "serve", { hits });
		if (served.ok) return;
		failure = served.error.slice(0, 300);
	} catch (cause) {
		failure = reason(cause);
	} finally {
		clearTimeout(timer);
	}
	await features.act(ID, record.key, "degrade", { reason: failure });
}

function round(from: string) {
	return action<PriorGraphData, z.infer<typeof NONE>>({
		from: [from],
		to: "querying",
		role: "surface",
		input: NONE,
		guard: ({ deps, record, actor }) => {
			if (deps.substrate.index === null) return "the prior-graph transport is off: no graph index is configured";
			const scope = deps.config.repoScope;
			if (scope !== undefined && !actor.isServer && !isGranted(scope, actor.surface, scopeRepoId(record.data.query.repo))) return "the planner may not read this repository";
			return null;
		},
		data: ({ record, actor, deps }) => ({ ...record.data, planner: actor.surface, hits: [], degraded: false, reason: null, round: record.data.round + 1, askedAt: deps.now().toISOString() }),
		effect: ({ features, deps, moved }) => retrieve(features, deps, moved),
	});
}

export const priorGraph = feature<PriorGraphData>({
	id: ID,
	create: creation<PriorGraphData, z.infer<typeof INPUT>>({
		role: "surface",
		input: INPUT,
		key: (input) => `${sha256Hex(JSON.stringify([input.operation, input.repo, input.goal, input.limit])).slice(0, 32)}@${input.repoHead}`,
		repo: (input) => input.repo,
		data: ({ input, actor }) => ({
			query: { operation: input.operation, repo: input.repo, goal: input.goal, limit: input.limit },
			repoHead: input.repoHead,
			planner: actor.surface,
			hits: [],
			degraded: false,
			reason: null,
			round: 0,
			askedAt: null,
		}),
	}),
	actions: {
		plan: round("disabled"),
		"ask-again": round("served"),
		serve: action<PriorGraphData, z.infer<typeof SERVE>>({
			from: ["querying"],
			to: "served",
			role: "server",
			input: SERVE,
			guard: ({ record, input }) => (input.hits.length > record.data.query.limit ? "more results than asked for" : null),
			data: ({ record, input }) => ({ ...record.data, hits: input.hits }),
			event: "swarm.priorgraph.queried",
		}),
		degrade: action<PriorGraphData, z.infer<typeof DEGRADE>>({
			from: ["querying"],
			to: "degraded",
			role: "server",
			input: DEGRADE,
			data: ({ record, input }) => ({ ...record.data, hits: [], degraded: true, reason: input.reason }),
			event: "swarm.priorgraph.queried",
		}),
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const { features, deps } = context;
			for (const record of await everyRecord<PriorGraphData>(context, ID, { state: "querying" })) {
				if (deps.now().getTime() - Date.parse(record.updatedAt) > 10 * TIMEOUT_MS) await features.act(ID, record.key, "degrade", { reason: "the prior-graph read timed out" });
			}
		},
	},
});
