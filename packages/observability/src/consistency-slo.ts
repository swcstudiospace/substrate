/**
 * Consistency error budgets, one row per data class (v1.19 phase 132, XFD-40), beside the plane availability objectives.
 *
 * Two counters per class, each with its own budget: rows compared across stores and how many differed, and lag readings
 * and how many were over the plane's freshness budget. The class's burn is the worse of the two. The class's authoritative
 * plane's availability verdict is carried on the same row, because "the copies agree" says little about a store that is down.
 *
 * Report-only: `GET /slo` serves the rows as `consistency` and never folds them into `breached`. A class with too few
 * readings is `insufficient-data`, never `ok`. The counters cover this process's lifetime, and the row says so.
 */
import { DEFAULT_THRESHOLDS, errorBudget, type PlaneSloResult, type PlaneSloStatus, type PublishingBudget } from "./slo.ts";
import type { PlaneName } from "./breaker.ts";

/** What one class has seen so far. A `degraded-skew` or stale lag reading counts as over; an unknown one is not counted. */
export interface ConsistencyCounts {
	checked: number;
	mismatched: number;
	lagChecks: number;
	lagOver: number;
}

export interface ConsistencyObjective {
	/** A dataplane router class. The router's own list is pinned to this one by a test in the server package. */
	dataClass: string;
	/** Share of compared rows that must agree. */
	mismatchTarget: number;
	/** Share of lag readings that must be within the plane's freshness budget. */
	lagTarget: number;
	/** The plane today's route reads first, when it has an availability objective. */
	plane: PlaneName | null;
}

/** The record classes (ledger, its outbox and its CDC stream, the index and coordination) allow one row in a thousand; the rebuildable copies one in a hundred. */
export const CONSISTENCY_OBJECTIVES: readonly ConsistencyObjective[] = [
	{ dataClass: "vector-recall", mismatchTarget: 0.99, lagTarget: 0.99, plane: "lightrag" },
	{ dataClass: "cdc-stream", mismatchTarget: 0.999, lagTarget: 0.99, plane: null },
	{ dataClass: "telemetry-olap", mismatchTarget: 0.99, lagTarget: 0.99, plane: null },
	{ dataClass: "event-queue", mismatchTarget: 0.999, lagTarget: 0.99, plane: null },
	{ dataClass: "ledger", mismatchTarget: 0.999, lagTarget: 0.99, plane: "greptime" },
	{ dataClass: "cache", mismatchTarget: 0.99, lagTarget: 0.99, plane: "cache" },
	{ dataClass: "index", mismatchTarget: 0.999, lagTarget: 0.99, plane: "index" },
	{ dataClass: "index-read", mismatchTarget: 0.99, lagTarget: 0.99, plane: "index" },
	{ dataClass: "coordination", mismatchTarget: 0.999, lagTarget: 0.99, plane: "index" },
	{ dataClass: "presence", mismatchTarget: 0.99, lagTarget: 0.99, plane: "cache" },
];

/** Readings either counter needs before it is judged. */
export const CONSISTENCY_MIN_SAMPLES = DEFAULT_THRESHOLDS.minSamples;
/** The share of a budget that reads as burning rather than healthy. */
export const CONSISTENCY_BURNING_AT = 0.5;

export type BurnState = "healthy" | "burning" | "exhausted" | "unknown";

export interface ConsistencySloResult {
	id: string;
	data_class: string;
	title: string;
	statement: string;
	status: "ok" | "breached" | "insufficient-data";
	burn: BurnState;
	/** Share of the worse budget still unspent, 0 to 1; null before either is judged. */
	budget_remaining: number | null;
	budgets: { mismatch: PublishingBudget | null; lag: PublishingBudget | null };
	availability: { id: string; status: PlaneSloStatus } | null;
	window: "process-lifetime";
	detail: string;
}

/** Share of a budget unspent. A target of 100 % allows nothing, so one bad reading spends it all. */
function remainingOf(budget: PublishingBudget): number {
	return budget.consumed === null ? 0 : Math.max(0, 1 - budget.consumed);
}

function describe(name: string, budget: PublishingBudget | null, seen: number): string {
	return budget === null ? `${name}: ${seen} of ${CONSISTENCY_MIN_SAMPLES} readings needed` : `${name}: ${budget.bad} of ${budget.total} bad, ${budget.allowed_bad} allowed`;
}

export function evaluateConsistencySlos(counts: Readonly<Record<string, ConsistencyCounts | undefined>>, planes: readonly PlaneSloResult[], objectives: readonly ConsistencyObjective[] = CONSISTENCY_OBJECTIVES): ConsistencySloResult[] {
	return objectives.map((objective) => {
		const seen = counts[objective.dataClass] ?? { checked: 0, mismatched: 0, lagChecks: 0, lagOver: 0 };
		const mismatch = seen.checked >= CONSISTENCY_MIN_SAMPLES ? errorBudget(seen.checked, seen.mismatched, objective.mismatchTarget) : null;
		const lag = seen.lagChecks >= CONSISTENCY_MIN_SAMPLES ? errorBudget(seen.lagChecks, seen.lagOver, objective.lagTarget) : null;
		const judged = [mismatch, lag].filter((budget) => budget !== null);
		const remaining = judged.length === 0 ? null : Math.min(...judged.map(remainingOf));
		// Overspent, not merely spent: a budget used exactly to its end is still within the objective.
		const breached = judged.some((budget) => budget.remaining < 0);
		const plane = planes.find((row) => row.plane === objective.plane);
		return {
			id: `consistency.${objective.dataClass}`,
			data_class: objective.dataClass,
			title: `${objective.dataClass} consistency`,
			statement: `compared rows that agree >= ${(objective.mismatchTarget * 100).toFixed(1)} % and lag readings within budget >= ${(objective.lagTarget * 100).toFixed(1)} %`,
			status: remaining === null ? "insufficient-data" : breached ? "breached" : "ok",
			burn: remaining === null ? "unknown" : remaining === 0 && judged.some((budget) => budget.bad > 0) ? "exhausted" : remaining <= 1 - CONSISTENCY_BURNING_AT ? "burning" : "healthy",
			budget_remaining: remaining,
			budgets: { mismatch, lag },
			availability: plane === undefined ? null : { id: plane.id, status: plane.status },
			window: "process-lifetime",
			detail: `${describe("rows", mismatch, seen.checked)}; ${describe("lag", lag, seen.lagChecks)}, over this process's lifetime, not a rolling window`,
		};
	});
}
