/**
 * Frontier computation over a projected GSPL loop graph (Phase 2, unit U2).
 *
 * Pure product module: `frontier`, `loopBacks` and `graphHealth` read the projected loop delta's nodes and
 * edges and classify them. No I/O, no store access, no clock: the caller passes `nowMs` so ages are
 * deterministic for a given graph. The same graph always yields the same answer, and every list is
 * ordered by node id so callers can diff or snapshot the result.
 *
 * A node is *terminal* when its current state is one of `TERMINAL_STATES`. A non-terminal node is
 * *ready* when every node it depends on is terminal (a node with no dependencies is ready: nothing
 * blocks it), and *blocked* otherwise; a blocked entry lists each direct blocker with its current
 * state and how long it has been in it. Rework is not computed here: the projection (`loop-graph.ts`)
 * already derives `loopback` edges, and `loopBacks` only counts them.
 */
import type { LoopGraphDelta, LoopGraphNode, LoopStateHistoryEntry } from "../../mcp-server/src/loop-graph.ts";

/** A graph node id. */
export type NodeId = string;

/** The graph shape the frontier reads: the projected loop delta, or any bag with its nodes and edges. */
export type FrontierGraph = Pick<LoopGraphDelta, "nodes" | "edges">;

/**
 * The states a loop node can be in that mean finished. Loop node states are producer-defined strings
 * (transition events carry free `from_state`/`to_state`), so this set is the module's declared policy:
 * the words the planning view already counts as done (`complete`, `completed`, `done`, `shipped`,
 * `passed`, `verified`), matched case-insensitively. A node with no state, or a state outside this
 * set, is never terminal.
 */
export const TERMINAL_STATES = ["complete", "completed", "done", "shipped", "passed", "verified"] as const;

/** One of `TERMINAL_STATES`. */
export type TerminalState = (typeof TERMINAL_STATES)[number];

/** One direct blocker of a blocked node: what it is and how long it has sat there. */
export interface Blocker {
	node: NodeId;
	/** The blocker's current state, or null for a node that carries none yet. */
	state: string | null;
	/** Milliseconds since the blocker's latest state change, at the caller's `nowMs`; 0 when unknown. */
	ageMs: number;
}

/** A non-terminal node that cannot start yet, with the direct blockers keeping it back. */
export interface BlockedNode {
	node: NodeId;
	blockers: Blocker[];
}

/** The frontier: every node classified exactly once. */
export interface Frontier {
	ready: NodeId[];
	blocked: BlockedNode[];
	terminal: NodeId[];
}

/** One rework edge: how many times `to`looped back to `from`. */
export interface LoopBack {
	from: NodeId;
	to: NodeId;
	count: number;
}

/** Counts over the whole graph. `readyCount + blockedCount + terminalCount` always equals `total`. */
export interface GraphHealth {
	total: number;
	readyCount: number;
	blockedCount: number;
	terminalCount: number;
	loopBackTotal: number;
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function isTerminalState(state: string | null | undefined): boolean {
	if (state === null || state === undefined) return false;
	return (TERMINAL_STATES as readonly string[]).includes(state.trim().toLowerCase());
}

/** A node with a blocked entry's blocker ids, before ages are measured. */
interface BlockedIds {
	node: NodeId;
	blockerIds: NodeId[];
}

interface Partition {
	ready: NodeId[];
	blocked: BlockedIds[];
	terminal: NodeId[];
}

/**
 * Classify every node once. Dependency edges run from the dependent to what it needs (`from` depends on
 * `to`, the same direction the projection and `topoOrder` use). Edges naming a node the graph does not
 * carry are skipped: an unknown node cannot be terminal, so it cannot decide the answer either way.
 */
function partition(graph: FrontierGraph): Partition {
	const byId = new Map<string, LoopGraphNode>();
	for (const node of graph.nodes) byId.set(node.id, node);

	const dependencies = new Map<NodeId, Set<NodeId>>();
	for (const edge of graph.edges) {
		if (edge.kind !== "depends") continue;
		if (!byId.has(edge.from) || !byId.has(edge.to)) continue;
		let targets = dependencies.get(edge.from);
		if (targets === undefined) {
			targets = new Set<NodeId>();
			dependencies.set(edge.from, targets);
		}
		targets.add(edge.to);
	}

	const ready: NodeId[] = [];
	const blocked: BlockedIds[] = [];
	const terminal: NodeId[] = [];
	const ordered = [...graph.nodes].sort((a, b) => compareText(a.id, b.id));
	for (const node of ordered) {
		if (isTerminalState(node.state)) {
			terminal.push(node.id);
			continue;
		}
		const blockers = [...(dependencies.get(node.id) ?? [])]
			.filter((to) => !isTerminalState(byId.get(to)?.state))
			.sort(compareText);
		if (blockers.length === 0) ready.push(node.id);
		else blocked.push({ node: node.id, blockerIds: blockers });
	}
	return { ready, blocked, terminal };
}

/** Milliseconds since the node's latest state change at `nowMs`; 0 when no usable timestamp exists. */
function ageMs(node: LoopGraphNode, nowMs: number): number {
	let latest: LoopStateHistoryEntry | null = null;
	for (const entry of node.stateHistory) {
		if (latest === null || entry.seq > latest.seq || (entry.seq === latest.seq && entry.wall_ts > latest.wall_ts)) latest = entry;
	}
	if (latest === null) return 0;
	const ts = Date.parse(latest.wall_ts);
	return Number.isFinite(ts) ? Math.max(0, nowMs - ts) : 0;
}

/**
 * The frontier: `terminal` is every finished node; `ready` is every unfinished node whose dependencies
 * are all finished (roots included); `blocked` is the rest, each with its direct blockers and how long
 * each has been in its current state at `nowMs`.
 */
export function frontier(graph: FrontierGraph, nowMs: number): Frontier {
	const { ready, blocked, terminal } = partition(graph);
	const byId = new Map<string, LoopGraphNode>();
	for (const node of graph.nodes) byId.set(node.id, node);
	return {
		ready,
		blocked: blocked.map(({ node, blockerIds }) => ({
			node,
			blockers: blockerIds.map((id) => {
				const blocker = byId.get(id);
				return { node: id, state: blocker?.state ?? null, ageMs: blocker === undefined ? 0 : ageMs(blocker, nowMs) };
			}),
		})),
		terminal,
	};
}

/**
 * Every rework edge in the graph, one entry per `from`/`to` pair with its total count, ordered by
 * `from` then `to`. Duplicate pairs (legacy material can carry more than one row per pair) are summed.
 */
export function loopBacks(graph: FrontierGraph): LoopBack[] {
	const totals = new Map<string, LoopBack>();
	for (const edge of graph.edges) {
		if (edge.kind !== "loopback") continue;
		const key = `${edge.from}\n${edge.to}`;
		const count = Number.isFinite(edge.count) && edge.count > 0 ? edge.count : 1;
		const existing = totals.get(key);
		if (existing === undefined) totals.set(key, { from: edge.from, to: edge.to, count });
		else existing.count += count;
	}
	return [...totals.values()].sort((a, b) => compareText(a.from, b.from) || compareText(a.to, b.to));
}

/** Whole-graph counts: every node in exactly one bucket, plus the total number of rework loops. */
export function graphHealth(graph: FrontierGraph): GraphHealth {
	const { ready, blocked, terminal } = partition(graph);
	return {
		total: graph.nodes.length,
		readyCount: ready.length,
		blockedCount: blocked.length,
		terminalCount: terminal.length,
		loopBackTotal: loopBacks(graph).reduce((sum, entry) => sum + entry.count, 0),
	};
}
