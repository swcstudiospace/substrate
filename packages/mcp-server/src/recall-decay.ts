/**
 * Utility-driven recall decay (v117 phase 116, MF26).
 *
 * A memory search's relevance score is multiplied by a penalty that falls with the age of the hit and is softened by the utility its memory
 * kind has earned under MF6 (`recall_feedback`). The penalty only reorders: it never removes a hit, and a read that fails or runs late applies
 * no penalty at all (fail open to no decay).
 *
 * The memory class is the memory entry's kind (`MEMORY_KINDS`: decision, fact, warning, handoff, todo). A hit carries its kind and its created
 * time in its own metadata, written by the retain (`memory-retain.ts`), so the ranking needs no lookup: the age is now minus that created time,
 * clamped at zero. A kind's utility, normalised into (0, 1), stretches the shared half-life and sets the floor the factor never drops below. At
 * one age, a higher utility gives a strictly higher factor, so of two equal-relevance hits of one created time, the one whose kind has the
 * higher utility ranks first. The half-life is shared across kinds on purpose: with per-kind half-lives a higher-utility kind with a short
 * half-life can fall below a lower-utility kind with a long one at the same age, which breaks that ordering.
 *
 * `recall_decay_state` (migration 69) holds one aggregate row per kind, rewritten from `recall_feedback` joined to `memory_entries` on the
 * entry id at most every `DECAY_REFRESH_MS`. A recall that finds the state stale starts the refresh in the background, single-flight per store;
 * the recall does not wait for it.
 *
 * Two decisions are open with the owner; the implementation takes the shared-half-life side of the first and the entry-level side of the second.
 * The catalog asks for a half-life per memory class, which conflicts with its cross-class ordering acceptance: with per-kind half-lives a
 * higher-utility kind with a short half-life can fall below a lower-utility kind with a long one at the same age. The implementation uses one
 * shared half-life and writes it to every kind's row, so per-kind half-lives can be introduced later without a schema change. The owner must
 * choose between the two.
 * Kind utility is computed only from entry-level verdicts: `withRecallId` keys derived hits by their Hindsight hit id, not by `entry_id`, so a
 * verdict on a derived hit matches no `memory_entries` row and adds nothing to kind utility until that key changes in a later phase.
 */
import { MEMORY_KINDS, type MemoryKind } from "./types.ts";

const DAY_S = 86_400;

/** The half-life every memory kind shares, in seconds. Utility, not the kind, sets how far a kind's hits decay (see the module header). */
export const DECAY_HALF_LIFE_S = 30 * DAY_S;

/** The pseudo-verdicts a kind's utility starts from: `UTILITY_PRIOR_MASS` of them at `UTILITY_PRIOR_MEAN`, so a kind with few verdicts stays near the middle. */
export const UTILITY_PRIOR_MASS = 5;
export const UTILITY_PRIOR_MEAN = 0.5;
/** How far utility stretches a kind's half-life: at utility 1 the half-life is `1 + UTILITY_HALF_LIFE_STRETCH` times the kind's half-life. */
export const UTILITY_HALF_LIFE_STRETCH = 3;
/** The least factor a hit keeps at age zero, reached at utility 0; utility closes the gap up to 1. */
export const UTILITY_MIN_FACTOR = 0.8;
/** The verdicts that count toward utility: `helpful` and `used` are the rewards the MF8 bandit learns from. */
export const DECAY_POSITIVE_OUTCOMES: readonly string[] = ["helpful", "used"];
/** A refreshed state older than this is refreshed again by the next recall that reads it. */
export const DECAY_REFRESH_MS = 600_000;
/** The read deadline on the recall path; 250 ms is the convention from `recall-bandit.ts`. A read not settled by then is a failed read. */
export const DECAY_READ_DEADLINE_MS = 250;
/** The deadline on the background refresh's write; a write not settled by then no longer blocks the next refresh. */
export const DECAY_WRITE_DEADLINE_MS = 1000;

/** One kind as the ranking reads it: its half-life and its utility in (0, 1). */
export interface DecayClass {
	halfLifeS: number;
	utility: number;
}

/** Every kind's state, keyed by kind. A hit whose kind has no entry here is not decayed. */
export interface DecayPenalty {
	classes: ReadonlyMap<string, DecayClass>;
}

/** One `recall_decay_state` row: the kind (`memoryClass`), its aggregate, and when the last refresh wrote it (epoch ms). */
export interface RecallDecayRow {
	memoryClass: string;
	halfLifeS: number;
	utilitySum: number;
	sampleCount: number;
	refreshedMs: number;
}

/** What one refresh writes: each kind's half-life, and the outcomes that count as positive utility. */
export interface RecallDecayRefresh {
	atMs: number;
	classes: ReadonlyArray<{ memoryClass: string; halfLifeS: number }>;
	positiveOutcomes: readonly string[];
}

/**
 * The storage port, implemented by the index. A read returns every row; a refresh upserts one row per kind in one transaction and never
 * deletes. A rejection is a store failure: the recall applies no penalty for it.
 */
export interface RecallDecayStore {
	readRecallDecayRows(): Promise<RecallDecayRow[]>;
	refreshRecallDecayState(write: RecallDecayRefresh): Promise<void>;
}

/**
 * A kind's utility in (0, 1): its share of positive verdicts, pulled toward the prior mean when it has few verdicts. Zero verdicts give the
 * prior mean.
 */
export function utilityOf(utilitySum: number, sampleCount: number): number {
	return (utilitySum + UTILITY_PRIOR_MASS * UTILITY_PRIOR_MEAN) / (sampleCount + UTILITY_PRIOR_MASS);
}

/**
 * The factor one hit keeps at `ageMs`, in (0, 1]. It is the utility floor times a decay that halves every stretched half-life. Ages before
 * now count as zero; a non-finite age keeps the hit whole. At one age it rises strictly with utility, and it never reaches zero.
 */
export function decayFactor(ageMs: number, halfLifeS: number, utility: number): number {
	if (!Number.isFinite(ageMs)) return 1;
	const halfLifeMs = halfLifeS * 1000 * (1 + UTILITY_HALF_LIFE_STRETCH * utility);
	const floor = 1 - (1 - UTILITY_MIN_FACTOR) * (1 - utility);
	return floor * 2 ** (-Math.max(0, ageMs) / halfLifeMs);
}

/**
 * The factor a hit keeps, from its own metadata: its `kind` picks the state, and its `created` time gives the age at `nowMs`. A hit with no
 * kind, no created time, an unparseable created time, or a kind with no state keeps its score whole.
 */
export function decayFactorOf(penalty: DecayPenalty, metadata: Record<string, unknown>, nowMs: number): number {
	const { kind, created } = metadata;
	if (typeof kind !== "string" || typeof created !== "string") return 1;
	const createdMs = Date.parse(created);
	const state = penalty.classes.get(kind);
	if (state === undefined || !Number.isFinite(createdMs)) return 1;
	return decayFactor(nowMs - createdMs, state.halfLifeS, state.utility);
}

type Settled<T> = { ok: true; value: T } | { ok: false };

/** `work` settled, or failed when it has not settled within `ms`. A rejection or a synchronous throw is a failure too; it never rejects. */
async function settleWithin<T>(work: () => Promise<T>, ms: number): Promise<Settled<T>> {
	const late = Promise.withResolvers<Settled<T>>();
	const timer = setTimeout(() => late.resolve({ ok: false }), ms);
	const settled = Promise.resolve()
		.then(work)
		.then(
			(value): Settled<T> => ({ ok: true, value }),
			(): Settled<T> => ({ ok: false }),
		);
	try {
		return await Promise.race([settled, late.promise]);
	} finally {
		clearTimeout(timer);
	}
}

/** The refresh in flight per store: a stale state is refreshed once, not once per recall that notices it. */
const refreshing = new WeakMap<RecallDecayStore, Promise<unknown>>();

function refreshInBackground(store: RecallDecayStore, nowMs: number): void {
	if (refreshing.has(store)) return;
	const write: RecallDecayRefresh = {
		atMs: nowMs,
		classes: MEMORY_KINDS.map((memoryClass) => ({ memoryClass, halfLifeS: DECAY_HALF_LIFE_S })),
		positiveOutcomes: DECAY_POSITIVE_OUTCOMES,
	};
	const bounded = settleWithin(() => store.refreshRecallDecayState(write), DECAY_WRITE_DEADLINE_MS);
	refreshing.set(store, bounded);
	void bounded.then(() => refreshing.delete(store));
}

/**
 * The per-kind state the ranking reads. A read that fails or runs past `DECAY_READ_DEADLINE_MS` returns null, and the recall applies no
 * penalty. A state that is missing a kind or older than `DECAY_REFRESH_MS` starts a background refresh; the recall does not wait for it and
 * serves the rows it read.
 */
export async function loadRecallDecayState(store: RecallDecayStore, nowMs: number): Promise<ReadonlyMap<string, DecayClass> | null> {
	const read = await settleWithin(() => store.readRecallDecayRows(), DECAY_READ_DEADLINE_MS);
	if (!read.ok) return null;
	const rows = read.value;
	const stale = rows.length < MEMORY_KINDS.length || rows.some((row) => nowMs - row.refreshedMs > DECAY_REFRESH_MS);
	if (stale) refreshInBackground(store, nowMs);
	return new Map<string, DecayClass>(rows.map((row): [string, DecayClass] => [row.memoryClass, { halfLifeS: row.halfLifeS, utility: utilityOf(row.utilitySum, row.sampleCount) }]));
}
