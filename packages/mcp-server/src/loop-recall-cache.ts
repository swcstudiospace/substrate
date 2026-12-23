/**
 * Cache over `buildRecallPack`: a discuss/plan node consults its recall
 * pack once, and a retry or a neighbouring node with the same
 * `{ graphId, nodeId, phase, kind }` reuses the pack instead of calling
 * every injected source again. Restored because existing importers
 * (`getRecallPackCached` / `invalidateRecallCaches`) resolve against
 * this module; deleting it broke those call sites.
 */
import { buildRecallPack, type RecallPack, type RecallQuery, type RecallSources } from "./loop-recall.ts";

/** How long a cached recall pack lives by default. */
export const RECALL_PACK_CACHE_TTL_MS = 60_000;

const cache = new Map<string, { pack: RecallPack; expiresAt: number }>();

function cacheKey(query: RecallQuery): string {
	return JSON.stringify([query.graphId, query.nodeId, query.phase, query.kind]);
}

/**
 * The recall pack for a query, built once per cache entry. Accepts the
 * `buildRecallPack` input shape (`{ ...query, sources }`), a query plus
 * injected sources, or a query plus a loader returning the pack.
 */
export function getRecallPackCached(input: RecallQuery & { sources: RecallSources }, ttlMs?: number): RecallPack;
export function getRecallPackCached(query: RecallQuery, load: () => RecallPack, ttlMs?: number): RecallPack;
export function getRecallPackCached(query: RecallQuery, sources: RecallSources, ttlMs?: number): RecallPack;
export function getRecallPackCached(
	input: RecallQuery & { sources?: RecallSources },
	loadOrSources?: RecallSources | (() => RecallPack),
	ttlMs: number = RECALL_PACK_CACHE_TTL_MS,
): RecallPack {
	const key = cacheKey(input);
	const held = cache.get(key);
	if (held && held.expiresAt > Date.now()) return held.pack;
	const pack =
		typeof loadOrSources === "function"
			? loadOrSources()
			: buildRecallPack({ ...input, sources: loadOrSources ?? input.sources! });
	cache.set(key, { pack, expiresAt: Date.now() + ttlMs });
	return pack;
}

/** Drop every cached recall pack; the next lookup rebuilds from its sources. */
export function invalidateRecallCaches(): void {
	cache.clear();
}

/** Alias kept for callers that name the invalidation for one cache. */
export const invalidateRecallCache = invalidateRecallCaches;
