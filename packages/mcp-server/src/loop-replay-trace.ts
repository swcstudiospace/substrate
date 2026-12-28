/**
 * Deterministic loop replay (Substrate 40 F29): a loop's life replayed step for step from its ledger, with the proof that makes the replay worth trusting.
 *
 * `loop-replay.ts` already folds transitions into a final state; this module is the forensic view of the same stream: every step in order with the state it produced, the
 * integrity findings a forensic reader needs (a seq gap, a duplicate seq, a step whose `from_state` is not the state the node was in, a transition the phase state machine does not allow),
 * and a digest of the replayed state so two replays can be compared byte for byte. The digest is over canonical JSON (nodes sorted), so it is a function of the events alone: replaying
 * the same events anywhere, any number of times, gives the same digest. That is the determinism claim, and it is tested as one.
 *
 * Pure: events in, replay out. The service reads the ledger and the checkpoint; the cross-check of a checkpoint against the replay lives here so it is testable without either.
 */
import { createHash } from "node:crypto";
import { envFlag } from "./env-flag.ts";
import { isLoopPhaseState, isValidTransition } from "./loop-phase-states.ts";

export interface ReplayInput {
	event_id: string | null;
	seq: number;
	node_id: string;
	phase: string;
	from_state: string;
	to_state: string;
	actor: string;
	wall_ts: string;
	evidence_refs: readonly string[];
}

export type Continuity = "first-seen" | "ok" | "from-mismatch";

export interface ReplayStep {
	/** Position among the applied steps, from 0. */
	index: number;
	seq: number;
	event_id: string | null;
	node_id: string;
	phase: string;
	from_state: string;
	to_state: string;
	actor: string;
	wall_ts: string;
	evidence_refs: string[];
	/** `first-seen`: the node's first step. `ok`: `from_state` is the state the node was in. `from-mismatch`: it is not (the stream skipped a step or lied). */
	continuity: Continuity;
	/** Whether the phase state machine allows `from_state` to `to_state`; null when either state is outside its vocabulary. */
	legal: boolean | null;
	/** Digest of the whole loop's state after this step. */
	state_digest: string;
}

export interface Finding {
	kind: "gap" | "duplicate" | "from-mismatch" | "illegal";
	seq: number;
	node_id: string | null;
	detail: string;
}

export interface Replay {
	steps: ReplayStep[];
	/** Latest state per node after the last applied step, node ids sorted. */
	state: Array<{ node_id: string; state: string }>;
	/** The state digest after the last applied step; the digest of the empty state when none. */
	digest: string;
	first_seq: number | null;
	through_seq: number | null;
	findings: Finding[];
	/** No gap, no duplicate, no mismatch and no illegal step: the stream is a clean, complete record from its first step. */
	clean: boolean;
}

export const digestOfState = (state: Record<string, string>): string =>
	createHash("sha256")
		.update(JSON.stringify(Object.keys(state).sort().map((node) => [node, state[node]])))
		.digest("hex");

/**
 * Replays the events in seq order. A duplicate seq keeps the first event in input order and is a finding. Steps are applied across a gap (a forensic reader needs to see what followed it)
 * and the gap is a finding, so `clean` is false; the replayed state past a gap is stated as such by that finding, never silently trusted.
 * `throughSeq` replays only events up to and including it (the loop as of that step).
 */
export function replayTrace(events: readonly ReplayInput[], options: { throughSeq?: number } = {}): Replay {
	const ordered = [...events].sort((a, b) => a.seq - b.seq);
	const findings: Finding[] = [];
	const unique: ReplayInput[] = [];
	const seen = new Set<number>();
	for (const event of ordered) {
		if (options.throughSeq !== undefined && event.seq > options.throughSeq) continue;
		if (seen.has(event.seq)) {
			findings.push({ kind: "duplicate", seq: event.seq, node_id: event.node_id, detail: `seq ${event.seq} appears more than once; the first was applied` });
			continue;
		}
		seen.add(event.seq);
		unique.push(event);
	}
	const state: Record<string, string> = {};
	const steps: ReplayStep[] = [];
	let previous: number | null = null;
	for (const event of unique) {
		if (previous !== null && event.seq > previous + 1) findings.push({ kind: "gap", seq: previous + 1, node_id: null, detail: `seq ${previous + 1}${event.seq - 1 > previous + 1 ? ` to ${event.seq - 1}` : ""} missing before seq ${event.seq}` });
		previous = event.seq;
		const before = state[event.node_id];
		const continuity: Continuity = before === undefined ? "first-seen" : before === event.from_state ? "ok" : "from-mismatch";
		if (continuity === "from-mismatch") findings.push({ kind: "from-mismatch", seq: event.seq, node_id: event.node_id, detail: `${event.node_id} was ${before} but the step says it moved from ${event.from_state}` });
		const legal = isLoopPhaseState(event.from_state) && isLoopPhaseState(event.to_state) ? isValidTransition(event.from_state, event.to_state) : null;
		if (legal === false) findings.push({ kind: "illegal", seq: event.seq, node_id: event.node_id, detail: `${event.from_state} to ${event.to_state} is not an allowed phase transition` });
		state[event.node_id] = event.to_state;
		steps.push({ index: steps.length, seq: event.seq, event_id: event.event_id, node_id: event.node_id, phase: event.phase, from_state: event.from_state, to_state: event.to_state, actor: event.actor, wall_ts: event.wall_ts, evidence_refs: [...event.evidence_refs], continuity, legal, state_digest: digestOfState(state) });
	}
	const first = unique[0];
	const last = unique[unique.length - 1];
	findings.sort((a, b) => a.seq - b.seq || a.kind.localeCompare(b.kind));
	return { steps, state: Object.keys(state).sort().map((node_id) => ({ node_id, state: state[node_id] as string })), digest: digestOfState(state), first_seq: first === undefined ? null : first.seq, through_seq: last === undefined ? null : last.seq, findings, clean: findings.length === 0 };
}

export interface CheckpointCheck {
	/** The checkpoint's own position. */
	through_seq: number;
	/** Whether the replay's state at that position equals the checkpoint's state. */
	matches: boolean;
	/** Nodes where they differ (`replayed` or `checkpoint` is null when only one side knows the node), at most 20. */
	differing: Array<{ node_id: string; replayed: string | null; checkpoint: string | null }>;
}

/** Cross-checks a stored checkpoint (a node-to-state map taken at `cursor`) against the replay as of the same seq: a checkpoint that disagrees with the ledger is the finding. */
export function checkCheckpoint(events: readonly ReplayInput[], checkpoint: { state: Record<string, string>; cursor: number }): CheckpointCheck {
	const replayed = replayTrace(events, { throughSeq: checkpoint.cursor });
	const mine = Object.fromEntries(replayed.state.map((node) => [node.node_id, node.state]));
	const differing: CheckpointCheck["differing"] = [];
	for (const node of [...new Set([...Object.keys(mine), ...Object.keys(checkpoint.state)])].sort()) {
		const a = mine[node] ?? null;
		const b = checkpoint.state[node] ?? null;
		if (a !== b) differing.push({ node_id: node, replayed: a, checkpoint: b });
	}
	return { through_seq: checkpoint.cursor, matches: differing.length === 0, differing: differing.slice(0, 20) };
}

/** `SUBSTRATE_LOOP_REPLAY`: on for `1`, `true`, `yes` or `on` (any case); off otherwise. */
export function loopReplayFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export const REPLAY_PAGE_DEFAULT = 50;
export const REPLAY_PAGE_MAX = 200;
