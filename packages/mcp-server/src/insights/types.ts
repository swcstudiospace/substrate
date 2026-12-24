/** The shapes of the insight framework (docs/insights.md). Types only. */
import type { InsightSources } from "./sources.ts";

/** What one source answered. `partial` names why the data is a bounded subset. */
export type Loaded<T> = { ok: true; data: T; partial?: string } | { ok: false; reason: string };

export type InsightState = "ok" | "partial" | "unavailable";
export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;

export interface InsightOutput {
	state: InsightState;
	/** Which source was missing or cut, when the state is not `ok`. */
	reason?: string;
	columns: readonly string[];
	rows: Row[];
	summary: string;
}

/** The arguments every insight accepts; each reads only the ones it names in docs/insights.md. */
export interface InsightArgs {
	repo?: string | undefined;
	scope?: string | undefined;
	ref?: string | undefined;
	graph_id?: string | undefined;
	pr_url?: string | undefined;
	limit: number;
}

export interface InsightContext {
	sources: InsightSources;
	/** Epoch ms of this run. */
	now: number;
}

/** `operator`: at least one source is operator-only, so the whole insight is. */
export type InsightAuthority = "surface" | "operator";

export interface Insight {
	id: string;
	title: string;
	sources: readonly string[];
	requires: InsightAuthority;
	run(ctx: InsightContext, args: InsightArgs): Promise<InsightOutput>;
}
