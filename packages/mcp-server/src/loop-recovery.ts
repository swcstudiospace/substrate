/**
 * GSPL loop failure recovery (Graph Engineering upgrade): `recoverFromFailure`
 * is pure orchestration over two injected effects.
 *
 * On a failure it dead-letters the failed record through `deps.apply`, then
 * builds a recall pack through `deps.buildPack` keyed to the failure, and
 * answers `{ recovered: true, deadLettered: true, recallPack, lesson }`
 * where `lesson` is the `{ kind, nodeId }` the next attempt learns from.
 *
 * Any throw from either dep is fail-open: the answer is `{ recovered: false }`
 * and the function never throws. If `apply` throws, `buildPack` is not
 * called. Deterministic: no timers, no I/O, no randomness — the result is a
 * pure function of `deps` and `failure`, so the same failure and the same
 * dep behaviour always yield the same result.
 */
import type { RecallPack } from "./loop-recall.ts";

/** A failed loop record, keyed to the node and failure kind that produced it. */
export interface RecoveryFailure {
	/** The failed record to dead-letter; passed to `apply` untouched. */
	record: unknown;
	/** The failure kind; keys the recall pack and the recovered lesson. */
	kind: string;
	/** The node that failed; keys the recall pack and the recovered lesson. */
	nodeId: string;
	/** The graph the failed node belongs to, when known. */
	graphId?: string;
}

/** The injected effects `recoverFromFailure` orchestrates. No I/O lives here. */
export interface RecoveryDeps {
	/** Dead-letters the failed record. Called exactly once, before `buildPack`. */
	apply: (record: unknown) => void;
	/** Builds the recall pack keyed to the failure. Called exactly once, after `apply`. */
	buildPack: (failure: RecoveryFailure) => RecallPack;
}

/** The lesson the next attempt carries for the failed node. */
export interface RecoveryLesson {
	kind: string;
	nodeId: string;
}

/**
 * What `recoverFromFailure` answers: recovered carries the dead-letter
 * marker, the recall pack and the lesson; a dep throw answers
 * `{ recovered: false }` and nothing else.
 */
export type RecoverFromFailureResult =
	| { recovered: true; deadLettered: true; recallPack: RecallPack; lesson: RecoveryLesson }
	| { recovered: false };

/**
 * Recover from one `failure`: dead-letter its record via `deps.apply`, build
 * the recall pack via `deps.buildPack`, and answer the lesson keyed to
 * `{ kind, nodeId }`. A throw from either dep fails open as
 * `{ recovered: false }`; this function never throws.
 */
export function recoverFromFailure(deps: RecoveryDeps, failure: RecoveryFailure): RecoverFromFailureResult {
	try {
		deps.apply(failure.record);
		const recallPack = deps.buildPack(failure);
		return { recovered: true, deadLettered: true, recallPack, lesson: { kind: failure.kind, nodeId: failure.nodeId } };
	} catch {
		return { recovered: false };
	}
}
