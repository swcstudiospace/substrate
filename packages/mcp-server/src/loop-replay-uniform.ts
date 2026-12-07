/**
 * Uniform replay (FSM Program SB-8, SPE-45229): any project's graph
 * replays from the ledger through the one fold.
 *
 * The fold is not new — `loop-replay.ts` has always folded a graph's
 * envelope transitions in seq order and diffed the result against
 * truth. What was missing is uniformity and a surface: a graph's
 * ledger rows carry more than the substrate envelope. They carry F1
 * contract events from the sibling projects' tables (Swarm's
 * lifecycle and workbook tables, Realm's machine table, Ultrathink's
 * contract emission), and they carry tee markers — transitions the
 * Swarm tee evidenced without their F1 fields (SB-5's finding).
 * This module classifies a graph's rows into streams, folds every
 * stream through the same `replayGraph`, and compares the envelope
 * fold against the recorded projection's frontier.
 *
 * The rules that keep the answer honest:
 *
 *   - One fold, every stream; the seq spaces (envelope, `f1:<table>`)
 *     are never merged into one numbering (SB-5's rule).
 *   - The replay starts from the stored frame: the index's stored
 *     graph is the registration frame and the stream is the history
 *     folded over it, exactly as `projectLoopTransitions` takes the
 *     stored graph as its prior. A node the stream never transitions
 *     keeps its stored state on both sides, so the diff isolates the
 *     stream's fidelity.
 *   - The recorded side is the production computation —
 *     `projectWithDrift` + `toFrontierGraph` + `frontier` over the
 *     same events, the path `graph_frontier` serves — drift section
 *     included.
 *   - An F1 stream has no independent projection to compare against:
 *     its truth is the ledger's own latest state per entity
 *     (`truth: "ledger-latest"`), named as such.
 *   - A tee marker is counted and named, never folded: a transition
 *     whose fields were dropped cannot be replayed, and pretending
 *     otherwise would manufacture agreement.
 *   - The verdict vocabulary is `matches` / `differs` / `partial`:
 *     gaps or markers bound a fold to `partial` even when the
 *     applied prefix happens to agree, because the agreement was
 *     not proven end-to-end.
 */
import { frontier } from "../../graph/src/frontier.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";
import {
	type DriftSection,
	type LoopGraph,
	type LoopGraphDeps,
	projectWithDrift,
	toFrontierGraph,
	transitionEventsFromLedger,
} from "./loop-graph-query.ts";
import { diffReplay, type ReplayDiff, type ReplayEvent, replayGraph } from "./loop-replay.ts";

/** The replay verdict: proven agreement, named divergence, or a fold bounded by gaps/markers. */
export type ReplayVerdict = "matches" | "differs" | "partial";

/** Node-id sets per frontier class, sorted. */
export interface FrontierSets {
	ready: string[];
	blocked: string[];
	terminal: string[];
}

/** Per-class set difference between two frontier computations. */
export interface FrontierDiff {
	ready: { recorded_only: string[]; replayed_only: string[] };
	blocked: { recorded_only: string[]; replayed_only: string[] };
	terminal: { recorded_only: string[]; replayed_only: string[] };
	matches: boolean;
}

/** The envelope stream's replay: the fold, its frontier comparison, and its verdict. */
export interface EnvelopeReplay {
	/** Envelope transitions extracted from the rows. */
	events: number;
	/** Of those, the ones the parser marked inferred (legacy projection diffs, not FSM emissions). */
	inferred: number;
	/** Envelope rows the extractor refused (counted, never folded). */
	refused: number;
	/** Events the fold applied (the contiguous prefix). */
	applied: number;
	/** Seq of the last applied event; -1 when nothing was applied. */
	last_seq: number;
	/** Missing seqs in the stream, ascending. */
	gaps: number[];
	/** Per-node state differences, replayed vs recorded. */
	state_diff: ReplayDiff[];
	frontier: { recorded: FrontierSets; replayed: FrontierSets; diff: FrontierDiff };
	verdict: ReplayVerdict;
}

/** One F1 table's stream replay, diffed against the ledger's own latest states. */
export interface F1StreamReplay {
	table: string;
	events: number;
	/** F1 rows for this table that carried no foldable fields (counted, never folded). */
	refused: number;
	applied: number;
	last_seq: number;
	gaps: number[];
	/** The only truth an F1 stream has: the ledger's latest state per entity. */
	truth: "ledger-latest";
	state_diff: ReplayDiff[];
	verdict: ReplayVerdict;
}

/** The `graph_replay` answer: every stream's replay plus the scan's honesty counters. */
export interface UniformReplayResult {
	graph_id: string;
	verdict: ReplayVerdict;
	/** Total ledger rows examined. */
	rows: number;
	/** The envelope stream's replay; null when the graph has no envelope transitions. */
	envelope: EnvelopeReplay | null;
	/** Every F1 table's stream replay, table ascending. */
	f1_streams: F1StreamReplay[];
	/** Tee-evidenced transitions whose F1 fields were dropped: counted, never folded. */
	markers: number;
	/** Rows that are neither envelope, F1, nor markers (notes, HTIL, steering, …). */
	other_rows: number;
	/** The recorded projection's drift section; null when there is no envelope stream. */
	drift: DriftSection | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function stringOrNull(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

function intOrNull(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** The payload object of one ledger row, or null when the row carries none (the graph queries' rule, as in loop-trace.ts). */
function payloadOf(row: unknown): Record<string, unknown> | null {
	const record = asRecord(row);
	if (record === null) return null;
	if ("payload" in record) {
		const payload = asRecord(record.payload);
		if (payload !== null) return payload;
	}
	if (typeof record.graph_id === "string" && typeof record.node_id === "string") return record;
	return null;
}

/** The frontier's three classes as sorted node-id sets. */
function frontierSets(graph: LoopGraph, nowMs: number): FrontierSets {
	const result = frontier(toFrontierGraph(graph), nowMs);
	return {
		ready: [...result.ready].sort(),
		blocked: result.blocked.map((entry) => entry.node).sort(),
		terminal: [...result.terminal].sort(),
	};
}

function diffSets(recorded: string[], replayed: string[]): { recorded_only: string[]; replayed_only: string[] } {
	const replayedSet = new Set(replayed);
	const recordedSet = new Set(recorded);
	return {
		recorded_only: recorded.filter((id) => !replayedSet.has(id)),
		replayed_only: replayed.filter((id) => !recordedSet.has(id)),
	};
}

function diffFrontiers(recorded: FrontierSets, replayed: FrontierSets): FrontierDiff {
	const ready = diffSets(recorded.ready, replayed.ready);
	const blocked = diffSets(recorded.blocked, replayed.blocked);
	const terminal = diffSets(recorded.terminal, replayed.terminal);
	const matches = [ready, blocked, terminal].every((part) => part.recorded_only.length === 0 && part.replayed_only.length === 0);
	return { ready, blocked, terminal, matches };
}

/**
 * The verdict for one stream: diffs first, then the gaps and refused
 * rows that bound the fold (their transitions are unknown, so
 * agreement was not proven end-to-end), else agreement.
 */
function verdictFor(hasDiff: boolean, gaps: readonly number[], refused: number): ReplayVerdict {
	if (hasDiff) return "differs";
	if (gaps.length > 0 || refused > 0) return "partial";
	return "matches";
}

/** One extracted F1 candidate: a foldable event, or a refusal under its table. */
interface F1Candidate {
	table: string;
	event: ReplayEvent | null;
	/** The entity's ledger-order latest state, from this same row when foldable. */
	latest: { nodeId: string; toState: string } | null;
}

/** Classify one row as an F1 candidate, or null when the row is not F1-shaped. */
function f1Candidate(row: unknown): F1Candidate | null {
	const payload = payloadOf(row);
	if (payload === null) return null;
	if (payload.kind !== "transition" || typeof payload.table !== "string") return null;
	const table = payload.table;
	const entity = asRecord(payload.entity);
	const nodeId = entity === null ? null : stringOrNull(entity.id);
	const toState = stringOrNull(payload.to);
	const seq = intOrNull(payload.seq);
	if (nodeId === null || toState === null || seq === null || seq < 0) {
		return { table, event: null, latest: null };
	}
	return { table, event: { seq, nodeId, toState, inferred: false }, latest: { nodeId, toState } };
}

/** A tee marker: the Swarm tee's evidence of a transition, with the F1 fields dropped (SB-5). */
function isTeeMarker(row: unknown): boolean {
	const payload = payloadOf(row);
	if (payload === null) return false;
	return payload.swarm_type === "loop.transition";
}

/** An envelope-shaped row: an explicit loop.transition action, or the bare envelope fingerprint. */
function isEnvelopeShaped(row: unknown): boolean {
	const payload = payloadOf(row);
	if (payload === null) return false;
	if (payload.action === "loop.transition") return true;
	return (
		payload.action === undefined &&
		typeof payload.graph_id === "string" &&
		typeof payload.node_id === "string" &&
		typeof payload.seq === "number"
	);
}

/**
 * Replay one graph from its ledger rows: classify the rows into
 * streams, fold every stream through `replayGraph`, and compare the
 * envelope fold against the recorded projection. Pure over the
 * injected projection (the wiring supplies the production one).
 */
export function replayGraphUniform(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	rows: readonly unknown[],
	nowMs: number,
): UniformReplayResult {
	// The envelope stream, extracted by the recorded side's own extractor —
	// over the envelope-shaped rows only. The extractor counts every
	// action-less payload it refuses, and an F1 row or a tee marker is
	// action-less without being a refused envelope row: those are their
	// own streams below, with their own counters. A parseable envelope
	// event always satisfies the fingerprint (the schema requires
	// graph_id / node_id / seq), so the filter loses no events and
	// `skipped` means exactly "envelope candidates refused".
	const extracted = transitionEventsFromLedger(rows.filter((row) => isEnvelopeShaped(row)));
	const envelopeEvents = extracted.events;

	// F1 streams, markers, and the rest — one pass, in ledger order.
	const f1ByTable = new Map<string, { events: ReplayEvent[]; refused: number; latest: Map<string, string> }>();
	let markers = 0;
	let otherRows = 0;
	for (const row of rows) {
		const candidate = f1Candidate(row);
		if (candidate !== null) {
			const stream = f1ByTable.get(candidate.table) ?? { events: [], refused: 0, latest: new Map<string, string>() };
			if (candidate.event === null) stream.refused++;
			else stream.events.push(candidate.event);
			if (candidate.latest !== null) stream.latest.set(candidate.latest.nodeId, candidate.latest.toState);
			f1ByTable.set(candidate.table, stream);
			continue;
		}
		if (isTeeMarker(row)) {
			markers++;
			continue;
		}
		if (isEnvelopeShaped(row)) continue; // accounted by the extractor (event or refusal)
		otherRows++;
	}

	// The envelope fold, seeded over the stored frame.
	let envelope: EnvelopeReplay | null = null;
	let drift: DriftSection | null = null;
	if (envelopeEvents.length > 0 || extracted.skipped > 0) {
		const events: LoopTransitionEvent[] = envelopeEvents;
		const fold = replayGraph(
			envelopeEvents.map((event) => ({ seq: event.seq, nodeId: event.node_id, toState: event.to_state, inferred: event.inferred })),
		);
		const replayedGraph: LoopGraph = {
			graph_id: graph.graph_id,
			nodes: graph.nodes.map((node) => {
				const replayed = fold.nodeState[node.node_id];
				return replayed === undefined ? { ...node } : { ...node, state: replayed };
			}),
			edges: graph.edges,
		};
		const recorded = projectWithDrift(deps, graph, events, nowMs);
		drift = recorded.drift;
		const truth: Record<string, string> = {};
		for (const node of recorded.delta.graph.nodes) {
			if (typeof node.state === "string") truth[node.node_id] = node.state;
		}
		const replayedRecord: Record<string, string> = {};
		for (const node of replayedGraph.nodes) {
			if (typeof node.state === "string") replayedRecord[node.node_id] = node.state;
		}
		const stateDiff = diffReplay(
			{ nodeState: replayedRecord, lastSeq: fold.lastSeq, gaps: fold.gaps, eventsApplied: fold.eventsApplied },
			truth,
		);
		const recordedSets = frontierSets(recorded.delta.graph, nowMs);
		const replayedSets = frontierSets(replayedGraph, nowMs);
		const frontierDiff = diffFrontiers(recordedSets, replayedSets);
		envelope = {
			events: envelopeEvents.length,
			inferred: envelopeEvents.filter((event) => event.inferred).length,
			refused: extracted.skipped,
			applied: fold.eventsApplied,
			last_seq: fold.lastSeq,
			gaps: fold.gaps,
			state_diff: stateDiff,
			frontier: { recorded: recordedSets, replayed: replayedSets, diff: frontierDiff },
			verdict: verdictFor(stateDiff.length > 0 || !frontierDiff.matches, fold.gaps, extracted.skipped),
		};
	}

	// The F1 folds, against the ledger's own latest states.
	const f1Streams: F1StreamReplay[] = [...f1ByTable.entries()]
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(([table, stream]) => {
			const fold = replayGraph(stream.events);
			const truth: Record<string, string> = {};
			for (const [nodeId, toState] of stream.latest) truth[nodeId] = toState;
			const stateDiff = diffReplay(fold, truth);
			return {
				table,
				events: stream.events.length,
				refused: stream.refused,
				applied: fold.eventsApplied,
				last_seq: fold.lastSeq,
				gaps: fold.gaps,
				truth: "ledger-latest" as const,
				state_diff: stateDiff,
				verdict: verdictFor(stateDiff.length > 0, fold.gaps, stream.refused),
			};
		});

	// The overall verdict: any divergence dominates; gaps and markers
	// bound the proof; nothing replayable is a partial, never a success.
	const streams = [...(envelope === null ? [] : [envelope]), ...f1Streams];
	let verdict: ReplayVerdict;
	if (streams.some((stream) => stream.verdict === "differs")) verdict = "differs";
	else if (streams.length === 0 || markers > 0 || streams.some((stream) => stream.verdict === "partial")) verdict = "partial";
	else verdict = "matches";

	return {
		graph_id: graph.graph_id,
		verdict,
		rows: rows.length,
		envelope,
		f1_streams: f1Streams,
		markers,
		other_rows: otherRows,
		drift,
	};
}
