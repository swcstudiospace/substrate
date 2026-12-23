/** Cached packs are reused per key until invalidation bumps the version. */
import { describe, expect, test } from "bun:test";
import { getRecallPackCached, invalidateRecallCaches, type RecallCacheKey } from "./loop-recall-cache.ts";
import type { RecallPack } from "./loop-recall.ts";

const KEY: RecallCacheKey = { graphId: "g", nodeId: "n", phase: "discuss", kind: "k" };
const pack = (nodeId: string): RecallPack => ({ graphId: "g", nodeId, phase: "discuss", prior: [], lessons: [], patterns: [], counts: { prior: 0, lessons: 0, patterns: 0 } });

describe("loop recall cache", () => {
	test("a hit does not rebuild, invalidation forces a rebuild", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		expect(getRecallPackCached(KEY, build)).toBe(getRecallPackCached(KEY, build));
		expect(builds).toBe(1);
		invalidateRecallCaches(KEY);
		getRecallPackCached(KEY, build);
		expect(builds).toBe(2);
		getRecallPackCached(KEY, build);
		expect(builds).toBe(2);
		invalidateRecallCaches();
		getRecallPackCached(KEY, build);
		expect(builds).toBe(3);
	});
});
