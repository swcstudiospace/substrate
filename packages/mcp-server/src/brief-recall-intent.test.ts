import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RECALL_INTENTS, RECALL_SOURCE_NAMES, classifyIntent, shareLimit, staticSourceMix, type RecallIntent } from "./brief-recall-intent.ts";

interface LabeledQuery {
	query: string;
	intent: RecallIntent;
}

const FIXTURE: readonly LabeledQuery[] = JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", "recall-intents.json"), "utf8")) as LabeledQuery[];

describe("classifyIntent on the labeled fixture", () => {
	test("agrees with at least 90% of the hand-labeled queries, with every intent represented", () => {
		const misses = FIXTURE.filter((row) => classifyIntent(row.query).intent !== row.intent);
		const agreement = (FIXTURE.length - misses.length) / FIXTURE.length;
		const perIntent = RECALL_INTENTS.map((intent) => `${intent}=${FIXTURE.filter((row) => row.intent === intent).length}`);
		console.log(`recall intent agreement ${(agreement * 100).toFixed(1)}% over ${FIXTURE.length} queries (${perIntent.join(", ")})`);
		for (const miss of misses) console.log(`  miss: expected ${miss.intent}, got ${classifyIntent(miss.query).intent}: ${miss.query}`);
		expect(FIXTURE.length).toBeGreaterThanOrEqual(60);
		for (const intent of RECALL_INTENTS) expect(FIXTURE.filter((row) => row.intent === intent).length).toBeGreaterThanOrEqual(10);
		expect(agreement).toBeGreaterThanOrEqual(0.9);
	});

	test("is deterministic: the same query always gets the same intent and confidence", () => {
		const query = "Why did the brief drop the recall section?";
		expect(classifyIntent(query)).toEqual(classifyIntent(query));
		expect(classifyIntent(query).intent).toBe("causal");
	});

	test("a query with no matching feature is factual with zero confidence", () => {
		expect(classifyIntent("zzz qqq")).toEqual({ intent: "factual", confidence: 0 });
		expect(classifyIntent("")).toEqual({ intent: "factual", confidence: 0 });
	});

	test("confidence is the winning intent's share of the matched features, within [0, 1]", () => {
		const { confidence } = classifyIntent("Why did the outage cause the timeout?");
		expect(confidence).toBeGreaterThan(0);
		expect(confidence).toBeLessThanOrEqual(1);
	});
});

describe("staticSourceMix", () => {
	test("every intent's weights are non-negative over the five sources and sum to one", () => {
		for (const intent of RECALL_INTENTS) {
			const mix = staticSourceMix(intent);
			const weights = RECALL_SOURCE_NAMES.map((source) => mix[source]);
			expect(weights.every((weight) => weight >= 0)).toBe(true);
			expect(weights.reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 9);
		}
	});

	test("a doc query calls no Hindsight bank and no Greptime leg, so those sources get a zero share", () => {
		const mix = staticSourceMix("doc");
		expect(mix.hindsight).toBe(0);
		expect(mix.greptime).toBe(0);
		expect(mix.lightrag).toBeGreaterThan(0);
	});
});

describe("shareLimit", () => {
	test("a zero share asks for nothing, so the source is not called", () => {
		expect(shareLimit(0, 10)).toBe(0);
		expect(shareLimit(-0.5, 10)).toBe(0);
	});

	test("a positive share asks for its part of the budget, rounded up, and at least one hit", () => {
		expect(shareLimit(0.25, 10)).toBe(3);
		expect(shareLimit(0.7, 10)).toBe(7);
		expect(shareLimit(0.01, 10)).toBe(1);
	});
});
