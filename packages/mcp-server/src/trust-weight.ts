/**
 * Trust-weighted recall (Substrate 40 F9, SPE-51537): recall is ranked by the author surface's verdict track record, so a bot can weigh
 * another agent's memories by how that agent's work has fared.
 *
 * The track record is the one F17's identity attestation already counts: conformance verdicts on a surface's submissions, pass or fail,
 * each submission counted once by its latest verdict. The submitter chooses which tables it submits and names itself, so that record is not
 * independent of the author and can only hold trust down, never raise it: a hit's score is multiplied by a smoothed pass-rate factor in
 * [0.75, 1] and the hits are re-sorted; no hit is ever dropped, a surface with no verdicts or a clean record keeps factor 1, and every
 * served hit whose author is known carries an additive `trust` block so the reader can see why.
 * Pure: the factor, the record and the re-rank test without a service. The service reads the per-surface verdict counts; a read that fails
 * is never taken for an empty record: the hits are served unweighted and carry no `trust` block.
 */

import { envFlag } from "./env-flag.ts";

/** `SUBSTRATE_RECALL_TRUST_WEIGHT`: on for 1, true, yes or on; anything else is off. */
export function trustWeightFromEnv(env: Record<string, string | undefined> = process.env): boolean {
	return envFlag(env.SUBSTRATE_RECALL_TRUST_WEIGHT);
}

export const TRUST_FACTOR_MIN = 0.75;
/** 1, not above: a record of tables the author chose to submit is not independent evidence, so passing them can offset failures but never boost. */
export const TRUST_FACTOR_MAX = 1;
/** How long the service keeps the per-surface record before reading the verdicts again. */
export const TRUST_RECORD_TTL_MS = 60_000;

/** A surface's verdict counts. */
export interface SurfaceRecord {
	pass: number;
	fail: number;
	n: number;
}

/** The per-surface records from the store's per-submitter verdict counts. A row that names no surface is not counted. */
export function recordsBySurface(counts: ReadonlyArray<{ submitted_by: string | null; pass: number; fail: number }>): Map<string, SurfaceRecord> {
	const records = new Map<string, SurfaceRecord>();
	for (const row of counts) {
		if (row.submitted_by === null || row.submitted_by === "") continue;
		const prior = records.get(row.submitted_by) ?? { pass: 0, fail: 0, n: 0 };
		records.set(row.submitted_by, { pass: prior.pass + row.pass, fail: prior.fail + row.fail, n: prior.n + row.pass + row.fail });
	}
	return records;
}

/** The multiplier for a record: `0.5 + (pass + 1) / (n + 2)`, a Laplace-smoothed pass rate, clamped to [0.75, 1]. No verdicts is exactly 1. */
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
 * Multiplies each scored hit's score by its author's factor and re-sorts the scored hits among the places they held, best first and stable.
 * Never drops a hit, never reorders when no factor differs from 1, and leaves a hit whose author is unknown as it was; a hit that carries no
 * score keeps its place in the list. `records` must come from a read that answered: an author it does not name is shown as having no verdicts.
 */
export function applyTrust<T extends { score?: number | undefined }>(hits: readonly T[], records: ReadonlyMap<string, SurfaceRecord>, authorOf: (hit: T) => string | null): Array<T & { trust?: TrustBlock }> {
	const weighted = hits.map((hit, index) => {
		const score = hit.score;
		const surface = authorOf(hit);
		if (surface === null) return { hit: hit as T & { trust?: TrustBlock }, index, adjusted: score ?? 0, scored: score !== undefined, moved: false };
		const record = records.get(surface) ?? { pass: 0, fail: 0, n: 0 };
		const factor = trustFactor(record);
		const trust: TrustBlock = { surface, verdicts: record.n, pass_rate: record.n === 0 ? null : record.pass / record.n, factor };
		return { hit: { ...hit, ...(score === undefined ? {} : { score: score * factor }), trust } as T & { trust?: TrustBlock }, index, adjusted: (score ?? 0) * factor, scored: score !== undefined, moved: factor !== 1 && score !== undefined };
	});
	const out = weighted.map((item) => item.hit);
	if (!weighted.some((item) => item.moved)) return out;
	const scored = weighted.filter((item) => item.scored);
	const slots = scored.map((item) => item.index);
	scored.sort((a, b) => b.adjusted - a.adjusted || a.index - b.index).forEach((item, rank) => {
		out[slots[rank] as number] = item.hit;
	});
	return out;
}
