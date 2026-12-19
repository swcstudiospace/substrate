import { describe, expect, test } from "bun:test";
import { applyTrust, recordsBySurface, surfaceRecordOf, TRUST_FACTOR_MAX, TRUST_FACTOR_MIN, trustFactor, trustWeightFromEnv } from "./trust-weight.ts";

describe("trustWeightFromEnv", () => {
	test("off unless exactly `on`", () => {
		expect(trustWeightFromEnv({})).toBe(false);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "true" })).toBe(false);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "on" })).toBe(true);
	});
});

describe("records and factor", () => {
	test("verdicts group by the surface that submitted, ignoring submissions with no surface", () => {
		const records = recordsBySurface([
			{ submitted_by: "omp", outcome: "pass" },
			{ submitted_by: "omp", outcome: "fail" },
			{ submitted_by: "muse", outcome: "pass" },
			{ submitted_by: null, outcome: "pass" },
		]);
		expect(records.get("omp")).toEqual({ pass: 1, fail: 1, n: 2 });
		expect(records.get("muse")).toEqual({ pass: 1, fail: 0, n: 1 });
		expect(records.size).toBe(2);
		expect(surfaceRecordOf(["pass", "weird"])).toEqual({ pass: 1, fail: 1, n: 2 });
	});
	test("no verdicts is exactly 1; a clean record rises and a failing one falls, both clamped", () => {
		expect(trustFactor({ pass: 0, fail: 0, n: 0 })).toBe(1);
		expect(trustFactor({ pass: 50, fail: 0, n: 50 })).toBeGreaterThan(1);
		expect(trustFactor({ pass: 50, fail: 0, n: 50 })).toBeLessThanOrEqual(TRUST_FACTOR_MAX);
		expect(trustFactor({ pass: 0, fail: 50, n: 50 })).toBeLessThan(1);
		expect(trustFactor({ pass: 0, fail: 1000, n: 1000 })).toBe(TRUST_FACTOR_MIN);
		expect(trustFactor({ pass: 1000, fail: 0, n: 1000 })).toBeLessThanOrEqual(TRUST_FACTOR_MAX);
	});
});

describe("applyTrust", () => {
	const hit = (id: string, score: number | undefined, author: string | null) => ({ id, score, author });
	const author = (h: { author: string | null }) => h.author;
	const records = new Map([
		["trusted", { pass: 40, fail: 0, n: 40 }],
		["shaky", { pass: 0, fail: 40, n: 40 }],
	]);

	test("a trusted author's hit outranks a slightly better-scored hit from a failing author; nothing is dropped", () => {
		const out = applyTrust([hit("a", 0.9, "shaky"), hit("b", 0.8, "trusted"), hit("c", 0.5, "stranger")], records, author);
		expect(out.map((h) => h.id)).toEqual(["b", "a", "c"]);
		expect(out).toHaveLength(3);
		expect(out[0]?.trust).toMatchObject({ surface: "trusted", verdicts: 40, pass_rate: 1 });
		expect(out[2]?.trust).toMatchObject({ surface: "stranger", verdicts: 0, pass_rate: null, factor: 1 });
	});

	test("the order is untouched when no factor differs from 1, ties keep their order, and unknown authors and unscored hits are left alone", () => {
		const unchanged = applyTrust([hit("a", 0.9, "stranger"), hit("b", 0.8, null), hit("c", undefined, "trusted")], new Map(), author);
		expect(unchanged.map((h) => h.id)).toEqual(["a", "b", "c"]);
		expect(unchanged[1]?.trust).toBeUndefined();
		const ties = applyTrust([hit("a", 0.5, "trusted"), hit("b", 0.5, "trusted"), hit("c", 0.1, "shaky")], records, author);
		expect(ties.map((h) => h.id)).toEqual(["a", "b", "c"]);
	});
});
