/**
 * Cached recall packs (restored public API): `buildRecallPack` is pure over
 * injected sources, so a pack for one `{graphId, nodeId, phase, kind}` can be
 * reused until `invalidateRecallCaches` bumps the version. A stale-version
 * entry is never served.
 */
import { buildRecallPack, type RecallPack, type RecallPhase, type RecallSources } from "./loop-recall.ts";

/** Identity of one cached pack, or an opaque string key chosen by the caller. */
export type RecallCacheKey = string | { graphId: string; nodeId: string; phase: RecallPhase; kind: string };

let version = 0;
const cache = new Map<string, { version: number; pack: RecallPack }>();

function keyOf(key: RecallCacheKey): string {
	return typeof key === "string" ? key : JSON.stringify([key.graphId, key.nodeId, key.phase, key.kind]);
}

/**
 * The pack for `key`, building and caching it on a miss. Accepts either a
 * builder callback or a `buildRecallPack` input carrying `sources`.
 */
export function getRecallPackCached(key: RecallCacheKey, build: () => RecallPack): RecallPack;
export function getRecallPackCached(input: { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources }): RecallPack;
export function getRecallPackCached(
	keyOrInput: RecallCacheKey | { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources },
	build?: () => RecallPack,
): RecallPack {
	const key = keyOf(keyOrInput);
	const hit = cache.get(key);
	if (hit && hit.version === version) return hit.pack;
	const pack = build ? build() : buildRecallPack(keyOrInput as { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources });
	cache.set(key, { version, pack });
	return pack;
}

/** Drop every cached pack (and bump the version, so no stale entry can be served), or only `key`'s entry. */
export function invalidateRecallCaches(key?: RecallCacheKey): void {
	if (key === undefined) {
		version += 1;
		cache.clear();
		return;
	}
	cache.delete(keyOf(key));
}
