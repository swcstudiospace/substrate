/**
 * The MF8 feed (v1.17 phase 113, F20): per intent, each recall plane's recall@k over the golden rows labelled with that intent (v1.17
 * phase 117). The rows are operator-written truth, so the reward is what a source actually surfaced, never agreement with another source.
 * A plane that is unavailable for the run is left out. So is a plane with nothing expected under the intent: a vacuous 1 would reward it
 * for nothing. A row with no intent is scored by the canary and is never fed.
 */
import type { ParityReport, ParityStoreScore } from "./anda/reliability.ts";
import { PARITY_STORES } from "./anda/reliability.ts";
import type { RecallIntent } from "./brief-recall-intent.ts";
import type { CanaryGoldenRow, CanaryPlane, PlaneAnswer } from "./canary-golden.ts";

/** One intent's parity report, ready for `applyParityReport`. */
export interface IntentParity {
	intent: RecallIntent;
	report: ParityReport;
}

/** The parity feed for every intent the golden rows are labelled with, in first-seen order. */
export function parityByIntent(golden: readonly CanaryGoldenRow[], answers: Readonly<Record<CanaryPlane, PlaneAnswer>>, k: number): IntentParity[] {
	const groups = new Map<RecallIntent, CanaryGoldenRow[]>();
	for (const row of golden) {
		if (row.intent === undefined) continue;
		groups.set(row.intent, [...(groups.get(row.intent) ?? []), row]);
	}
	const feeds: IntentParity[] = [];
	for (const [intent, rows] of groups) {
		const stores: ParityStoreScore[] = [];
		for (const plane of PARITY_STORES) {
			const score = scorePlane(plane, rows, answers[plane], k);
			if (score !== null) stores.push(score);
		}
		if (stores.length === 0) continue;
		feeds.push({ intent, report: { stores, queries: rows.length, totalExpected: stores.reduce((sum, store) => sum + store.total, 0) } });
	}
	return feeds;
}

/** One plane's recall@k over the rows: hits over expected ids, cut at the top k. Null when the plane is down or nothing is expected. */
function scorePlane(store: CanaryPlane, rows: readonly CanaryGoldenRow[], answer: PlaneAnswer, k: number): ParityStoreScore | null {
	if (answer.state !== "ok") return null;
	let hits = 0;
	let total = 0;
	let missingQueries = 0;
	for (const row of rows) {
		const expected = [...new Set(row.expected[store] ?? [])];
		if (expected.length === 0) continue;
		total += expected.length;
		const result = answer.results.find((entry) => entry.query === row.query);
		if (result === undefined) {
			missingQueries += 1;
			continue;
		}
		const top = new Set(result.ids.slice(0, k));
		hits += expected.filter((id) => top.has(id)).length;
	}
	if (total === 0) return null;
	return { store, hits, total, recallAtK: hits / total, missingQueries };
}
