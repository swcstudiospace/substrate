/**
 * GSPL loop hotstate cache (Phase 4, unit U1): per-graph frontier hints with
 * event invalidation, plus gate/HTIL pending and presence hints, plus the S5
 * steering-directive fast path folded onto the durable record.
 *
 * Every entry is a hint plus its age: the frontier is `{ frontier, computedAtMs }`,
 * gate/presence entries are `{ value, setAtMs }`. A hint never replaces the
 * durable read — readers fall back to computing when a hint is missing or
 * stale. TTLs are always caller-passed `ttlMs` params; there are no hidden
 * defaults. A corrupt (non-JSON) entry reads as a miss, never throws.
 *
 * The cache surface is a minimal `CacheLike` (get/set with TTL/del) matching
 * `cache.ts` style, so production can back it with Dragonfly and tests with a
 * fake. Cache errors propagate: callers that cannot afford a throw should
 * wrap the helpers — except the steering fast path below, which is fail-open
 * by design: a cache or generation-probe failure falls back to the durable
 * record and never fails the read.
 *
 * S5 steering fast path (5.2): the directives themselves live only in the
 * durable record, reached through the injected, read-only
 * `SteeringDirectiveSource`. This module never writes that record — it has
 * no write method to call — so there is exactly one authority. The cache
 * entry is a session-local view stamped with the durable generation it was
 * loaded at; a generation bump makes the next read miss and reload, and
 * with the fast path disabled (`enabled: false` or a null cache) every read
 * goes straight to the durable record with identical output.
 */
import type { Frontier } from "../../graph/src/frontier.ts";
import { isRecord } from "./corpus/validate.ts";

/** The minimal cache surface hotstate needs. `set` takes `ttlSeconds`, as `cache.ts` does. */
export interface CacheLike {
	get(key: string): Promise<string | null>;
	set(key: string, value: string, ttlSeconds: number): Promise<void>;
	del(key: string): Promise<unknown>;
}

/** What `cacheFrontier` stores under `frontierCacheKey(graphId)`. */
export interface FrontierCacheEntry {
	frontier: Frontier;
	computedAtMs: number;
}

/** What `readFrontierCache` answers. A miss is `{ frontier: null, ageMs: Infinity, stale: true }`. */
export interface FrontierCacheRead {
	frontier: Frontier | null;
	ageMs: number;
	stale: boolean;
}

/** A gate/presence hint as stored: the caller's value and when it was set. */
export interface Hint<T> {
	value: T;
	setAtMs: number;
}

/** A gate/presence hint as read back, with its age at the caller's `nowMs`. */
export interface HintRead<T> {
	value: T;
	setAtMs: number;
	ageMs: number;
}

/** The only thing `onLoopTransition` needs from an event: which graph it names. */
export interface LoopTransitionGraphEvent {
	readonly graph_id?: string | null;
}

/** `loop:frontier:<graphId>` — the per-graph frontier hint key. */
export function frontierCacheKey(graphId: string): string {
	return `loop:frontier:${graphId}`;
}

/** `loop:gate:<graphId>:<nodeId>` — the gate/HTIL pending key for one node. */
export function gatePendingKey(graphId: string, nodeId: string): string {
	return `loop:gate:${graphId}:${nodeId}`;
}

/** `loop:presence:<sessionId>` — the presence key for one session. */
export function presenceKey(sessionId: string): string {
	return `loop:presence:${sessionId}`;
}

/** `ttlMs` as whole seconds for `CacheLike.set`. Throws on a non-positive or non-finite TTL: the caller must pass a real TTL. */
function ttlSecondsFor(ttlMs: number): number {
	if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
		throw new RangeError(`ttlMs must be a positive finite number, got ${ttlMs}`);
	}
	return Math.max(1, Math.ceil(ttlMs / 1000));
}

/** True for a stored frontier value matching the `Frontier` shape. */
function isFrontier(value: unknown): value is Frontier {
	return (
		isRecord(value) &&
		Array.isArray(value.ready) &&
		value.ready.every((node) => typeof node === "string") &&
		Array.isArray(value.terminal) &&
		value.terminal.every((node) => typeof node === "string") &&
		Array.isArray(value.blocked) &&
		value.blocked.every(
			(entry) =>
				isRecord(entry) &&
				typeof entry.node === "string" &&
				Array.isArray(entry.blockers) &&
				entry.blockers.every(
					(blocker) =>
						isRecord(blocker) &&
						typeof blocker.node === "string" &&
						(blocker.state === null || typeof blocker.state === "string") &&
						typeof blocker.ageMs === "number",
				),
		)
	);
}

/** True for a stored hint envelope: a record whose `setAtMs` is a number. The `value` payload is the caller's `T`, unchecked. */
function isHint<T>(value: unknown): value is Hint<T> {
	return isRecord(value) && typeof value.setAtMs === "number";
}

/** Parse a stored envelope to `unknown`; null and unparseable entries both read as a miss (null). */
function parseEntry(raw: string | null): unknown {
	if (raw === null) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

/**
 * Store the frontier hint for one graph at `nowMs`, living `ttlMs` in the
 * cache. Replaces any previous entry. The durable frontier is unchanged —
 * this only memoizes a computed snapshot.
 */
export async function cacheFrontier(cache: CacheLike, graphId: string, frontier: Frontier, ttlMs: number, nowMs: number = Date.now()): Promise<void> {
	const entry: FrontierCacheEntry = { frontier, computedAtMs: nowMs };
	await cache.set(frontierCacheKey(graphId), JSON.stringify(entry), ttlSecondsFor(ttlMs));
}

/** Delete the frontier hint for one graph. The loop.transition fanout hook calls this per transition. */
export async function frontierInvalidator(cache: CacheLike, graphId: string): Promise<void> {
	await cache.del(frontierCacheKey(graphId));
}

/**
 * Event-bus fanout hook: invalidate the frontier hint for the graph a
 * `loop.transition` event names. A null/blank graph id invalidates nothing.
 */
export async function onLoopTransition(cache: CacheLike, event: LoopTransitionGraphEvent): Promise<void> {
	if (!event?.graph_id) return;
	await frontierInvalidator(cache, event.graph_id);
}

/**
 * Read the frontier hint for one graph at `nowMs`. Stale means the hint is older
 * than `maxStaleMs` (`age > maxStaleMs`); a miss (no entry, expired entry, or a
 * corrupt envelope) answers `stale: true` with a null frontier. Age is clamped
 * at 0, so a `nowMs` behind `computedAtMs` reads as fresh, never negative.
 */
export async function readFrontierCache(cache: CacheLike, graphId: string, nowMs: number, maxStaleMs: number): Promise<FrontierCacheRead> {
	if (!Number.isFinite(maxStaleMs) || maxStaleMs < 0) {
		throw new RangeError(`maxStaleMs must be a non-negative finite number, got ${maxStaleMs}`);
	}
	const entry = parseEntry(await cache.get(frontierCacheKey(graphId)));
	if (!isRecord(entry) || typeof entry.computedAtMs !== "number" || !isFrontier(entry.frontier)) {
		return { frontier: null, ageMs: Number.POSITIVE_INFINITY, stale: true };
	}
	const ageMs = Math.max(0, nowMs - entry.computedAtMs);
	return { frontier: entry.frontier, ageMs, stale: ageMs > maxStaleMs };
}

/** Store a gate/HTIL pending hint for one node, living `ttlMs` at `nowMs`. */
export async function setGatePending<T>(cache: CacheLike, graphId: string, nodeId: string, value: T, ttlMs: number, nowMs: number = Date.now()): Promise<void> {
	const entry: Hint<T> = { value, setAtMs: nowMs };
	await cache.set(gatePendingKey(graphId, nodeId), JSON.stringify(entry), ttlSecondsFor(ttlMs));
}

/** Read the gate/HTIL pending hint for one node at `nowMs`; null on a miss. */
export async function readGatePending<T>(cache: CacheLike, graphId: string, nodeId: string, nowMs: number): Promise<HintRead<T> | null> {
	const entry = parseEntry(await cache.get(gatePendingKey(graphId, nodeId)));
	if (!isHint<T>(entry)) return null;
	return { value: entry.value, setAtMs: entry.setAtMs, ageMs: Math.max(0, nowMs - entry.setAtMs) };
}

/** Store a presence hint for one session, living `ttlMs` at `nowMs`. */
export async function setPresence<T>(cache: CacheLike, sessionId: string, value: T, ttlMs: number, nowMs: number = Date.now()): Promise<void> {
	const entry: Hint<T> = { value, setAtMs: nowMs };
	await cache.set(presenceKey(sessionId), JSON.stringify(entry), ttlSecondsFor(ttlMs));
}

/** Read the presence hint for one session at `nowMs`; null on a miss. */
export async function readPresence<T>(cache: CacheLike, sessionId: string, nowMs: number): Promise<HintRead<T> | null> {
	const entry = parseEntry(await cache.get(presenceKey(sessionId)));
	if (!isHint<T>(entry)) return null;
	return { value: entry.value, setAtMs: entry.setAtMs, ageMs: Math.max(0, nowMs - entry.setAtMs) };
}

/** Presence heartbeat: re-store the hint with a fresh TTL and `setAtMs` at `nowMs`. */
export async function refreshPresence<T>(cache: CacheLike, sessionId: string, value: T, ttlMs: number, nowMs: number = Date.now()): Promise<void> {
	await setPresence(cache, sessionId, value, ttlMs, nowMs);
}

/**
 * The injected directive source (S5 5.2). This is the durable model as seen
 * from the fast path: a read-only view of the one authority. The interface
 * deliberately has no write method — queueing, acknowledging and every
 * other mutation stay with the durable record's owner, so the cache cannot
 * become a second authority. `generation(sessionId)` is the cheap probe the
 * fast path checks before trusting a cached view; `loadDirectives` returns
 * the session's directives, in durable order, from the record alone.
 *
 * The loop-steering module (Lane S5Directives) was retired (F1-R) and its
 * directive model folded into `planning/steering.ts`, so this module folds
 * against this interface only and does not import any steering implementation. `T` is the caller's directive payload (e.g.
 * `SteeringDirective` or `LoopSteeringDirective` from `planning/steering.ts`),
 * stored unchecked, like every other hint envelope in this file.
 */
export interface SteeringDirectiveSource<T> {
	generation(sessionId: string): Promise<number>;
	loadDirectives(sessionId: string): Promise<readonly T[]>;
}

/** What the steering fast path stores under `steeringCacheKey(sessionId)`. */
export interface SteeringDirectiveCacheEntry<T> {
	directives: readonly T[];
	generation: number;
	computedAtMs: number;
}

/** Fast-path configuration. `enabled: false` (or a null cache) means every read goes to the durable record alone. */
export interface SteeringFastPathOptions {
	readonly enabled?: boolean;
}

/** `loop:steering:<sessionId>` — the session-local steering directive view key. */
export function steeringCacheKey(sessionId: string): string {
	return `loop:steering:${sessionId}`;
}

/** True for a stored steering view: directives array, numeric generation and computed time. Payloads are unchecked. */
function isSteeringDirectiveEntry<T>(value: unknown): value is SteeringDirectiveCacheEntry<T> {
	return (
		isRecord(value) &&
		Array.isArray(value.directives) &&
		typeof value.generation === "number" &&
		typeof value.computedAtMs === "number"
	);
}

/**
 * Delete the cached steering directive view for one session. Fail-open: a
 * cache failure is swallowed, because the generation check on the next read
 * still invalidates a stale view. The durable record is never touched.
 */
export async function invalidateSteeringDirectives(cache: CacheLike | null, sessionId: string): Promise<void> {
	if (cache === null) return;
	try {
		await cache.del(steeringCacheKey(sessionId));
	} catch {
		// Fail-open: a stale view is still caught by its generation stamp.
	}
}

/**
 * Read a session's steering directives through the generation-invalidated
 * fast path, folded onto the durable record.
 *
 * - Cache-on (`enabled` not false, cache non-null): the durable generation
 *   is probed first. A cached view stamped with that generation is served
 *   without loading the directives; any other state (miss, corrupt entry,
 *   generation bump) loads the directives from the durable record alone and
 *   re-caches them under the probed generation. The cache is only ever
 *   written with a copy of what the durable record just returned — it is
 *   never written to the durable side.
 * - Cache-off (`enabled: false` or a null cache): the cache is not read or
 *   written and the generation is not probed; the answer is the durable
 *   record alone, identical to the cache-on answer for the same record.
 * - Fail-open everywhere: a cache get/set failure, a corrupt entry, or a
 *   generation-probe failure all fall back to the durable record. A
 *   durable-load failure propagates — there is no other authority to
 *   answer from.
 */
export async function readSteeringDirectives<T>(
	cache: CacheLike | null,
	source: SteeringDirectiveSource<T>,
	sessionId: string,
	ttlMs: number,
	nowMs: number = Date.now(),
	options: SteeringFastPathOptions = {},
): Promise<readonly T[]> {
	if (options.enabled === false || cache === null) {
		return source.loadDirectives(sessionId);
	}
	let generation: number;
	try {
		generation = await source.generation(sessionId);
	} catch {
		return source.loadDirectives(sessionId);
	}
	try {
		const entry = parseEntry(await cache.get(steeringCacheKey(sessionId)));
		if (isSteeringDirectiveEntry<T>(entry) && entry.generation === generation) {
			return entry.directives;
		}
	} catch {
		// Fail-open: fall through to the durable load below.
	}
	const directives = await source.loadDirectives(sessionId);
	const ttlSeconds = ttlSecondsFor(ttlMs);
	try {
		const entry: SteeringDirectiveCacheEntry<T> = {
			directives,
			generation,
			computedAtMs: nowMs,
		};
		await cache.set(steeringCacheKey(sessionId), JSON.stringify(entry), ttlSeconds);
	} catch {
		// Fail-open: the durable answer above is still the answer.
	}
	return directives;
}
