/**
 * GSPL latency unit 2: recall-at-plan cache.
 *
 * Recall packs are cached per `(graphId, nodeId, phase)` at a caller-supplied
 * `version` (the graph's transition sequence). A version bump — a new
 * transition for the graph — makes the cached entry stale, so the next lookup
 * rebuilds. `invalidateRecallCaches(graphId)` drops every entry for one graph
 * and no other.
 *
 * The cache is hint-only: `builder` remains the truth. A hit returns the
 * cached pack without calling `builder`; a miss or stale entry calls it once
 * and caches the result. If `builder` throws, nothing is cached and the throw
 * propagates.
 */
import type { RecallPack, RecallPhase } from "./loop-recall.ts";

/** The cache key: which node/phase pack was built, in which graph. */
export interface RecallCacheKey {
	graphId: string;
	nodeId: string;
	phase: RecallPhase;
}

interface CacheEntry {
	graphId: string;
	version: number;
	pack: RecallPack;
}

const cache = new Map<string, CacheEntry>();

function cacheKey(key: RecallCacheKey): string {
	return `${key.graphId}${key.nodeId}${key.phase}`;
}

/**
 * Return the cached recall pack for `(graphId, nodeId, phase)` at `version`,
 * building and caching it via `builder` on a cold cache or a version bump.
 * Same key and version returns the cached pack without calling `builder`.
 */
export function getRecallPackCached(key: RecallCacheKey, builder: () => RecallPack, version: number): RecallPack {
	const entry = cache.get(cacheKey(key));
	if (entry !== undefined && entry.version === version) {
		return entry.pack;
	}
	const pack = builder();
	cache.set(cacheKey(key), { graphId: key.graphId, version, pack });
	return pack;
}

/** Drop every cached recall pack for `graphId`; other graphs are untouched. */
export function invalidateRecallCaches(graphId: string): void {
	for (const [entryKey, entry] of cache) {
		if (entry.graphId === graphId) {
			cache.delete(entryKey);
		}
	}
}
