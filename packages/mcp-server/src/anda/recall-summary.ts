/**
 * F38: the fabric's reading of recent composed-recall run rows. Pure: each row's parity JSON is
 * parsed on its own, and a row whose parity is absent, malformed, or scored no store with
 * expectations is unscored — never a throw.
 */
import type { AndaDecisionLinkRow, AndaRecallRunRow } from "../greptime.ts";

/** Counts over the rows read, and the mean of each scored run's worst-store recall@K. */
export interface RecallRunSummary {
	runs: number;
	scored: number;
	meanRecallAtK: number | null;
}

/** The worst recall@K among stores that had expectations, or null when the row scored none. */
function worstRecallOf(parity: string | null): number | null {
	if (parity === null) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(parity);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || !("stores" in parsed) || !Array.isArray(parsed.stores)) return null;
	let worst: number | null = null;
	for (const store of parsed.stores) {
		if (typeof store !== "object" || store === null) continue;
		const { total, recallAtK } = store as { total?: unknown; recallAtK?: unknown };
		if (typeof total !== "number" || total <= 0) continue;
		if (typeof recallAtK !== "number" || !Number.isFinite(recallAtK)) continue;
		if (worst === null || recallAtK < worst) worst = recallAtK;
	}
	return worst;
}

/** Summarize the newest run rows: `scored` counts rows with a scored parity report; the mean is over their worst stores. */
export function summarizeRecallRuns(rows: readonly AndaRecallRunRow[]): RecallRunSummary {
	let scored = 0;
	let sum = 0;
	for (const row of rows) {
		const worst = worstRecallOf(row.parity);
		if (worst === null) continue;
		scored += 1;
		sum += worst;
	}
	return { runs: rows.length, scored, meanRecallAtK: scored === 0 ? null : sum / scored };
}

/** Counts over recent decision-link rows: how many there are, and how many carry an anchor `tx_ref`. */
export function summarizeDecisions(rows: readonly AndaDecisionLinkRow[]): { runs: number; withTxRef: number } {
	let withTxRef = 0;
	for (const row of rows) {
		if (row.tx_ref !== null) withTxRef += 1;
	}
	return { runs: rows.length, withTxRef };
}
