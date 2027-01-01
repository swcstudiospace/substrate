import { describe, expect, test } from "bun:test";
import { applyTrust, recordsBySurface, TRUST_FACTOR_MAX, TRUST_FACTOR_MIN, trustFactor, trustWeightFromEnv } from "./trust-weight.ts";

describe("trustWeightFromEnv", () => {
	test("on for 1/true/yes/on, off otherwise", () => {
		expect(trustWeightFromEnv({})).toBe(false);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "enabled" })).toBe(false);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "true" })).toBe(true);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "1" })).toBe(true);
		expect(trustWeightFromEnv({ SUBSTRATE_RECALL_TRUST_WEIGHT: "on" })).toBe(true);
	});
});

describe("records and factor", () => {
	test("per-submitter counts become per-surface records, ignoring rows that name no surface", () => {
		const records = recordsBySurface([
			{ submitted_by: "omp", pass: 1, fail: 1 },
			{ submitted_by: "muse", pass: 1, fail: 0 },
			{ submitted_by: null, pass: 5, fail: 0 },
			{ submitted_by: "", pass: 0, fail: 5 },
		]);
		expect(records.get("omp")).toEqual({ pass: 1, fail: 1, n: 2 });
		expect(records.get("muse")).toEqual({ pass: 1, fail: 0, n: 1 });
		expect(records.size).toBe(2);
	});
	test("no verdicts and a clean record are exactly 1; a failing record falls, clamped; nothing rises above 1", () => {
		expect(trustFactor({ pass: 0, fail: 0, n: 0 })).toBe(1);
		expect(trustFactor({ pass: 50, fail: 0, n: 50 })).toBe(1);
		expect(trustFactor({ pass: 0, fail: 50, n: 50 })).toBeLessThan(1);
		expect(trustFactor({ pass: 0, fail: 1000, n: 1000 })).toBe(TRUST_FACTOR_MIN);
		expect(trustFactor({ pass: 1000, fail: 0, n: 1000 })).toBe(TRUST_FACTOR_MAX);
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

	test("an unscored hit keeps its place when the scored hits around it re-sort", () => {
		const out = applyTrust([hit("a", 0.9, "shaky"), hit("u", undefined, "trusted"), hit("b", 0.8, "trusted"), hit("v", undefined, null)], records, author);
		expect(out.map((h) => h.id)).toEqual(["b", "u", "a", "v"]);
	});
});
