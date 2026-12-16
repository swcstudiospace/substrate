import { describe, expect, test } from "bun:test";
import type { CanaryGoldenRow, PlaneAnswer } from "./canary-golden.ts";
import { parityByIntent } from "./canary-parity.ts";

const ok = (results: { query: string; ids: string[] }[]): PlaneAnswer => ({ state: "ok", results });
const DOWN: PlaneAnswer = { state: "unavailable" };

describe("parityByIntent (MF8)", () => {
	test("each labelled intent gets one report: a plane's recall@k over its own expected ids, cut at k", () => {
		const golden: CanaryGoldenRow[] = [
			{ query: "deploy window", intent: "factual", expected: { anda: ["m1", "m2"], hindsight: ["h1"] } },
			{ query: "rollback steps", intent: "procedural", expected: { lightrag: ["docs/rb.md"] } },
		];
		const feeds = parityByIntent(
			golden,
			{
				anda: ok([{ query: "deploy window", ids: ["m2", "x", "y"] }]),
				hindsight: ok([{ query: "deploy window", ids: ["h1"] }]),
				lightrag: ok([{ query: "rollback steps", ids: ["x", "docs/rb.md"] }]),
			},
			2,
		);
		expect(feeds.map((feed) => feed.intent)).toEqual(["factual", "procedural"]);
		expect(feeds[0]?.report).toEqual({
			stores: [
				{ store: "anda", hits: 1, total: 2, recallAtK: 0.5, missingQueries: 0 },
				{ store: "hindsight", hits: 1, total: 1, recallAtK: 1, missingQueries: 0 },
			],
			queries: 1,
			totalExpected: 3,
		});
		expect(feeds[1]?.report.stores).toEqual([{ store: "lightrag", hits: 1, total: 1, recallAtK: 1, missingQueries: 0 }]);
	});

	test("an unavailable plane earns no reward, and a labelled query the plane did not answer counts as missing", () => {
		const golden: CanaryGoldenRow[] = [
			{ query: "a", intent: "factual", expected: { anda: ["m1"], hindsight: ["h1"] } },
			{ query: "b", intent: "factual", expected: { anda: ["m2"] } },
		];
		const feeds = parityByIntent(golden, { anda: ok([{ query: "a", ids: ["m1"] }]), hindsight: DOWN, lightrag: DOWN }, 5);
		expect(feeds).toEqual([
			{
				intent: "factual",
				report: { stores: [{ store: "anda", hits: 1, total: 2, recallAtK: 0.5, missingQueries: 1 }], queries: 2, totalExpected: 2 },
			},
		]);
	});

	test("a row with no intent is never fed, and a plane with nothing expected under an intent earns no vacuous 1", () => {
		const golden: CanaryGoldenRow[] = [
			{ query: "a", expected: { anda: ["m1"] } },
			{ query: "b", intent: "episodic", expected: { hindsight: ["h1"] } },
		];
		const feeds = parityByIntent(golden, { anda: ok([{ query: "a", ids: ["m1"] }]), hindsight: ok([{ query: "b", ids: [] }]), lightrag: ok([]) }, 5);
		expect(feeds).toEqual([
			{
				intent: "episodic",
				report: { stores: [{ store: "hindsight", hits: 0, total: 1, recallAtK: 0, missingQueries: 0 }], queries: 1, totalExpected: 1 },
			},
		]);
		expect(parityByIntent([{ query: "a", expected: { anda: ["m1"] } }], { anda: ok([]), hindsight: DOWN, lightrag: DOWN }, 5)).toEqual([]);
	});
});
