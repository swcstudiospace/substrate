/**
 * Deterministic canary gating for loop feature flags.
 *
 * `canaryGate` hashes a stable key into a bucket in 0..99 (FNV-1a 32-bit,
 * modulo 100) and turns the key on when its bucket is below `pct`, so the
 * same key always makes the same decision for a given percentage and a
 * slightly larger percentage never turns off a key that was on. `pct` is
 * clamped to 0..100 (a non-finite `pct` counts as 0): 0% is all off and
 * 100% is all on. `canarySplit` partitions a key list that way, with both
 * sides sorted. Pure: no I/O, no mutation of the input.
 */

/** FNV-1a 32-bit hash of `key`, as an unsigned 32-bit integer. */
function hashKey(key: string): number {
	let hash = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		hash ^= key.charCodeAt(i);
		hash = Math.imul(hash, 0x01000193);
	}
	return hash >>> 0;
}

/** `pct` clamped to 0..100; non-finite counts as 0. */
function clampPct(pct: number): number {
	if (!Number.isFinite(pct)) return 0;
	return Math.min(100, Math.max(0, pct));
}

/**
 * Whether `key` is in the canary at `pct` percent: true exactly when the
 * key's stable bucket (its FNV-1a hash modulo 100) is below `pct`. The same
 * key and percentage always agree, so the decision is stable across calls
 * and processes. Pure: no I/O.
 */
export function canaryGate(key: string, pct: number): boolean {
	return hashKey(key) % 100 < clampPct(pct);
}

/** The canary split of `keys`: the keys on at `pct` and the rest, both sorted. */
export interface CanarySplit {
	on: string[];
	off: string[];
}

/**
 * Partition `keys` by `canaryGate(key, pct)`, each side sorted ascending.
 * The input list is not mutated and duplicate entries are preserved.
 * Pure: no I/O.
 */
export function canarySplit(keys: readonly string[], pct: number): CanarySplit {
	const on: string[] = [];
	const off: string[] = [];
	for (const key of keys) (canaryGate(key, pct) ? on : off).push(key);
	on.sort();
	off.sort();
	return { on, off };
}
