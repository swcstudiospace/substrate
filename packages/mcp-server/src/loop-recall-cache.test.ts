/**
 * `loop-recall-cache`: recall packs cached per (graphId, nodeId, phase).
 *
 * Proved here: a cold cache builds via the builder; a second get with the
 * same key and version hits the cache without calling the builder again; a
 * version bump (new transition seq for the graph) rebuilds; and
 * `invalidateRecallCaches(graphId)` rebuilds only that graph's packs.
 */
import { describe, expect, test } from "bun:test";
import { getRecallPackCached, invalidateRecallCaches, type RecallCacheKey } from "./loop-recall-cache.ts";
import type { RecallPack, RecallPhase } from "./loop-recall.ts";

function pack(graphId: string, nodeId: string, phase: RecallPhase): RecallPack {
	return {
		graphId,
		nodeId,
		phase,
		prior: [],
		lessons: [],
		patterns: [],
		counts: { prior: 0, lessons: 0, patterns: 0 },
	};
}

function countingBuilder(graphId: string, nodeId: string, phase: RecallPhase): {
	builder: () => RecallPack;
	calls: () => number;
} {
	let count = 0;
	return {
		builder: () => {
			count += 1;
			return pack(graphId, nodeId, phase);
		},
		calls: () => count,
	};
}

describe("getRecallPackCached", () => {
	test("cold cache builds via the builder", () => {
		const { builder, calls } = countingBuilder("graph-cold", "node-1", "plan");

		const result = getRecallPackCached({ graphId: "graph-cold", nodeId: "node-1", phase: "plan" }, builder, 1);

		expect(calls()).toBe(1);
		expect(result).toEqual(pack("graph-cold", "node-1", "plan"));
	});

	test("second get with same key and version hits the cache (builder called once)", () => {
		const { builder, calls } = countingBuilder("graph-hit", "node-1", "plan");
		const key: RecallCacheKey = { graphId: "graph-hit", nodeId: "node-1", phase: "plan" };

		const first = getRecallPackCached(key, builder, 1);
		const second = getRecallPackCached(key, builder, 1);

		expect(calls()).toBe(1);
		expect(second).toBe(first);
	});

	test("version bump rebuilds", () => {
		const { builder, calls } = countingBuilder("graph-bump", "node-1", "discuss");
		const key: RecallCacheKey = { graphId: "graph-bump", nodeId: "node-1", phase: "discuss" };

		getRecallPackCached(key, builder, 1);
		getRecallPackCached(key, builder, 2);

		expect(calls()).toBe(2);
	});

	test("invalidateRecallCaches rebuilds one graph only", () => {
		const dropped = countingBuilder("graph-drop", "node-1", "plan");
		const kept = countingBuilder("graph-keep", "node-1", "plan");
		const dropKey: RecallCacheKey = { graphId: "graph-drop", nodeId: "node-1", phase: "plan" };
		const keepKey: RecallCacheKey = { graphId: "graph-keep", nodeId: "node-1", phase: "plan" };

		getRecallPackCached(dropKey, dropped.builder, 1);
		getRecallPackCached(keepKey, kept.builder, 1);

		invalidateRecallCaches("graph-drop");

		getRecallPackCached(dropKey, dropped.builder, 1);
		getRecallPackCached(keepKey, kept.builder, 1);

		expect(dropped.calls()).toBe(2);
		expect(kept.calls()).toBe(1);
	});
});

describe("getRecallPackCached (additional coverage)", () => {
	test("different nodeId or phase in one graph is a separate entry", () => {
		const planNode1 = countingBuilder("graph-split", "node-1", "plan");
		const planNode2 = countingBuilder("graph-split", "node-2", "plan");
		const discussNode1 = countingBuilder("graph-split", "node-1", "discuss");

		getRecallPackCached({ graphId: "graph-split", nodeId: "node-1", phase: "plan" }, planNode1.builder, 1);
		getRecallPackCached({ graphId: "graph-split", nodeId: "node-2", phase: "plan" }, planNode2.builder, 1);
		getRecallPackCached({ graphId: "graph-split", nodeId: "node-1", phase: "discuss" }, discussNode1.builder, 1);

		expect(planNode1.calls()).toBe(1);
		expect(planNode2.calls()).toBe(1);
		expect(discussNode1.calls()).toBe(1);
	});

	test("a builder that throws caches nothing; retry at the same version builds and caches", () => {
		let attempts = 0;
		const builder = (): RecallPack => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error("build failed");
			}
			return pack("graph-retry", "node-1", "plan");
		};
		const key: RecallCacheKey = { graphId: "graph-retry", nodeId: "node-1", phase: "plan" };

		expect(() => getRecallPackCached(key, builder, 1)).toThrow("build failed");
		const first = getRecallPackCached(key, builder, 1);
		const second = getRecallPackCached(key, builder, 1);

		expect(attempts).toBe(2);
		expect(second).toBe(first);
	});

	test("version downgrade rebuilds and returns a fresh pack", () => {
		const { builder, calls } = countingBuilder("graph-downgrade", "node-1", "plan");
		const key: RecallCacheKey = { graphId: "graph-downgrade", nodeId: "node-1", phase: "plan" };

		const v1First = getRecallPackCached(key, builder, 1);
		const v2 = getRecallPackCached(key, builder, 2);
		const v1Again = getRecallPackCached(key, builder, 1);

		expect(calls()).toBe(3);
		expect(v2).not.toBe(v1First);
		expect(v1Again).not.toBe(v1First);
	});

	test("invalidating an unknown graph leaves existing entries hittable", () => {
		const { builder, calls } = countingBuilder("graph-unknown", "node-1", "plan");
		const key: RecallCacheKey = { graphId: "graph-unknown", nodeId: "node-1", phase: "plan" };

		const first = getRecallPackCached(key, builder, 1);
		invalidateRecallCaches("graph-does-not-exist");
		const second = getRecallPackCached(key, builder, 1);

		expect(calls()).toBe(1);
		expect(second).toBe(first);
	});
});
