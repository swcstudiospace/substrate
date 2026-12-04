/**
 * GSPL loop replay (Phase 7, unit 6): snapshot-accelerated replay.
 *
 * Replay from a snapshot plus the tail events after it, instead of re-folding
 * the whole stream. Same semantics as `replayGraph` in loop-replay.ts: tail
 * events are folded in seq order with first-wins on duplicate seq, and
 * application stops before the first missing seq after the snapshot — state
 * past a gap is never applied into torn state. `gaps` carries the snapshot's
 * gaps forward and adds every seq missing from the tail in
 * [snapshot.lastSeq + 1 .. maxTail], so snapshot-at-k + tail equals a full
 * replay of the concatenated stream.
 *
 * A snapshot is a deep copy of the replay state it was taken from, frozen
 * along with its nested `nodeState` and `gaps`: mutating the source state, a
 * state returned from `replayFromSnapshot`, or the snapshot itself (which
 * throws in strict mode) never corrupts the snapshot. The fold never mutates
 * the snapshot either; `replayFromSnapshot` works on fresh copies.
 */

import { replayFindings, type ReplayEvent, type ReplayFinding, type ReplayState } from "./loop-replay.ts";

/** An immutable, deep-copied checkpoint of a replay state. */
export interface ReplaySnapshot {
	/** Latest state per node at snapshot time. */
	nodeState: Record<string, string>;
	/** Seq of the last applied event; -1 when nothing was applied. */
	lastSeq: number;
	/** Missing seqs recorded up to the snapshot, ascending. */
	gaps: number[];
}

/**
 * Checkpoint a replay state: deep-copies `nodeState` and `gaps` and freezes
 * the result, so later mutation of `state` (or of the snapshot's own
 * properties) cannot corrupt either side.
 */
export function takeSnapshot(state: ReplayState): ReplaySnapshot {
	const snapshot: ReplaySnapshot = {
		nodeState: { ...state.nodeState },
		lastSeq: state.lastSeq,
		gaps: [...state.gaps],
	};
	Object.freeze(snapshot.nodeState);
	Object.freeze(snapshot.gaps);
	Object.freeze(snapshot);
	return snapshot;
}

/**
 * Fold only the events after `snapshot` into a fresh replay state.
 *
 * Tail events fold under exactly `replayGraph`'s rules, continued from the
 * snapshot position: sorted by seq (input is not mutated), first-wins on
 * duplicate seq, events at or before `snapshot.lastSeq` are already applied
 * and skipped, and application stops before the first seq after
 * `snapshot.lastSeq` that is missing — the contiguous prefix only. `gaps`
 * is the snapshot's gaps plus every seq missing from the tail in
 * [snapshot.lastSeq + 1 .. maxTail] (seqs the tail supplies are removed from
 * the carried gaps), ascending and de-duplicated. `eventsApplied` is the
 * snapshot's contiguous applied count (`snapshot.lastSeq + 1`, since the
 * prefix had no gaps at or before `lastSeq`) plus the tail events applied.
 * An empty tail yields a deep copy of the snapshot.
 */
export function replayFromSnapshot(snapshot: ReplaySnapshot, tailEvents: ReadonlyArray<ReplayEvent>): ReplayState {
	const sorted = [...tailEvents].sort((a, b) => a.seq - b.seq);
	const seen = new Set<number>();
	const unique: ReplayEvent[] = [];
	for (const event of sorted) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		unique.push(event);
	}

	const lastTail = unique[unique.length - 1];
	const maxTail = lastTail === undefined ? -1 : lastTail.seq;
	const gapSet = new Set<number>(snapshot.gaps);
	for (let seq = snapshot.lastSeq + 1; seq <= maxTail; seq++) {
		if (!seen.has(seq)) gapSet.add(seq);
	}
	for (const seq of seen) gapSet.delete(seq);
	const gaps = [...gapSet].sort((a, b) => a - b);

	const nodeState: Record<string, string> = { ...snapshot.nodeState };
	let lastSeq = snapshot.lastSeq;
	let eventsApplied = snapshot.lastSeq + 1;
	for (const event of unique) {
		if (event.seq <= snapshot.lastSeq) continue; // already applied before the snapshot.
		if (event.seq !== lastSeq + 1) break; // gap: stop at the contiguous prefix.
		nodeState[event.nodeId] = event.toState;
		lastSeq = event.seq;
		eventsApplied++;
	}
	return { nodeState, lastSeq, gaps, eventsApplied };
}

/**
 * Brief (replay-fast) path findings: fold only the tail after `snapshot` and
 * file every discrepancy as a severity-one finding — the same diff/finding
 * shape the scheduled full replay (`scheduledReplayFindings`) produces for
 * the same discrepancy. Fail-open with one log line on malformed input, as
 * {@link replayFindings}.
 */
export function briefReplayFindings(
	graphId: string,
	snapshot: ReplaySnapshot,
	tailEvents: ReadonlyArray<ReplayEvent>,
	fsmTruth: Record<string, string>,
): ReplayFinding[] {
	try {
		return replayFindings(graphId, replayFromSnapshot(snapshot, tailEvents), fsmTruth);
	} catch (error) {
		process.stderr.write(`brief replay for graph ${graphId}: ${error instanceof Error ? error.message : String(error)}`);
		return [];
	}
}
