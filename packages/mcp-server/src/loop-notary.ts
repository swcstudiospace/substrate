/**
 * GSPL loop gate batching and anchoring (Phase 5, unit U1).
 *
 * Pure batching of loop transitions into gate-closed batches: a batch ends
 * at each transition whose phase is a gate pass (`verify` or `ship`, the
 * gate boundaries in `loop-event.ts`'s phase order) and contains every
 * transition since the previous gate. Transitions after the last gate form
 * an open batch that has not closed yet, so they are not returned — there
 * is no gate to name them by and no complete range to anchor.
 *
 * Each transition maps to one canonical leaf, a stable pipe-joined string
 * `graph_id|node_id|seq|phase|from_state|to_state|correlation_id|idempotency_key`,
 * so the same stream always yields the same batches (idempotent). The batch
 * root is the RFC 6962 Merkle root from `@substrate/ledger` — the same tree
 * `packages/ledger/src/merkle-proof.ts` proves inclusion over — over the
 * UTF-8 bytes of the canonical leaves sorted by `seq` (ties broken by the
 * leaf string itself, so the order is total and deterministic). Sorting
 * makes the root independent of the order leaves are presented in.
 *
 * `anchorRecord` is the record that WOULD be anchored via the existing memo
 * + heads path: it carries the graph, the closing gate, the seq range
 * (min/max) and the root hex. This module does no RPC and no submission —
 * anchoring stays with the existing anchor path, which consumes the record.
 *
 * Pure: no I/O, no clock, no randomness, no network.
 */
import { bytesToHex, merkleRoot } from "@substrate/ledger";
import type { LoopPhase, LoopTransitionEvent } from "./loop-event.ts";

/** A parsed transition event: the parser always sets `inferred`; an absent flag is treated as emitted. */
export type LoopTransition = LoopTransitionEvent & { inferred?: boolean };

/** The phases that close a batch: a `verify` or `ship` transition is a gate pass. */
export type GatePhase = Extract<LoopPhase, "verify" | "ship">;

/** The gate phases, in phase order. */
export const GATE_PHASES = ["verify", "ship"] as const satisfies readonly GatePhase[];

/** A gate-closed batch of transitions: every transition since the previous gate, ending at the gate. */
export interface GateBatch {
	/** The graph every transition in the batch names (the batch's first transition's `graph_id`). */
	graphId: string;
	/** The phase that closed the batch: the last transition's `phase`. */
	gate: GatePhase;
	/** The minimum `seq` in the batch. */
	startSeq: number;
	/** The maximum `seq` in the batch. */
	endSeq: number;
	/** The canonical leaf strings, in input order. */
	records: string[];
}

/** The record that would be anchored via memo + heads for one gate batch. */
export interface LoopAnchorRecord {
	graphId: string;
	gate: GatePhase;
	startSeq: number;
	endSeq: number;
	rootHex: string;
}

function isGatePhase(phase: LoopPhase): phase is GatePhase {
	return phase === "verify" || phase === "ship";
}

/**
 * The canonical leaf for one transition: the stable pipe-joined string
 * `graph_id|node_id|seq|phase|from_state|to_state|correlation_id|idempotency_key`.
 */
export function canonicalLeaf(transition: LoopTransition): string {
	return [
		transition.graph_id,
		transition.node_id,
		String(transition.seq),
		transition.phase,
		transition.from_state,
		transition.to_state,
		transition.correlation_id,
		transition.idempotency_key,
	].join("|");
}

/** The position of `seq` in a canonical leaf. */
const LEAF_SEQ_FIELD = 2;

/**
 * Cut `transitions` (one graph's stream, in order) into gate-closed batches.
 * A batch ends at each `verify`/`ship` transition; the trailing transitions
 * after the last gate are an open batch and are not returned. Empty input
 * yields `[]`. The input is not mutated.
 */
export function batchGateTransitions(transitions: readonly LoopTransition[]): GateBatch[] {
	const batches: GateBatch[] = [];
	let current: LoopTransition[] = [];
	for (const transition of transitions) {
		current.push(transition);
		if (!isGatePhase(transition.phase)) continue;
		const seqs = current.map((entry) => entry.seq);
		batches.push({
			graphId: (current[0] as LoopTransition).graph_id,
			gate: transition.phase,
			startSeq: Math.min(...seqs),
			endSeq: Math.max(...seqs),
			records: current.map(canonicalLeaf),
		});
		current = [];
	}
	return batches;
}

/** The seq a canonical leaf carries, from its third pipe-joined field. */
function leafSeq(record: string): number {
	return Number(record.split("|")[LEAF_SEQ_FIELD]);
}

/**
 * The Merkle root hex of a batch: the RFC 6962 root (via `@substrate/ledger`)
 * over the UTF-8 bytes of the canonical leaves sorted by `seq`, ties broken
 * by the leaf string. Reordering the leaves does not change the root. An
 * empty batch throws.
 */
export function gateBatchRoot(batch: GateBatch): string {
	if (batch.records.length === 0) throw new Error("gateBatchRoot: empty batch (a batch always closes at a gate)");
	const leaves = [...batch.records]
		.sort((a, b) => leafSeq(a) - leafSeq(b) || (a < b ? -1 : a > b ? 1 : 0))
		.map((record) => new TextEncoder().encode(record));
	return bytesToHex(merkleRoot(leaves));
}

/**
 * The anchor record for one gate batch: `{ graphId, gate, startSeq, endSeq, rootHex }`.
 * This is the record that would be anchored via the existing memo + heads path;
 * submission itself stays with that path (no RPC here).
 */
export function anchorRecord(batch: GateBatch): LoopAnchorRecord {
	return {
		graphId: batch.graphId,
		gate: batch.gate,
		startSeq: batch.startSeq,
		endSeq: batch.endSeq,
		rootHex: gateBatchRoot(batch),
	};
}
