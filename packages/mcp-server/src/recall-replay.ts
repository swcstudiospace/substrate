/**
 * Counterfactual replay (v1.18 phase 121, NF21). Given a log of recorded recalls (what each source returned, in rank order, and
 * what the caller did with each hit), re-rank every recall under candidate source weights and report what would have changed:
 * how often the top hit differs, and how the hit rate of the top `k` moves. Offline and read-only: it never calls a plane and
 * never writes. For a fixed log and fixed weights the report is identical on every run.
 *
 * The log's record shape is the one the CDC topic `fabric-cdc.recall` carries (`parseRecallRecord`); a record that does not parse
 * is counted and skipped, never guessed at.
 */
import { RRF_K } from "./recall-enhance.ts";

export interface RecordedHit {
	key: string;
	/** The 1-based rank of this hit in each source's own list. */
	ranks: Readonly<Record<string, number>>;
	/** The caller's verdict, when one was given: 1 helpful/used, 0 ignored/contradicted. */
	outcome?: 0 | 1 | undefined;
}

export interface RecordedRecall {
	recallId: string;
	hits: readonly RecordedHit[];
}

export type Weights = Readonly<Record<string, number>>;

export function parseRecallRecord(value: unknown): RecordedRecall | null {
	if (typeof value !== "object" || value === null) return null;
	const v = value as { recallId?: unknown; hits?: unknown };
	if (typeof v.recallId !== "string" || v.recallId === "" || !Array.isArray(v.hits)) return null;
	const hits: RecordedHit[] = [];
	for (const h of v.hits as unknown[]) {
		if (typeof h !== "object" || h === null) return null;
		const { key, ranks, outcome } = h as { key?: unknown; ranks?: unknown; outcome?: unknown };
		if (typeof key !== "string" || key === "" || typeof ranks !== "object" || ranks === null) return null;
		const parsed: Record<string, number> = {};
		for (const [source, rank] of Object.entries(ranks as Record<string, unknown>)) {
			if (typeof rank !== "number" || !Number.isInteger(rank) || rank < 1) return null;
			parsed[source] = rank;
		}
		if (Object.keys(parsed).length === 0) return null;
		hits.push({ key, ranks: parsed, ...(outcome === 0 || outcome === 1 ? { outcome } : {}) });
	}
	return { recallId: v.recallId, hits };
}

/** One stored verdict on one served entry: a `recall_feedback` row, as far as the join reads it. */
export interface RecallVerdictRow {
	recallId: string;
	itemKey: string;
	outcome: string;
}

/** `recall_feedback.outcome` as a replay verdict. A Map, so no outcome text can reach an object prototype key. */
const VERDICTS = new Map<string, 0 | 1>([
	["used", 1],
	["helpful", 1],
	["ignored", 0],
	["contradicted", 0],
]);

/**
 * Sets each hit's `outcome` from the verdict stored for its (recallId, key); a hit with no verdict is left as it was. A record that
 * does not parse is passed through untouched, so {@link replayRecalls} still counts it as skipped. Pure.
 */
export function joinVerdicts(records: readonly unknown[], rows: readonly RecallVerdictRow[]): unknown[] {
	const byRecall = new Map<string, Map<string, 0 | 1>>();
	for (const row of rows) {
		const outcome = VERDICTS.get(row.outcome);
		if (outcome === undefined) continue;
		let items = byRecall.get(row.recallId);
		if (items === undefined) {
			items = new Map();
			byRecall.set(row.recallId, items);
		}
		items.set(row.itemKey, outcome);
	}
	return records.map((raw) => {
		const record = parseRecallRecord(raw);
		const items = record === null ? undefined : byRecall.get(record.recallId);
		if (record === null || items === undefined) return raw;
		return {
			recallId: record.recallId,
			hits: record.hits.map((hit) => {
				const outcome = items.get(hit.key);
				return outcome === undefined ? hit : { ...hit, outcome };
			}),
		};
	});
}

/** The order the weights give: reciprocal-rank fusion of the recorded ranks, ties by key. Pure. */
export function rankUnder(hits: readonly RecordedHit[], weights: Weights, k = RRF_K): string[] {
	return hits
		.map((h) => ({ key: h.key, score: Object.entries(h.ranks).reduce((sum, [source, rank]) => sum + (weights[source] ?? 1) / (k + rank), 0) }))
		.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1))
		.map((h) => h.key);
}

export interface ReplayReport {
	recalls: number;
	skipped: number;
	topChanged: number;
	/** Of the recalls with a verdict on at least one of the top `k` hits under either weighting, the mean helpful share of the top `k`. Null with no verdicts. */
	hitRate: { baseline: number | null; candidate: number | null; judged: number };
	k: number;
}

export function replayRecalls(records: readonly unknown[], baseline: Weights, candidate: Weights, options: { k?: number } = {}): ReplayReport {
	const k = options.k ?? 3;
	let skipped = 0;
	let recalls = 0;
	let topChanged = 0;
	let baseSum = 0;
	let candSum = 0;
	let judged = 0;
	for (const raw of records) {
		const rec = parseRecallRecord(raw);
		if (rec === null) {
			skipped += 1;
			continue;
		}
		recalls += 1;
		const a = rankUnder(rec.hits, baseline);
		const b = rankUnder(rec.hits, candidate);
		if (a[0] !== b[0]) topChanged += 1;
		const verdict = new Map(rec.hits.flatMap((h) => (h.outcome === undefined ? [] : [[h.key, h.outcome] as const])));
		const share = (order: string[]): number | null => {
			const seen = order.slice(0, k).flatMap((key) => (verdict.has(key) ? [verdict.get(key) as number] : []));
			return seen.length === 0 ? null : seen.reduce((s, x) => s + x, 0) / seen.length;
		};
		const sa = share(a);
		const sb = share(b);
		if (sa !== null && sb !== null) {
			judged += 1;
			baseSum += sa;
			candSum += sb;
		}
	}
	return { recalls, skipped, topChanged, hitRate: { baseline: judged === 0 ? null : baseSum / judged, candidate: judged === 0 ? null : candSum / judged, judged }, k };
}
