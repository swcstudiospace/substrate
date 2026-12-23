/** The recall-pack cache builds each key once, serves it again, and rebuilds after invalidation. */
import { describe, expect, test } from "bun:test";
import { getRecallPackCached, invalidateRecallCaches } from "./loop-recall-cache.ts";
import type { RecallSources } from "./loop-recall.ts";

function countingSources() {
	let calls = 0;
	const sources: RecallSources = {
		priorNodes: () => {
			calls += 1;
			return [{ nodeId: "n1", outcome: "done", similarity: 0.9 }];
		},
		lessons: () => [{ id: "l1", phase: "plan", text: "keep it small" }],
		failurePatterns: () => [{ kind: "expand", pattern: "scope creep" }],
	};
	return { sources, calls: () => calls };
}

describe("loop recall cache", () => {
	test("a second lookup for the same query reuses the pack without rebuilding", () => {
		invalidateRecallCaches();
		const { sources, calls } = countingSources();
		const query = { graphId: "g1", nodeId: "n2", phase: "plan" as const, kind: "expand" };
		const first = getRecallPackCached({ ...query, sources });
		const second = getRecallPackCached({ ...query, sources });
		expect(second).toBe(first);
		expect(calls()).toBe(1);
		expect(first.counts).toEqual({ prior: 1, lessons: 1, patterns: 1 });
	});

	test("invalidation drops the pack and a new nodeId is a new entry", () => {
		invalidateRecallCaches();
		const { sources, calls } = countingSources();
		const query = { graphId: "g1", nodeId: "n2", phase: "plan" as const, kind: "expand" };
		getRecallPackCached({ ...query, sources });
		getRecallPackCached({ ...query, nodeId: "n3", sources });
		expect(calls()).toBe(2);
		invalidateRecallCaches();
		getRecallPackCached({ ...query, sources });
		expect(calls()).toBe(3);
	});
});
