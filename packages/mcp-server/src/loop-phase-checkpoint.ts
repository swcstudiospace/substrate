/**
 * Phase-state checkpointing (Substrate 40 F21, SPE-51539): every graph loop transition snapshots the loop's state into the fabric, so any agent can resume any loop mid-phase.
 *
 * `session_checkpoint` is a worktree/git checkpoint and carries no loop state; the loop's state lives only as the graph's recorded `loop.transition` events, which a reader re-folds
 * in full each time (F7's `graph_state_as_of`, and `graph_replay`) and cannot once a graph passes one read's 500 rows. The delta is a persisted snapshot: after an accepted transition the
 * service folds the graph's transitions and writes one ledger note carrying the state of every node (the existing `loop-phase-snapshot.ts` serialisation, cursor = the highest transition
 * number reflected) and each node's phase. `graph_resume` reads the newest snapshot, applies only the transitions after its cursor, and says whether that tail is complete.
 *
 * The note carries no `graph_id` column (a second row per transition would halve the largest graph a graph reader can fold) and is found by its `snapshot_graph` payload pair. It is
 * written under a session of its own (`loop-snapshot:<graph>`), so it chains normally. A graph too large for one note's payload, or too long for one read, writes no snapshot (counted) and
 * resume falls back to the fold. Nothing is stored beyond ledger notes; no migration.
 *
 * Pure: the mode parse, the note and its parse, and the resume fold test without a service.
 */
import { createHash } from "node:crypto";
import { restoreSnapshot, SnapshotError, snapshotState } from "./loop-phase-snapshot.ts";
import type { AsOfEvent, NodeState, StateAsOf } from "./loop-state-as-of.ts";

export const LOOP_PHASE_SNAPSHOT_ACTION = "loop.phase_snapshot";
export const CHECKPOINT_MODES = ["off", "shadow", "enforce"] as const;
export type CheckpointMode = (typeof CHECKPOINT_MODES)[number];
/** The ledger's payload cap is 16 kB; a snapshot of more nodes than this would not fit one note. */
export const SNAPSHOT_MAX_NODES = 150;
export const RESUME_GAPS_MAX = 20;

/** `SUBSTRATE_LOOP_CHECKPOINT`: off unless `shadow` (counts, writes nothing) or `enforce` (case- and space-insensitive). */
export function parseCheckpointMode(raw: string | undefined): CheckpointMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

/** The session a graph's snapshot notes chain under. */
export function snapshotSession(graphId: string): string {
	const safe = `loop-snapshot:${graphId}`;
	return /^[A-Za-z0-9._:-]{1,200}$/.test(safe) ? safe : `loop-snapshot:${createHash("sha256").update(graphId).digest("hex").slice(0, 32)}`;
}

export interface SnapshotNote {
	summary: string;
	session_id: string;
	idempotency_key: string;
	payload: Record<string, unknown>;
}

/** The note for a folded state, or null when there is nothing to snapshot (no transition reflected) or it would not fit (more than `SNAPSHOT_MAX_NODES` nodes). */
export function buildSnapshotNote(graphId: string, folded: StateAsOf, sourceEventId: string, capturedAt: string): SnapshotNote | null {
	if (folded.through_seq === null || folded.nodes.length === 0 || folded.nodes.length > SNAPSHOT_MAX_NODES) return null;
	const state: Record<string, string> = {};
	const phases: Record<string, string> = {};
	for (const node of folded.nodes) {
		if (node.state !== null) state[node.node_id] = node.state;
		if (node.phase !== null) phases[node.node_id] = node.phase;
	}
	let snapshot: string;
	try {
		snapshot = snapshotState({ state, cursor: folded.through_seq, capturedAt });
	} catch (error) {
		if (error instanceof SnapshotError) return null;
		throw error;
	}
	const key = `lphase:${graphId}:${folded.through_seq}`;
	return {
		summary: `loop snapshot ${graphId} @${folded.through_seq}`,
		session_id: snapshotSession(graphId),
		idempotency_key: /^[A-Za-z0-9._:-]{8,128}$/.test(key) ? key : `lphase:${createHash("sha256").update(`${graphId}:${folded.through_seq}`).digest("hex").slice(0, 40)}`,
		payload: { action: LOOP_PHASE_SNAPSHOT_ACTION, snapshot_graph: graphId, snapshot, phases, through_seq: folded.through_seq, source_event_id: sourceEventId, node_count: folded.nodes.length },
	};
}

export interface ParsedSnapshot {
	state: Record<string, string>;
	phases: Record<string, string>;
	cursor: number;
	captured_at: string;
}

/** Reads a stored snapshot note back. A note that is not this graph's, has another action or does not restore is null: a reader falls back to the fold, never trusts it. */
export function parseSnapshotNote(payload: Record<string, unknown> | undefined, graphId: string): ParsedSnapshot | null {
	if (payload === undefined || payload.action !== LOOP_PHASE_SNAPSHOT_ACTION || payload.snapshot_graph !== graphId || typeof payload.snapshot !== "string") return null;
	let restored: ReturnType<typeof restoreSnapshot>;
	try {
		restored = restoreSnapshot(payload.snapshot);
	} catch (error) {
		if (error instanceof SnapshotError) return null;
		throw error;
	}
	let capturedAt = "";
	try {
		const raw: unknown = JSON.parse(payload.snapshot);
		if (raw !== null && typeof raw === "object" && "capturedAt" in raw && typeof raw.capturedAt === "string") capturedAt = raw.capturedAt;
	} catch {
		return null;
	}
	const phases: Record<string, string> = {};
	if (payload.phases !== null && typeof payload.phases === "object" && !Array.isArray(payload.phases)) {
		for (const [node, phase] of Object.entries(payload.phases)) if (typeof phase === "string" && node in restored.state) phases[node] = phase;
	}
	return { state: restored.state, phases, cursor: restored.cursor, captured_at: capturedAt };
}

export interface Resumed {
	nodes: NodeState[];
	through_seq: number;
	applied: number;
	gap_seqs: number[];
	complete: boolean;
}

/**
 * The state after applying the transitions past the snapshot's cursor, in transition order (the first of a duplicated number wins). `complete` is false when the tail is not the
 * unbroken run cursor+1, cursor+2, …: a missing number means the state may be partial, and the reply says so rather than guessing.
 */
export function resumeFrom(snapshot: ParsedSnapshot, tail: readonly AsOfEvent[]): Resumed {
	const state = new Map<string, string | null>(Object.entries(snapshot.state));
	const phases = new Map<string, string | null>(Object.entries(snapshot.phases));
	const bySeq = new Map<number, AsOfEvent>();
	for (const event of tail) if (event.seq > snapshot.cursor && !bySeq.has(event.seq)) bySeq.set(event.seq, event);
	const seqs = [...bySeq.keys()].sort((a, b) => a - b);
	const gaps: number[] = [];
	let expected = snapshot.cursor + 1;
	for (const seq of seqs) {
		for (; expected < seq && gaps.length < RESUME_GAPS_MAX; expected++) gaps.push(expected);
		expected = seq + 1;
		const event = bySeq.get(seq) as AsOfEvent;
		state.set(event.node_id, event.to_state);
		phases.set(event.node_id, event.phase ?? phases.get(event.node_id) ?? null);
	}
	const nodes = [...new Set([...state.keys(), ...phases.keys()])].sort().map((node_id) => ({ node_id, state: state.get(node_id) ?? null, phase: phases.get(node_id) ?? null }));
	return { nodes, through_seq: seqs.length === 0 ? snapshot.cursor : (seqs[seqs.length - 1] as number), applied: seqs.length, gap_seqs: gaps, complete: gaps.length === 0 };
}
