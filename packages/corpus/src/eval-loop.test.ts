import { describe, expect, test } from "bun:test";
import { scoreLoopRecall, shuffledLoopCases, type LoopRecallCase } from "./eval-loop.ts";

/** Fixture corpus nodes: the pack a retriever returned and the gold nodes a loop would have needed. */
const FIXTURE: readonly LoopRecallCase[] = [
	{ id: "node:backup-drill", packItems: ["node:backup-drill", "node:rate-limits"], goldItems: ["node:backup-drill"] },
	{ id: "node:rate-limits", packItems: ["node:unrelated", "node:rate-limits"], goldItems: ["node:rate-limits"] },
	{ id: "node:restore-snapshot", packItems: ["node:unrelated", "node:also-unrelated"], goldItems: ["node:restore-snapshot"] },
];

const exactJudge = (item: string, gold: string): boolean => item === gold;

describe("shuffledLoopCases", () => {
	const cases: readonly LoopRecallCase[] = Array.from({ length: 10 }, (_, index) => ({
		id: `node:${index}`,
		packItems: [`node:${index}`],
		goldItems: [`node:${index}`],
	}));

	test("the same seed gives the same order, a permutation of the input, and leaves the input unmutated", () => {
		const first = shuffledLoopCases(cases, 42);
		const second = shuffledLoopCases(cases, 42);
		expect(first.map((loopCase) => loopCase.id)).toEqual(second.map((loopCase) => loopCase.id));
		expect([...first.map((loopCase) => loopCase.id)].sort()).toEqual(cases.map((loopCase) => loopCase.id).sort());
		expect(cases.map((loopCase) => loopCase.id)).toEqual(Array.from({ length: 10 }, (_, index) => `node:${index}`));
	});

	test("different seeds give different orders", () => {
		const orders = new Set([1, 2, 3, 4, 5].map((seed) => shuffledLoopCases(cases, seed).map((loopCase) => loopCase.id).join(",")));
		expect(orders.size).toBeGreaterThan(1);
	});
});

describe("scoreLoopRecall", () => {
	test("counts hits and the reciprocal rank of the first hit on the fixture", () => {
		const result = scoreLoopRecall({ cases: FIXTURE, judge: exactJudge, seed: 7 });
		expect(result.n).toBe(3);
		expect(result.hits).toBe(2);
		expect(result.usefulness).toBeCloseTo(2 / 3);
		// First place (1) and second place (1/2), averaged over all three cases.
		expect(result.mrr).toBeCloseTo((1 + 1 / 2) / 3);
		expect(result.seed).toBe(7);
	});

	test("judges in the seeded order, so the same seed gives the same judging order", () => {
		const seen = (seed: number): string[] => {
			const items: string[] = [];
			scoreLoopRecall({
				cases: FIXTURE,
				seed,
				judge: (item, gold) => {
					items.push(item);
					return exactJudge(item, gold);
				},
			});
			return items;
		};
		expect(seen(42)).toEqual(seen(42));
		expect([...seen(42)].sort()).toEqual([...seen(42)].sort());
	});

	test("empty cases score 0/0, never NaN", () => {
		let called = false;
		const result = scoreLoopRecall({
			cases: [],
			seed: 3,
			judge: () => {
				called = true;
				return true;
			},
		});
		expect(result).toEqual({ n: 0, hits: 0, usefulness: 0, mrr: 0, seed: 3 });
		expect(called).toBe(false);
	});
});
