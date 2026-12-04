/**
 * Idempotent FSM transition executor (Graph Engineering upgrade, unit 2).
 *
 * `createTransitionExecutor` returns a caller-owned `execute(key, fn)`
 * dedup guard for FSM transitions: the first call for a `key` (a
 * `graph/node/attempt` style string naming the transition attempt) runs
 * `fn`, stores its result, and returns it; every replay with the same key
 * returns the stored result without running `fn` again.
 *
 * Failure is never cached: if `fn` throws, the throw propagates to the
 * caller unchanged and nothing is stored, so a retry under the same key
 * runs `fn` again.
 *
 * Memory is bounded: at most `maxKeys` results are kept (default 1024
 * entries), and inserting past the bound evicts the oldest key first
 * (FIFO; a replay does not refresh a key's eviction order). The executor
 * never throws on its own — the only exception a caller sees is `fn`'s.
 *
 * Pure and per-instance: the store lives in the closure, with no I/O, no
 * module-level state, and no shared state between executors.
 */

import type { LaneFenceRefusal, LaneLeaseFenceDecision } from "./loop-admission.ts";

/** Options for `createTransitionExecutor`. */
export interface TransitionExecutorOptions {
	/** Maximum stored results before FIFO eviction; defaults to 1024. */
	maxKeys?: number;
}

/** An idempotent transition executor: `execute` dedups by key. */
export interface TransitionExecutor {
	/**
	 * Return the stored result for `key`, running `fn` and storing its
	 * result first only when `key` is not already stored.
	 */
	execute<T>(key: string, fn: () => T): T;
}

const DEFAULT_MAX_KEYS = 1024;

/**
 * Create an idempotent transition executor holding at most `maxKeys`
 * (default 1024) results, evicting oldest-first once the bound is passed.
 */
export function createTransitionExecutor(options?: TransitionExecutorOptions): TransitionExecutor {
	const maxKeys = options?.maxKeys ?? DEFAULT_MAX_KEYS;
	const capacity = Number.isFinite(maxKeys) ? Math.max(0, Math.floor(maxKeys)) : DEFAULT_MAX_KEYS;
	const results = new Map<string, unknown>();

	return {
		execute<T>(key: string, fn: () => T): T {
			if (results.has(key)) {
				return results.get(key) as T;
			}
			const result = fn();
			results.set(key, result);
			while (results.size > capacity) {
				const oldest = results.keys().next().value;
				if (oldest === undefined) {
					break;
				}
				results.delete(oldest);
			}
			return result;
		},
	};
}

// ---------------------------------------------------------------------------
// S4 lane lease fencing around the idempotency breaker (fenced)
// ---------------------------------------------------------------------------

/** The outcome of a fenced transition attempt: the stored value, or the typed fence refusal. */
export type FencedTransitionResult<T> = { ok: true; value: T } | { ok: false; refusal: LaneFenceRefusal };

/** A transition executor whose attempts are fenced by the lane lease before they run. */
export interface FencedTransitionExecutor {
	/**
	 * Run `fn` under the lane fence for `key`, deduplicating by `key` through the
	 * idempotency breaker.
	 *
	 * The fence is judged before dedup on every call: a refusal runs nothing,
	 * caches nothing and answers the typed refusal, so a retry under the same
	 * key with a fresh, live lease re-runs; a replay under a still-live lease
	 * answers the stored value without re-running `fn`. A failure of `fn`
	 * still throws unchanged and caches nothing.
	 */
	executeFenced<T>(key: string, fence: () => LaneLeaseFenceDecision, fn: () => T): FencedTransitionResult<T>;
}

/**
 * Create a fenced transition executor: the same idempotency breaker as
 * `createTransitionExecutor`, gated by the lane lease fence
 * (`laneLeaseFence` in `loop-admission.ts`) before any `fn` runs.
 */
export function createFencedTransitionExecutor(options?: TransitionExecutorOptions): FencedTransitionExecutor {
	const executor = createTransitionExecutor(options);

	return {
		executeFenced<T>(key: string, fence: () => LaneLeaseFenceDecision, fn: () => T): FencedTransitionResult<T> {
			const decision = fence();
			if (!decision.ok) {
				return { ok: false, refusal: decision.refusal };
			}
			return { ok: true, value: executor.execute(key, fn) };
		},
	};
}
