/**
 * Deterministic canary gating, proved from the bucket property alone:
 *
 * - the same key at the same percentage always makes the same decision, so
 *   a restart or a second process cannot flip a key;
 * - 0% turns every key off and 100% turns every key on, so the boundaries
 *   are exact rather than approximate;
 * - raising the percentage never turns off a key that was on, so a ramp
 *   only ever admits more keys;
 * - `canarySplit` partitions the whole key list, both sides sorted, and
 *   gives the same answer for the same keys in any input order.
 */
import { describe, expect, test } from "bun:test";
import { canaryGate, canarySplit } from "./loop-canary.ts";

const KEYS = ["alpha", "beta", "gamma", "delta", "epsilon", "zeta", "flag-a", "flag-b"];

describe("canaryGate determinism", () => {
	test("the same key and percentage always make the same decision", () => {
		for (const key of KEYS) {
			expect(canaryGate(key, 37)).toBe(canaryGate(key, 37));
		}
	});

	test("raising the percentage never turns off a key that was on", () => {
		for (const key of KEYS) {
			let wasOn = false;
			for (const pct of [0, 10, 25, 50, 75, 90, 100]) {
				const on = canaryGate(key, pct);
				if (wasOn) expect(on).toBe(true);
				wasOn = on;
			}
		}
	});
});

describe("canaryGate boundaries", () => {
	test("0% turns every key off", () => {
		for (const key of KEYS) expect(canaryGate(key, 0)).toBe(false);
	});

	test("100% turns every key on", () => {
		for (const key of KEYS) expect(canaryGate(key, 100)).toBe(true);
	});
});

describe("canarySplit", () => {
	test("partitions every key exactly once, both sides sorted", () => {
		const { on, off } = canarySplit(KEYS, 50);
		expect([...on, ...off].sort()).toEqual([...KEYS].sort());
		expect(on).toEqual([...on].sort());
		expect(off).toEqual([...off].sort());
		for (const key of on) expect(canaryGate(key, 50)).toBe(true);
		for (const key of off) expect(canaryGate(key, 50)).toBe(false);
	});

	test("the split is stable for the same keys in any input order", () => {
		const shuffled: string[] = ["delta", "alpha", "flag-b", "beta", "zeta", "gamma", "flag-a", "epsilon"];
		expect(canarySplit(shuffled, 50)).toEqual(canarySplit(KEYS, 50));
		expect(canarySplit(KEYS, 50)).toEqual(canarySplit(KEYS, 50));
	});

	test("0% is all off and 100% is all on", () => {
		const sorted = [...KEYS].sort();
		expect(canarySplit(KEYS, 0)).toEqual({ on: [], off: sorted });
		expect(canarySplit(KEYS, 100)).toEqual({ on: sorted, off: [] });
	});

	test("does not mutate the input list", () => {
		const keys = [...KEYS];
		canarySplit(keys, 50);
		expect(keys).toEqual(KEYS);
	});
});
