/**
 * Cached recall packs: `buildRecallPack` is pure over injected sources, so a
 * pack for one `{graphId, nodeId, phase, kind?}` can be reused until it is
 * invalidated. The pre-`kind` contract is preserved: `{graphId, nodeId,
 * phase}` keys (no `kind`), an optional caller-supplied `version` as the
 * third argument (any change, up or down, rebuilds), and
 * `invalidateRecallCaches(graphId)` dropping every entry for that graph.
 * A stale-version entry is never served.
 */
import { buildRecallPack, type RecallPack, type RecallPhase, type RecallSources } from "./loop-recall.ts";

/** Identity of one cached pack, or an opaque string key chosen by the caller. `kind` is optional for pre-`kind` callers. */
export type RecallCacheKey = string | { graphId: string; nodeId: string; phase: RecallPhase; kind?: string };

interface Entry {
	pack: RecallPack;
	key: string;
	graphId: string | undefined;
	nodeId: string | undefined;
	phase: RecallPhase | undefined;
	globalVersion: number;
	graphVersion: number | undefined;
	callerVersion: number | undefined;
}

let globalVersion = 0;
let generation = 0;
const graphVersions = new Map<string, number>();
const cache = new Map<string, Entry>();
const opaqueKeys = new Set<string>();
const knownGraphIds = new Set<string>();

function keyOf(key: RecallCacheKey): string {
	return typeof key === "string" ? `s:${key}` : `o:${JSON.stringify(key.kind === undefined ? [key.graphId, key.nodeId, key.phase] : [key.graphId, key.nodeId, key.phase, key.kind])}`;
}

function graphVersionOf(graphId: string): number {
	return graphVersions.get(graphId) ?? 0;
}

/**
 * The pack for `key`, building and caching it on a miss. Accepts either a
 * builder callback (with an optional caller `version`: a changed version,
 * bumped or downgraded, rebuilds) or a `buildRecallPack` input carrying
 * `sources`. A builder that throws caches nothing. If invalidation happens
 * while the builder runs, its pack is returned but not cached, so a stale
 * entry cannot be resurrected.
 */
export function getRecallPackCached(key: RecallCacheKey, build: () => RecallPack, version?: number): RecallPack;
export function getRecallPackCached(input: { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources }, version?: number): RecallPack;
export function getRecallPackCached(
	keyOrInput: RecallCacheKey | { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources },
	buildOrVersion?: (() => RecallPack) | number,
	version?: number,
): RecallPack {
	const build = typeof buildOrVersion === "function" ? buildOrVersion : undefined;
	const callerVersion = typeof buildOrVersion === "number" ? buildOrVersion : version;
	const isObject = typeof keyOrInput !== "string";
	const graphId = isObject ? keyOrInput.graphId : undefined;
	if (isObject) knownGraphIds.add(graphId as string);
	else opaqueKeys.add(keyOrInput);
	const key = keyOf(keyOrInput);
	const startGeneration = generation;
	const startGlobal = globalVersion;
	const startGraphVersion = graphId === undefined ? undefined : graphVersionOf(graphId);
	const hit = cache.get(key);
	if (
		hit &&
		hit.globalVersion === startGlobal &&
		hit.callerVersion === callerVersion &&
		(graphId === undefined || hit.graphVersion === startGraphVersion)
	) {
		return hit.pack;
	}
	const pack = build ? build() : buildRecallPack(keyOrInput as { graphId: string; nodeId: string; phase: RecallPhase; kind: string; sources: RecallSources });
	if (generation === startGeneration) {
		cache.set(key, {
			pack,
			key,
			graphId,
			nodeId: isObject ? keyOrInput.nodeId : undefined,
			phase: isObject ? keyOrInput.phase : undefined,
			globalVersion: startGlobal,
			graphVersion: startGraphVersion,
			callerVersion,
		});
	}
	return pack;
}

/**
 * Drop cached packs. No argument: drop everything and bump the global
 * version. A string is a graphId: bump that graph's version and drop every
 * entry for it (plus an opaque-string entry keyed by the same string), so
 * other graphs keep their entries. An object drops that key's entry; a
 * pre-`kind` object (no `kind`) drops every kind for its
 * `{graphId, nodeId, phase}`. Invalidating an unknown graph/key is a no-op
 * for other entries.
 */
export function invalidateRecallCaches(key?: RecallCacheKey): void {
	generation += 1;
	if (key === undefined) {
		globalVersion += 1;
		graphVersions.clear();
		opaqueKeys.clear();
		knownGraphIds.clear();
		cache.clear();
		return;
	}
	if (typeof key === "string") {
		// A string used only as an opaque key invalidates just that entry; a
		// graphId (the preserved pre-kind meaning, winning a collision)
		// bumps only its graph and drops only its object entries. They never
		// evict each other.
		if (opaqueKeys.has(key) && !knownGraphIds.has(key)) {
			cache.delete(keyOf(key));
			return;
		}
		graphVersions.set(key, graphVersionOf(key) + 1);
		for (const entry of [...cache.values()]) {
			if (entry.graphId === key) cache.delete(entry.key);
		}
		return;
	}
	cache.delete(keyOf(key));
	if (key.kind === undefined) {
		for (const entry of [...cache.values()]) {
			if (entry.graphId === key.graphId && entry.nodeId === key.nodeId && entry.phase === key.phase) cache.delete(entry.key);
		}
	}
}
