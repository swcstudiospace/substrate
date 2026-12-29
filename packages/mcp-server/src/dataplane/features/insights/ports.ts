/**
 * What the insights features read from the rest of the server. The live ports go through public service methods; one the
 * service does not have answers null, which every feature treats as unreadable (never as empty or healthy).
 */
import { type InsightAnswer, listInsights, runInsight } from "../../../insights/registry.ts";
import { runHostInsight } from "../../../insights/serve.ts";
import { substrateSources } from "../../../insights/sources.ts";
import type { InsightAuthority } from "../../../insights/types.ts";
import type { HealthScorecard } from "../../../memory-health.ts";
import type { Surface } from "../../../types.ts";
import type { FeatureDeps } from "../../engine/types.ts";

export interface Caller {
	readonly surface: Surface;
	readonly isOperator: boolean;
}
export interface GraphRef {
	readonly graph_id: string;
	readonly repo: string;
}
export type GraphList = { readonly ok: true; readonly graphs: readonly GraphRef[]; readonly partial?: string } | { readonly ok: false; readonly reason: string };
export interface ObjectiveReading {
	readonly objective: string;
	/** `met` and `breached` are samples; anything else is no measurement. */
	readonly status: string;
	readonly observed: number | null;
	readonly target: number | null;
}
export interface ObjectiveSample extends ObjectiveReading {
	readonly at: string;
}
export interface FabricReport {
	readonly suggestions: readonly { readonly id: string; readonly resource: string; readonly evidence: string; readonly severity: string }[];
	/** Resources whose facts could not be read in this evaluation. */
	readonly unreadable: readonly string[];
}
export interface CacheCounters {
	/** When the counting process started. */
	readonly startedAt: string;
	readonly classes: readonly { readonly keyClass: string; readonly hits: number; readonly misses: number }[];
}
export interface DigestFilter {
	readonly scope: string;
	readonly kinds: readonly string[];
	readonly subjectPrefix: string | null;
}
export interface DigestEntry {
	readonly id: string;
	readonly createdAt: string;
	readonly kind: string;
	readonly subject: string | null;
	readonly text: string;
	readonly writer: string;
	readonly scope: string;
}
export type RollupLayer = "ledger" | "index" | "cache";

export interface InsightsPorts {
	catalog(): readonly { readonly id: string; readonly requires: InsightAuthority }[];
	run(deps: FeatureDeps, caller: Caller, insightId: string, args: Readonly<Record<string, string>>): Promise<InsightAnswer>;
	graphs(deps: FeatureDeps, surface: Surface, repo: string | null): Promise<GraphList>;
	/** The insight restricted to `graphs`; `perGraph` is false when the insight never asked for graphs. */
	runOnGraphs(deps: FeatureDeps, caller: Caller, insightId: string, args: Readonly<Record<string, string>>, graphs: readonly GraphRef[]): Promise<{ readonly answer: InsightAnswer; readonly perGraph: boolean }>;
	memoryHealth(deps: FeatureDeps): Promise<HealthScorecard | null>;
	objectives(deps: FeatureDeps): Promise<readonly ObjectiveReading[] | null>;
	objectiveHistory(deps: FeatureDeps, objective: string, from: string, to: string): Promise<readonly ObjectiveSample[] | null>;
	fabric(deps: FeatureDeps): Promise<FabricReport | null>;
	cacheCounters(deps: FeatureDeps): Promise<CacheCounters | null>;
	/** Entries strictly after the cursor, oldest first, with the surface's memory-scope and repository grants applied. */
	digestEntries(deps: FeatureDeps, surface: Surface, filter: DigestFilter, after: { readonly at: string; readonly id: string }, limit: number): Promise<readonly DigestEntry[] | null>;
	rollupCount(deps: FeatureDeps, layer: Exclude<RollupLayer, "ledger">, from: string, to: string): Promise<number | null>;
	writeRollup(deps: FeatureDeps, layer: RollupLayer, bucketStart: string, rowCount: number, refreshedAt: string): Promise<boolean>;
}

/** Service methods these features need beyond the insight host. */
export interface InsightsHost {
	memoryHealth(): Promise<HealthScorecard>;
	objectiveReadings(): Promise<readonly ObjectiveReading[] | null>;
	objectiveHistory(objective: string, from: string, to: string): Promise<readonly ObjectiveSample[] | null>;
	fabricSuggestionReport(): Promise<FabricReport | null>;
	cacheClassCounters(): Promise<CacheCounters | null>;
	digestEntries(surface: Surface, filter: DigestFilter, after: { at: string; id: string }, limit: number): Promise<readonly DigestEntry[] | null>;
	rollupRowCount(layer: "index" | "cache", from: string, to: string): Promise<number | null>;
	writeRollupFreshness(layer: RollupLayer, bucketStart: string, rowCount: number, refreshedAt: string): Promise<boolean>;
}

/** Partial: a test's service answers only some of these. */
const host = (deps: FeatureDeps): Partial<InsightsHost> => deps.substrate;

export const LIVE_PORTS: InsightsPorts = {
	catalog: () => listInsights({ surface: null, isOperator: false }),
	run: (deps, caller, insightId, args) => runHostInsight(deps.substrate, caller, insightId, args),
	async graphs(deps, surface, repo) {
		const read = await deps.substrate.insightGraphs(surface, 3650, 500, repo ?? undefined);
		return read.ok ? { ok: true, graphs: read.data, ...(read.partial === undefined ? {} : { partial: read.partial }) } : { ok: false, reason: read.reason };
	},
	async runOnGraphs(deps, caller, insightId, args, graphs) {
		let perGraph = false;
		const answer = await runInsight(insightId, args, {
			caller,
			sources: (known, deadline) => ({
				...substrateSources(deps.substrate, known, deadline),
				graphs: async () => {
					perGraph = true;
					return { ok: true, data: [...graphs] };
				},
			}),
		});
		return { answer, perGraph };
	},
	memoryHealth: async (deps) => (await host(deps).memoryHealth?.()) ?? null,
	objectives: async (deps) => (await host(deps).objectiveReadings?.()) ?? null,
	objectiveHistory: async (deps, objective, from, to) => (await host(deps).objectiveHistory?.(objective, from, to)) ?? null,
	fabric: async (deps) => (await host(deps).fabricSuggestionReport?.()) ?? null,
	cacheCounters: async (deps) => (await host(deps).cacheClassCounters?.()) ?? null,
	digestEntries: async (deps, surface, filter, after, limit) => (await host(deps).digestEntries?.(surface, filter, { ...after }, limit)) ?? null,
	rollupCount: async (deps, layer, from, to) => (await host(deps).rollupRowCount?.(layer, from, to)) ?? null,
	writeRollup: async (deps, layer, bucketStart, rowCount, refreshedAt) => (await host(deps).writeRollupFreshness?.(layer, bucketStart, rowCount, refreshedAt)) ?? false,
};
