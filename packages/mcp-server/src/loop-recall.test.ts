/**
 * `loop-recall`: discuss/plan recall packs from injected sources.
 *
 * Proved here: a pack contains the prior nodes, phase-filtered lessons, and
 * kind-filtered failure patterns with counts to match; prior nodes order
 * descending by similarity without mutating the source array; a cold start
 * (every source empty) yields a well-formed empty pack with zero counts; and
 * each source is called exactly once with `{ graphId, nodeId, phase, kind }`.
 */
import { describe, expect, test } from "bun:test";
import { buildRecallPack, type RecallQuery, type RecallSources } from "./loop-recall.ts";

const QUERY: RecallQuery = { graphId: "graph-1", nodeId: "node-7", phase: "plan", kind: "code" };

function countingSources(overrides: Partial<RecallSources> = {}): {
	sources: RecallSources;
	calls: Record<keyof RecallSources, RecallQuery[]>;
} {
	const calls: Record<keyof RecallSources, RecallQuery[]> = { priorNodes: [], lessons: [], failurePatterns: [] };
	const sources: RecallSources = {
		priorNodes: (query) => {
			calls.priorNodes.push(query);
			return overrides.priorNodes ? overrides.priorNodes(query) : [];
		},
		lessons: (query) => {
			calls.lessons.push(query);
			return overrides.lessons ? overrides.lessons(query) : [];
		},
		failurePatterns: (query) => {
			calls.failurePatterns.push(query);
			return overrides.failurePatterns ? overrides.failurePatterns(query) : [];
		},
	};
	return { sources, calls };
}

describe("buildRecallPack", () => {
	test("pack contains prior, lessons and patterns with phase/kind filters and counts", () => {
		const { sources } = countingSources({
			priorNodes: () => [{ nodeId: "node-1", outcome: "shipped", similarity: 0.8 }],
			lessons: () => [
				{ id: "lesson-1", phase: "plan", text: "keep the plan small" },
				{ id: "lesson-2", phase: "execute", text: "other phase" },
				{ id: "lesson-3", phase: "discuss", text: "other phase too" },
			],
			failurePatterns: () => [
				{ kind: "code", pattern: "skipped review" },
				{ kind: "docs", pattern: "stale guide" },
			],
		});

		const pack = buildRecallPack({ ...QUERY, sources });

		expect(pack.graphId).toBe("graph-1");
		expect(pack.nodeId).toBe("node-7");
		expect(pack.phase).toBe("plan");
		expect(pack.prior).toEqual([{ nodeId: "node-1", outcome: "shipped", similarity: 0.8 }]);
		expect(pack.lessons).toEqual([{ id: "lesson-1", phase: "plan", text: "keep the plan small" }]);
		expect(pack.patterns).toEqual([{ kind: "code", pattern: "skipped review" }]);
		expect(pack.counts).toEqual({ prior: 1, lessons: 1, patterns: 1 });
	});

	test("prior nodes are ordered descending by similarity", () => {
		const sourceOrder = [
			{ nodeId: "node-low", outcome: "failed", similarity: 0.2 },
			{ nodeId: "node-high", outcome: "shipped", similarity: 0.95 },
			{ nodeId: "node-mid", outcome: "reworked", similarity: 0.6 },
		];
		const { sources } = countingSources({ priorNodes: () => sourceOrder });

		const pack = buildRecallPack({ ...QUERY, sources });

		expect(pack.prior.map((node) => node.nodeId)).toEqual(["node-high", "node-mid", "node-low"]);
		expect(pack.counts.prior).toBe(3);
		// The source array is not mutated by the sort.
		expect(sourceOrder.map((node) => node.nodeId)).toEqual(["node-low", "node-high", "node-mid"]);
	});

	test("cold start: empty sources yield an empty pack with zero counts", () => {
		const { sources } = countingSources();

		const pack = buildRecallPack({ ...QUERY, phase: "discuss", sources });

		expect(pack).toEqual({
			graphId: "graph-1",
			nodeId: "node-7",
			phase: "discuss",
			prior: [],
			lessons: [],
			patterns: [],
			counts: { prior: 0, lessons: 0, patterns: 0 },
		});
	});

	test("each source is called exactly once with the recall query", () => {
		const { sources, calls } = countingSources({
			priorNodes: () => [{ nodeId: "node-1", outcome: "shipped", similarity: 0.5 }],
			lessons: () => [{ id: "lesson-1", phase: "plan", text: "text" }],
			failurePatterns: () => [{ kind: "code", pattern: "pattern" }],
		});

		buildRecallPack({ ...QUERY, sources });

		expect(calls.priorNodes).toEqual([QUERY]);
		expect(calls.lessons).toEqual([QUERY]);
		expect(calls.failurePatterns).toEqual([QUERY]);
	});
});

describe("buildRecallPack (additional coverage)", () => {
	test("discuss phase filters lessons by discuss and keeps multi-item order and counts", () => {
		const { sources } = countingSources({
			priorNodes: () => [
				{ nodeId: "node-a", outcome: "shipped", similarity: 0.5 },
				{ nodeId: "node-b", outcome: "failed", similarity: 0.7 },
			],
			lessons: () => [
				{ id: "lesson-1", phase: "discuss", text: "ask before deciding" },
				{ id: "lesson-2", phase: "plan", text: "plan text ignored here" },
				{ id: "lesson-3", phase: "discuss", text: "write the options down" },
				{ id: "lesson-4", phase: "execute", text: "execute text ignored here" },
			],
			failurePatterns: () => [
				{ kind: "code", pattern: "first code pattern" },
				{ kind: "research", pattern: "ignored kind" },
				{ kind: "code", pattern: "second code pattern" },
			],
		});

		const pack = buildRecallPack({ ...QUERY, phase: "discuss", sources });

		expect(pack.phase).toBe("discuss");
		expect(pack.prior.map((node) => node.nodeId)).toEqual(["node-b", "node-a"]);
		expect(pack.lessons.map((lesson) => lesson.id)).toEqual(["lesson-1", "lesson-3"]);
		expect(pack.patterns.map((pattern) => pattern.pattern)).toEqual(["first code pattern", "second code pattern"]);
		expect(pack.counts).toEqual({ prior: 2, lessons: 2, patterns: 2 });
	});

	test("equal similarities keep source order under descending sort", () => {
		const { sources } = countingSources({
			priorNodes: () => [
				{ nodeId: "node-first", outcome: "shipped", similarity: 0.6 },
				{ nodeId: "node-top", outcome: "shipped", similarity: 0.9 },
				{ nodeId: "node-second", outcome: "failed", similarity: 0.6 },
			],
		});

		const pack = buildRecallPack({ ...QUERY, sources });

		expect(pack.prior.map((node) => node.nodeId)).toEqual(["node-top", "node-first", "node-second"]);
	});

	test("a throwing prior-node source propagates and no later source runs", () => {
		const { sources, calls } = countingSources({
			priorNodes: () => {
				throw new Error("recall source down");
			},
			lessons: () => [{ id: "lesson-1", phase: "plan", text: "must not be reached" }],
		});

		expect(() => buildRecallPack({ ...QUERY, sources })).toThrow("recall source down");
		expect(calls.priorNodes).toEqual([QUERY]);
		expect(calls.lessons).toEqual([]);
		expect(calls.failurePatterns).toEqual([]);
	});
});
