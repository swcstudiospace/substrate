/**
 * The mismatch and lag counters behind the consistency error budgets (v1.19 phase 132, XFD-40), per dataplane router class.
 * In memory, for this process's lifetime. The evaluator is `evaluateConsistencySlos` in `@substrate/observability`.
 */
import type { ConsistencyCounts } from "@substrate/observability";
import type { DataClass } from "../dataplane-router.ts";
import type { LagPlane, PlaneLagRow } from "./lag.ts";

/** The class each derived plane serves in the router's route table. */
const LAG_CLASS: Readonly<Record<LagPlane, DataClass>> = { databend: "telemetry-olap", clickhouse: "telemetry-olap", qdrant: "vector-recall", redpanda: "cdc-stream" };

export class ConsistencyTally {
	private readonly byClass: Partial<Record<DataClass, ConsistencyCounts>> = {};

	private of(dataClass: DataClass): ConsistencyCounts {
		const counts = this.byClass[dataClass] ?? { checked: 0, mismatched: 0, lagChecks: 0, lagOver: 0 };
		this.byClass[dataClass] = counts;
		return counts;
	}

	/** Rows compared across stores, and how many differed. A comparison can find more differences than it had rows on one side, so the share is capped at all of them. */
	observeRows(dataClass: DataClass, checked: number, mismatched: number): void {
		const counts = this.of(dataClass);
		const total = Math.max(checked, mismatched);
		counts.checked += total;
		counts.mismatched += mismatched;
	}

	/** One sample per row. An unknown lag is no sample: it neither spends the budget nor earns it. */
	observeLag(rows: readonly PlaneLagRow[]): void {
		for (const row of rows) {
			if (row.state === "unknown") continue;
			const counts = this.of(LAG_CLASS[row.resource]);
			counts.lagChecks += 1;
			if (row.state !== "ok") counts.lagOver += 1;
		}
	}

	counts(): Readonly<Record<string, ConsistencyCounts | undefined>> {
		return this.byClass;
	}
}
