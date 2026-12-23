/** Cached packs are reused per key until invalidation or a version change forces a rebuild. */
import { describe, expect, test } from "bun:test";
import { getRecallPackCached, invalidateRecallCaches, MAX_RECALL_CACHE_ENTRIES, type RecallCacheKey } from "./loop-recall-cache.ts";
import type { RecallPack, RecallQuery, RecallSources } from "./loop-recall.ts";

const KEY: RecallCacheKey = { graphId: "g", nodeId: "n", phase: "discuss", kind: "k" };
const OLD_KEY = { graphId: "g", nodeId: "n", phase: "discuss" } as const;
const pack = (nodeId: string, graphId = "g"): RecallPack => ({ graphId, nodeId, phase: "discuss", prior: [], lessons: [], patterns: [], counts: { prior: 0, lessons: 0, patterns: 0 } });

describe("loop recall cache", () => {
	test("a hit does not rebuild, invalidation forces a rebuild", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		expect(getRecallPackCached(KEY, build)).not.toBe(getRecallPackCached(KEY, build));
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

	test("the pre-kind signature works: {graphId,nodeId,phase} key with a caller version", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		getRecallPackCached(OLD_KEY, build, 1);
		getRecallPackCached(OLD_KEY, build, 1);
		expect(builds).toBe(1);
		getRecallPackCached(OLD_KEY, build, 2);
		expect(builds).toBe(2);
		getRecallPackCached(OLD_KEY, build, 2);
		expect(builds).toBe(2);
	});

	test("a version downgrade rebuilds, it does not serve the newer pack", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		getRecallPackCached(OLD_KEY, build, 2);
		getRecallPackCached(OLD_KEY, build, 1);
		expect(builds).toBe(2);
		getRecallPackCached(OLD_KEY, build, 1);
		expect(builds).toBe(2);
	});

	test("a builder that throws caches nothing, so the next call retries", () => {
		invalidateRecallCaches();
		let builds = 0;
		const flaky = () => {
			builds += 1;
			if (builds === 1) throw new Error("boom");
			return pack("n");
		};
		expect(() => getRecallPackCached(KEY, flaky)).toThrow("boom");
		expect(getRecallPackCached(KEY, flaky)).not.toBe(getRecallPackCached(KEY, flaky));
		expect(builds).toBe(2);
	});

	test("invalidateRecallCaches(graphId) drops every entry for that graph and no other", () => {
		invalidateRecallCaches();
		const builds = new Map<string, number>();
		const builder = (label: string, nodeId: string, graphId: string) => () => {
			builds.set(label, (builds.get(label) ?? 0) + 1);
			return pack(nodeId, graphId);
		};
		const g1n1: RecallCacheKey = { graphId: "g1", nodeId: "n1", phase: "discuss", kind: "k" };
		const g1n2: RecallCacheKey = { graphId: "g1", nodeId: "n2", phase: "plan", kind: "k" };
		const g2n1: RecallCacheKey = { graphId: "g2", nodeId: "n1", phase: "discuss", kind: "k" };
		getRecallPackCached(g1n1, builder("g1n1", "n1", "g1"));
		getRecallPackCached(g1n2, builder("g1n2", "n2", "g1"));
		getRecallPackCached(g2n1, builder("g2n1", "n1", "g2"));
		invalidateRecallCaches("g1");
		getRecallPackCached(g1n1, builder("g1n1", "n1", "g1"));
		getRecallPackCached(g1n2, builder("g1n2", "n2", "g1"));
		getRecallPackCached(g2n1, builder("g2n1", "n1", "g2"));
		expect(builds.get("g1n1")).toBe(2);
		expect(builds.get("g1n2")).toBe(2);
		expect(builds.get("g2n1")).toBe(1);
	});

	test("invalidating an unknown graph is a no-op for other entries", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		getRecallPackCached(KEY, build);
		expect(() => invalidateRecallCaches("no-such-graph")).not.toThrow();
		getRecallPackCached(KEY, build);
		expect(builds).toBe(1);
	});

	test("entries are separated by graph, node, phase and kind", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		const keys: RecallCacheKey[] = [
			{ graphId: "g", nodeId: "n", phase: "discuss", kind: "k" },
			{ graphId: "g", nodeId: "n", phase: "discuss", kind: "other" },
			{ graphId: "g", nodeId: "n", phase: "plan", kind: "k" },
			{ graphId: "g", nodeId: "m", phase: "discuss", kind: "k" },
			{ graphId: "h", nodeId: "n", phase: "discuss", kind: "k" },
			{ graphId: "g", nodeId: "n", phase: "discuss" },
		];
		for (const key of keys) getRecallPackCached(key, build);
		expect(builds).toBe(keys.length);
		for (const key of keys) getRecallPackCached(key, build);
		expect(builds).toBe(keys.length);
	});

	test("invalidation during a build stops that pack being cached", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			invalidateRecallCaches("g");
			return pack("n");
		};
		getRecallPackCached(KEY, build);
		builds = 0;
		const plain = () => {
			builds += 1;
			return pack("n");
		};
		getRecallPackCached(KEY, plain);
		expect(builds).toBe(1);
		getRecallPackCached(KEY, plain);
		expect(builds).toBe(1);
	});

	test("a versionless call never serves a versioned entry and vice versa", () => {
		invalidateRecallCaches();
		let builds = 0;
		const build = () => {
			builds += 1;
			return pack("n");
		};
		getRecallPackCached("shared-key", build, 2);
		getRecallPackCached("shared-key", build);
		expect(builds).toBe(2);
		getRecallPackCached("shared-key", build);
		expect(builds).toBe(2);
		getRecallPackCached("shared-key", build, 2);
		expect(builds).toBe(3);
		getRecallPackCached("shared-key", build, 2);
		expect(builds).toBe(3);
	});

	test("string invalidation drops both graph entries and an opaque entry with the same string; an opaque-only string does not evict other graphs", () => {
		invalidateRecallCaches();
		const builds = new Map<string, number>();
		const builder = (label: string, nodeId: string, graphId: string) => () => {
			builds.set(label, (builds.get(label) ?? 0) + 1);
			return pack(nodeId, graphId);
		};
		const graphKey: RecallCacheKey = { graphId: "shared", nodeId: "n1", phase: "discuss", kind: "k" };
		getRecallPackCached(graphKey, builder("graph", "n1", "shared"));
		getRecallPackCached("shared", builder("opaque-shared", "n1", "shared"));
		getRecallPackCached("only-opaque", builder("opaque", "n1", "shared"));
		invalidateRecallCaches("shared");
		getRecallPackCached("shared", builder("opaque-shared", "n1", "shared"));
		expect(builds.get("opaque-shared")).toBe(2);
		getRecallPackCached(graphKey, builder("graph", "n1", "shared"));
		expect(builds.get("graph")).toBe(2);
		invalidateRecallCaches("only-opaque");
		getRecallPackCached("only-opaque", builder("opaque", "n1", "shared"));
		expect(builds.get("opaque")).toBe(2);
		getRecallPackCached(graphKey, builder("graph", "n1", "shared"));
		expect(builds.get("graph")).toBe(2);
	});

	test("the sources-form overload builds via buildRecallPack, caches hits and rebuilds on a version change", () => {
		invalidateRecallCaches();
		const queries: RecallQuery[] = [];
		let builds = 0;
		const sources: RecallSources = {
			priorNodes: (query) => {
				builds += 1;
				queries.push(query);
				return [{ nodeId: "prev", outcome: "shipped", similarity: 0.9 }];
			},
			lessons: (query) => [{ id: "l1", phase: query.phase, text: "keep it small" }],
			failurePatterns: (query) => [{ kind: query.kind, pattern: "skipped review" }],
		};
		const input = { graphId: "g", nodeId: "n", phase: "discuss" as const, kind: "k", sources };
		const first = getRecallPackCached(input, 1);
		expect(first).toEqual({ graphId: "g", nodeId: "n", phase: "discuss", prior: [{ nodeId: "prev", outcome: "shipped", similarity: 0.9 }], lessons: [{ id: "l1", phase: "discuss", text: "keep it small" }], patterns: [{ kind: "k", pattern: "skipped review" }], counts: { prior: 1, lessons: 1, patterns: 1 } });
		expect(queries).toEqual([{ graphId: "g", nodeId: "n", phase: "discuss", kind: "k" }]);
		expect(getRecallPackCached(input, 1)).toEqual(first);
		expect(getRecallPackCached(input, 1)).not.toBe(first);
		expect(builds).toBe(1);
		const rebuilt = getRecallPackCached(input, 2);
		expect(rebuilt).not.toBe(first);
		expect(rebuilt).toEqual(first);
		expect(builds).toBe(2);
		expect(getRecallPackCached(input, 2)).toEqual(rebuilt);
		expect(getRecallPackCached(input, 2)).not.toBe(rebuilt);
		expect(builds).toBe(2);
		const versionless = getRecallPackCached(input);
		expect(versionless).not.toBe(rebuilt);
		expect(builds).toBe(3);
		expect(getRecallPackCached(input)).toEqual(versionless);
		expect(getRecallPackCached(input)).not.toBe(versionless);
		expect(builds).toBe(3);
	});

	test("sources-form with a different sources object rebuilds at the same version instead of serving the first closure's pack", () => {
		invalidateRecallCaches();
		let aBuilds = 0;
		let bBuilds = 0;
		const sourcesA: RecallSources = {
			priorNodes: () => {
				aBuilds += 1;
				return [{ nodeId: "prev-a", outcome: "shipped", similarity: 0.9 }];
			},
			lessons: () => [],
			failurePatterns: () => [],
		};
		const sourcesB: RecallSources = {
			priorNodes: () => {
				bBuilds += 1;
				return [{ nodeId: "prev-b", outcome: "shipped", similarity: 0.8 }];
			},
			lessons: () => [],
			failurePatterns: () => [],
		};
		const base = { graphId: "g", nodeId: "n", phase: "discuss" as const, kind: "k" };
		const first = getRecallPackCached({ ...base, sources: sourcesA }, 1);
		expect(first.prior[0]?.nodeId).toBe("prev-a");
		const second = getRecallPackCached({ ...base, sources: sourcesB }, 1);
		expect(second.prior[0]?.nodeId).toBe("prev-b");
		expect(bBuilds).toBe(1);
		expect(getRecallPackCached({ ...base, sources: sourcesA }, 1)).toEqual(first);
		expect(getRecallPackCached({ ...base, sources: sourcesA }, 1)).not.toBe(first);
		expect(aBuilds).toBe(1);
		invalidateRecallCaches(KEY);
		getRecallPackCached({ ...base, sources: sourcesA }, 1);
		expect(aBuilds).toBe(2);
	});

	test("mutating a returned pack (including nested arrays, elements and counts) does not alter later hits, and mutating the builder's retained pack does not either", () => {
		invalidateRecallCaches();
		const retained: RecallPack = { graphId: "g", nodeId: "n", phase: "discuss", prior: [{ nodeId: "p", outcome: "shipped", similarity: 0.9 }], lessons: [{ id: "l", phase: "discuss", text: "t" }], patterns: [{ kind: "k", pattern: "x" }], counts: { prior: 1, lessons: 1, patterns: 1 } };
		const build = () => retained;
		const firstReturned = getRecallPackCached(KEY, build);
		firstReturned.graphId = "mutated";
		firstReturned.prior.push({ nodeId: "extra", outcome: "x", similarity: 0 });
		firstReturned.prior[0]!.nodeId = "mutated";
		firstReturned.lessons.pop();
		firstReturned.patterns[0]!.pattern = "mutated";
		firstReturned.counts.prior = 99;
		retained.prior[0]!.outcome = "mutated";
		const hit = getRecallPackCached(KEY, build);
		expect(hit).not.toBe(firstReturned);
		expect(hit).toEqual({ graphId: "g", nodeId: "n", phase: "discuss", prior: [{ nodeId: "p", outcome: "shipped", similarity: 0.9 }], lessons: [{ id: "l", phase: "discuss", text: "t" }], patterns: [{ kind: "k", pattern: "x" }], counts: { prior: 1, lessons: 1, patterns: 1 } });
		hit.prior.length = 0;
		hit.counts.prior = 0;
		expect(getRecallPackCached(KEY, build).prior).toHaveLength(1);
		expect(getRecallPackCached(KEY, build).counts.prior).toBe(1);
	});

	test("the cache is bounded: past MAX_RECALL_CACHE_ENTRIES the least recently used entry is evicted", () => {
		invalidateRecallCaches();
		const builds = new Map<string, number>();
		const builder = (label: string) => () => {
			builds.set(label, (builds.get(label) ?? 0) + 1);
			return pack("n");
		};
		for (let i = 0; i < MAX_RECALL_CACHE_ENTRIES; i += 1) getRecallPackCached(`k${i}`, builder(`k${i}`));
		getRecallPackCached("k0", builder("k0"));
		getRecallPackCached("overflow", builder("overflow"));
		getRecallPackCached("k0", builder("k0"));
		getRecallPackCached("overflow", builder("overflow"));
		expect(builds.get("k0")).toBe(1);
		expect(builds.get("overflow")).toBe(1);
		getRecallPackCached("k1", builder("k1"));
		expect(builds.get("k1")).toBe(2);
	});
});
