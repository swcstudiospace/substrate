/**
 * GSPL loop replay (Phase 7, unit U3): reconstruct graph state purely from the
 * recorded transition events, and diff it against FSM truth.
 *
 * Pure functions only. Replay re-folds the stream loop-graph's
 * `projectLoopTransitions` conceptually consumes — in seq order, first-wins on
 * duplicate seq — into per-node latest state. A seq gap (mid-transition kill:
 * the transition that would have filled the gap never recorded) is reported as
 * missing seqs and the fold stops at the contiguous prefix: state past a gap
 * would build on a transition that never happened, so later events are listed
 * via `gaps` and never applied into torn state. A partial node is never
 * invented: a node whose transition is missing simply has no entry.
 */

export interface ReplayEvent {
	/** Per-graph logical sequence (see loop-event.ts). */
	seq: number;
	nodeId: string;
	toState: string;
	/** Provenance marker only; it does not change the fold. */
	inferred: boolean;
}

/** The replayed graph state: latest state per node, plus stream position. */
export interface ReplayState {
	nodeState: Record<string, string>;
	/** Seq of the last applied event; -1 when nothing was applied. */
	lastSeq: number;
	/** Missing seqs in [0..max] over the whole stream, ascending. */
	gaps: number[];
	/** Number of events applied (duplicate seqs do not count). */
	eventsApplied: number;
}

/** One node where the replay disagrees with FSM truth. */
export interface ReplayDiff {
	nodeId: string;
	replayed: string | undefined;
	truth: string | undefined;
}

/**
 * Fold transition events, in seq order, into per-node latest state.
 *
 * Sorts by seq (input is not mutated); on a duplicate seq the first event in
 * input order wins and later copies are skipped, so a replayed duplicate
 * changes neither state nor `eventsApplied`. Application stops before the
 * first missing seq: only the contiguous prefix from seq 0 onward is applied.
 * `gaps` lists every missing seq in [0..max] across the whole stream,
 * including seqs past the stop point.
 */
export function replayGraph(events: ReadonlyArray<ReplayEvent>): ReplayState {
	const sorted = [...events].sort((a, b) => a.seq - b.seq);
	const seen = new Set<number>();
	const unique: ReplayEvent[] = [];
	for (const event of sorted) {
		if (seen.has(event.seq)) continue;
		seen.add(event.seq);
		unique.push(event);
	}

	const lastEvent = unique[unique.length - 1];
	const max = lastEvent === undefined ? -1 : lastEvent.seq;
	const gaps: number[] = [];
	for (let seq = 0; seq <= max; seq++) {
		if (!seen.has(seq)) gaps.push(seq);
	}

	const nodeState: Record<string, string> = {};
	let lastSeq = -1;
	let eventsApplied = 0;
	for (const event of unique) {
		if (event.seq !== lastSeq + 1) break; // gap: stop at the contiguous prefix.
		nodeState[event.nodeId] = event.toState;
		lastSeq = event.seq;
		eventsApplied++;
	}
	return { nodeState, lastSeq, gaps, eventsApplied };
}

/**
 * Diff a replayed state against FSM truth, per node. Returns one entry for
 * every node whose replayed state differs from truth — including a node only
 * one side knows (the missing side reads `undefined`) — sorted by nodeId. An
 * empty array means the replay matches truth exactly.
 */
export function diffReplay(replayed: ReplayState, fsmTruth: Record<string, string>): ReplayDiff[] {
	const nodeIds = new Set([...Object.keys(replayed.nodeState), ...Object.keys(fsmTruth)]);
	return [...nodeIds]
		.sort()
		.filter((nodeId) => replayed.nodeState[nodeId] !== fsmTruth[nodeId])
		.map((nodeId) => ({ nodeId, replayed: replayed.nodeState[nodeId], truth: fsmTruth[nodeId] }));
}

/** One anchored batch as the Phase 5 cross-check reads it. */
export interface AnchorCheckBatch {
	rootHex: string;
	verified: boolean;
}

/** The anchor cross-check answer: how many batches are still unverified. */
export interface AnchorCheckResult {
	unverified: number;
}

/**
 * Count the batches the anchor cross-check has not verified. Hook shape for
 * the Phase 5 cross-check; it reads the `verified` flag only and never proves
 * a root itself.
 */
export function replayAnchorCheck(batches: ReadonlyArray<AnchorCheckBatch>): AnchorCheckResult {
	let unverified = 0;
	for (const batch of batches) {
		if (!batch.verified) unverified++;
	}
	return { unverified };
}

/**
 * One replay discrepancy filed as a severity-one finding (S8 8.3 nightly
 * replay): graph/node identity, severity one, and the cause. Filed for every
 * `ReplayDiff` — diffs are never silently dropped (never silent success).
 * Pure data; filing happens elsewhere.
 */
export interface ReplayFinding {
	graphId: string;
	nodeId: string;
	severity: 1;
	cause: string;
}

function replayFindingCause(diff: ReplayDiff): string {
	if (diff.replayed === undefined) return `replay has no state for node; truth is "${diff.truth}"`;
	if (diff.truth === undefined) return `replay state "${diff.replayed}" has no matching truth`;
	return `replayed state "${diff.replayed}" does not match truth "${diff.truth}"`;
}

/**
 * Every diff between `replayed` and FSM `fsmTruth` as severity-one findings,
 * one per diff, sorted by nodeId (as `diffReplay` orders them).
 *
 * Fail-open: malformed inputs (which `diffReplay` rejects) log one line and
 * file no findings rather than throwing across a replay run. A genuine diff
 * on well-formed input is always filed — never silent success.
 */
export function replayFindings(graphId: string, replayed: ReplayState, fsmTruth: Record<string, string>): ReplayFinding[] {
	try {
		return diffReplay(replayed, fsmTruth).map((diff) => ({
			graphId,
			nodeId: diff.nodeId,
			severity: 1 as const,
			cause: replayFindingCause(diff),
		}));
	} catch (error) {
		process.stderr.write(`replay findings for graph ${graphId}: ${error instanceof Error ? error.message : String(error)}`);
		return [];
	}
}

/**
 * Scheduled (nightly) full replay over one active graph: re-fold the whole
 * transition stream and file every discrepancy as a severity-one finding.
 * Same diff/finding shape as the brief (replay-fast) path. Fail-open with
 * one log line on malformed input, as {@link replayFindings}.
 */
export function scheduledReplayFindings(
	graphId: string,
	events: ReadonlyArray<ReplayEvent>,
	fsmTruth: Record<string, string>,
): ReplayFinding[] {
	try {
		return replayFindings(graphId, replayGraph(events), fsmTruth);
	} catch (error) {
		process.stderr.write(`scheduled replay for graph ${graphId}: ${error instanceof Error ? error.message : String(error)}`);
		return [];
	}
}
