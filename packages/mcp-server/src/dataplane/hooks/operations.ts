/** What the server computes for the operations surface (CF-OPERATIONS-05). */
import { exactFractionAtOrBelow, findCounter, findHistogram, mergeHistogram, sumCounter, type MetricSnapshot, type SloTarget } from "@substrate/observability";
import type { BudgetReading } from "../features/operations/bake.ts";

/** One error budget per catalogue objective, counted over this process's lifetime as `/slo` judges it. */
export function sloBudgetRows(snapshot: MetricSnapshot[], catalogue: readonly SloTarget[]): BudgetReading[] {
	return catalogue.map((target) => {
		let total = 0;
		let bad = 0;
		let goodShare: number;
		let measurable = true;
		if (target.kind === "latency-quantile") {
			goodShare = target.quantile;
			const histogram = findHistogram(snapshot, target.metric);
			if (histogram !== null) {
				const merged = mergeHistogram(histogram, target.where);
				const within = exactFractionAtOrBelow(merged, target.thresholdMs);
				total = merged.count;
				if (within === null) measurable = false;
				else bad = Math.round((1 - within) * total);
			}
		} else {
			const denominator = findCounter(snapshot, target.denominator.metric);
			const numerator = findCounter(snapshot, target.numerator.metric);
			total = denominator ? sumCounter(denominator, target.denominator.where) : 0;
			const counted = numerator ? sumCounter(numerator, target.numerator.where) : 0;
			goodShare = target.kind === "ratio-floor" ? target.target : 1 - target.target;
			bad = Math.max(0, target.kind === "ratio-floor" ? total - counted : counted);
		}
		const remaining = Math.round((total * (1 - goodShare) - bad) * 1e6) / 1e6;
		return { objective: target.id, window: "process-lifetime", total, bad, remaining, sufficient: measurable && total >= target.minSamples };
	});
}
