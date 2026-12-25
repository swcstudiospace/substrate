/** Fake source ports for the insight tests: every port answers empty, and a test overrides the ones it feeds. */
import type { VerdictNode } from "../verdict-graph.ts";
import { type InsightRunDeps, runInsight } from "./registry.ts";
import type { InsightSources } from "./sources.ts";
import type { Loaded } from "./types.ts";

export const ok = <T>(data: T): Promise<Loaded<T>> => Promise.resolve({ ok: true, data });
export const gone = <T>(reason: string): Promise<Loaded<T>> => Promise.resolve({ ok: false, reason });

export function fakeSources(overrides: Partial<InsightSources> = {}): InsightSources {
	return {
		repoRefusal: async () => null,
		graphs: () => ok([]),
		loopHealth: () => gone("loop-health.disabled"),
		loopBudget: () => ok("none"),
		verdicts: () => ok([]),
		diffRisk: () => ok([]),
		failures: () => ok([]),
		precedents: () => ok([]),
		sloBurn: () => gone("clickhouse-unavailable"),
		handoffs: () => ok([]),
		handoffAcks: () => ok([]),
		presence: () => ok([]),
		steeringMessages: () => ok([]),
		steeringTrail: () => gone("not-found"),
		sessionNodeEvents: () => ok([]),
		courtCases: () => ok([]),
		openQuestions: () => ok([]),
		memoryTrail: () => ok(null),
		lessons: () => ok([]),
		skills: () => ok([]),
		skillLends: () => ok([]),
		events: () => ok([]),
		graphNodes: () => gone("not-found"),
		crew: () => ok([]),
		programme: () => gone("not-found"),
		phaseHistory: () => gone("phase-entry.disabled"),
		observatory: () => gone("loop-health.disabled"),
		drift: () => ok({ findings: [], surfaces: [] }),
		worktrees: () => ok([]),
		liveSessions: () => ok({ entries: [], conflicts: [] }),
		crossRepoOperations: () => ok([]),
		recentMemory: () => ok([]),
		corpusGaps: () => ok([]),
		docsFreshness: () => ok([]),
		brief: () => ok({ state: "complete", failed: [], sections: [] }),
		consumerLags: () => ok([]),
		deadLetters: () => ok([]),
		forgetPlan: () => ok({ will_forget: 0, left_alone: 0, entries: [] }),
		memoryReceipts: () => ok([]),
		outboxLag: () => gone("outbox-not-configured"),
		planes: () => ok([]),
		warehouse: () => gone("warehouse-unconfigured"),
		retentionPlan: () => gone("retention-plan.disabled"),
		ledgerJobs: () => gone("ledger-unavailable"),
		scaleSuggestion: () => gone("unconfigured"),
		denials: () => ok([]),
		tokenInventory: () => ok([]),
		flags: () => ok([]),
		goldenSet: () => gone("golden-set-not-configured"),
		embeddingPlanes: () => ok([]),
		...overrides,
	};
}

export const NOW = Date.parse("2026-03-01T12:00:00.000Z");

/** Runs one insight as an operator over fake sources. */
export function run(id: string, overrides: Partial<InsightSources> = {}, args: Record<string, unknown> = {}, deps: Partial<InsightRunDeps> = {}) {
	return runInsight(id, args, { caller: { surface: "omp", isOperator: true }, sources: () => fakeSources(overrides), now: NOW, ...deps });
}

export function node(fields: Partial<VerdictNode> & Pick<VerdictNode, "node_kind" | "ref">): VerdictNode {
	return { graph_id: null, pr_url: null, severity: null, summary: null, targets: [], change: null, outcome: null, by: "omp", at: "2026-03-01T00:00:00.000Z", status: null, ...fields };
}
