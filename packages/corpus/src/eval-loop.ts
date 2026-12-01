/**
 * Blinded loop-recall evaluation (GSPL Phase 6 unit U3).
 *
 * A pure scorer over fixture corpus nodes. The judge is injected by the
 * caller and answers binary: "would have changed the plan / prevented a
 * loop" for a (pack item, gold item) pair. Cases are shuffled
 * deterministically by `seed` before judging, so judges see no ordering
 * and the same seed always gives the same judging order on every runtime.
 *
 * Deterministic, seeded and offline: no randomness other than the seeded
 * generator, no clock, no network.
 */
import { seededRandom } from "./eval.ts";

/** One loop-recall case: the retrieved pack items in rank order and the gold items they are judged against. */
export interface LoopRecallCase {
	id: string;
	packItems: readonly string[];
	goldItems: readonly string[];
}

/** The injected judge: binary "would have changed the plan / prevented a loop". */
export type LoopJudge = (item: string, gold: string) => boolean;

export interface ScoreLoopRecallInput {
	cases: readonly LoopRecallCase[];
	judge: LoopJudge;
	seed: number;
}

export interface EvalResult {
	/** The number of cases scored. */
	n: number;
	/** The number of cases with at least one judged hit. */
	hits: number;
	/** `hits / n`; 0 when `n` is 0, never NaN. */
	usefulness: number;
	/** Mean reciprocal rank of the first judged hit per case (1 for first place, 1/2 for second); 0 for a miss and for no cases. */
	mrr: number;
	/** The seed the cases were shuffled with. */
	seed: number;
}

export type LoopRecallResult = EvalResult;

/** The cases in judging order for `seed`: a Fisher-Yates shuffle of a copy, driven by {@link seededRandom}. The input is not mutated. */
export function shuffledLoopCases(cases: readonly LoopRecallCase[], seed: number): LoopRecallCase[] {
	const ordered = [...cases];
	const random = seededRandom(seed);
	for (let index = ordered.length - 1; index > 0; index--) {
		const swap = Math.floor(random() * (index + 1));
		const current = ordered[index] as LoopRecallCase;
		ordered[index] = ordered[swap] as LoopRecallCase;
		ordered[swap] = current;
	}
	return ordered;
}

/**
 * Scores loop recall. Each case is a hit when some pack item is judged a
 * hit against some gold item; the rank of the first such pack item (in
 * pack order) sets its reciprocal rank. Empty `cases` scores `n: 0`,
 * `hits: 0`, `usefulness: 0` and `mrr: 0`.
 */
export function scoreLoopRecall({ cases, judge, seed }: ScoreLoopRecallInput): EvalResult {
	const ordered = shuffledLoopCases(cases, seed);
	let hits = 0;
	let reciprocalRankTotal = 0;
	for (const loopCase of ordered) {
		for (const [rank, item] of loopCase.packItems.entries()) {
			const hit = loopCase.goldItems.some((gold) => judge(item, gold));
			if (hit) {
				hits += 1;
				reciprocalRankTotal += 1 / (rank + 1);
				break;
			}
		}
	}
	const n = ordered.length;
	return {
		n,
		hits,
		usefulness: n === 0 ? 0 : hits / n,
		mrr: n === 0 ? 0 : reciprocalRankTotal / n,
		seed,
	};
}
