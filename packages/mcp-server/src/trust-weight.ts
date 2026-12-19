/**
 * Trust-weighted recall (Substrate 40 F9, SPE-51537): recall is ranked by the author surface's verdict track record, so a bot can weigh
 * another agent's memories by how that agent's work has fared.
 *
 * The track record is the one F17's identity attestation already counts: conformance verdicts on a surface's submissions, pass or fail.
 * A hit's score is multiplied by a smoothed pass-rate factor in [0.75, 1.25] and the hits are re-sorted; no hit is ever dropped, a surface
 * with no verdicts keeps factor 1, and every served hit whose author is known carries an additive `trust` block so the reader can see why.
 * Pure: the factor, the record and the re-rank test without a service. The service reads the verdicts and fails open to no re-rank.
 */

/** `SUBSTRATE_RECALL_TRUST_WEIGHT`: off unless exactly `on`, so a typo never switches it on. */
export function trustWeightFromEnv(env: Record<string, string | undefined> = process.env): boolean {
	return (env.SUBSTRATE_RECALL_TRUST_WEIGHT?.trim().toLowerCase() ?? "") === "on";
}

export const TRUST_FACTOR_MIN = 0.75;
export const TRUST_FACTOR_MAX = 1.25;
/** How long the service keeps the per-surface record before reading the verdicts again. */
export const TRUST_RECORD_TTL_MS = 60_000;

/** A surface's verdict counts. */
export interface SurfaceRecord {
	pass: number;
	fail: number;
	n: number;
}

/** The record of one surface from its verdict outcomes. Any outcome but `pass` counts as a fail. */
export function surfaceRecordOf(outcomes: readonly string[]): SurfaceRecord {
	const pass = outcomes.filter((outcome) => outcome === "pass").length;
	return { pass, fail: outcomes.length - pass, n: outcomes.length };
}

/** Groups verdict outcomes by the surface that submitted the table they evaluated. A verdict whose submission names no surface is not counted. */
export function recordsBySurface(verdicts: ReadonlyArray<{ submitted_by: string | null; outcome: string }>): Map<string, SurfaceRecord> {
	const grouped = new Map<string, string[]>();
	for (const verdict of verdicts) {
		if (verdict.submitted_by === null || verdict.submitted_by === "") continue;
		const list = grouped.get(verdict.submitted_by) ?? [];
		list.push(verdict.outcome);
		grouped.set(verdict.submitted_by, list);
	}
	return new Map([...grouped].map(([surface, outcomes]) => [surface, surfaceRecordOf(outcomes)]));
}

/** The multiplier for a record: `0.5 + (pass + 1) / (n + 2)`, a Laplace-smoothed pass rate, clamped to [0.75, 1.25]. No verdicts is exactly 1. */
export function trustFactor(record: SurfaceRecord): number {
	if (record.n === 0) return 1;
	const factor = 0.5 + (record.pass + 1) / (record.n + 2);
	return Math.min(TRUST_FACTOR_MAX, Math.max(TRUST_FACTOR_MIN, factor));
}

/** What a hit carries so a reader can see the weighting. `pass_rate` is the raw rate, null with no verdicts. */
export interface TrustBlock {
	surface: string;
	verdicts: number;
	pass_rate: number | null;
	factor: number;
}

/**
 * Multiplies each hit's score by its author's factor and re-sorts, best first and stable. Never drops a hit, never reorders when no factor
 * differs from 1, and leaves a hit whose author is unknown (or that carries no score) as it was.
 */
export function applyTrust<T extends { score?: number | undefined }>(hits: readonly T[], records: ReadonlyMap<string, SurfaceRecord>, authorOf: (hit: T) => string | null): Array<T & { trust?: TrustBlock }> {
	const weighted = hits.map((hit, index) => {
		const surface = authorOf(hit);
		if (surface === null) return { hit: hit as T & { trust?: TrustBlock }, index, adjusted: hit.score ?? 0, moved: false };
		const record = records.get(surface) ?? { pass: 0, fail: 0, n: 0 };
		const factor = trustFactor(record);
		const trust: TrustBlock = { surface, verdicts: record.n, pass_rate: record.n === 0 ? null : record.pass / record.n, factor };
		const score = hit.score;
		return { hit: { ...hit, ...(score === undefined ? {} : { score: score * factor }), trust } as T & { trust?: TrustBlock }, index, adjusted: (score ?? 0) * factor, moved: factor !== 1 && score !== undefined };
	});
	if (!weighted.some((item) => item.moved)) return weighted.map((item) => item.hit);
	return weighted.sort((a, b) => b.adjusted - a.adjusted || a.index - b.index).map((item) => item.hit);
}
