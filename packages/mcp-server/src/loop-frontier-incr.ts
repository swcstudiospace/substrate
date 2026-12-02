/**
 * Incremental frontier over a projected GSPL loop graph (GSPL latency unit 1).
 *
 * `createIncrementalFrontier` keeps the same classification the full
 * recompute in `packages/graph/src/frontier.ts` (`frontier`) produces —
 * terminal / ready / blocked, ordered by node id, with each blocked entry
 * listing its direct blockers and their ages — but maintains it across node
 * state changes instead of recomputing it.
 *
 * Why O(degree) is enough: a node's bucket depends only on its own state and
 * on the terminal status of its direct dependencies. So a mutation that
 * changes one node's terminal status can only reclassify that node and its
 * direct dependents (`dependents`, the reverse `depends` adjacency); nothing
 * further away can change. Mutations never scan the whole graph.
 *
 * API:
 *
 *   const inc = createIncrementalFrontier(graph, { nowMs: NOW });
 *   inc.setState("b", "done");        // O(dependents of b)
 *   inc.upsertNode(node);             // O(degree of node)
 *   inc.removeNode("c");              // O(dependents of c)
 *   const { ready, blocked, terminal, ops } = inc.frontier();
 *
 * `frontier(nowMs?)` returns the oracle `Frontier` shape (`ready`, `blocked`,
 * `terminal`, deep-equal to `frontier(graph, nowMs)` for the same graph) plus
 * `ops`: the number of `depends` edges touched by the most recent mutation
 * (0 before any mutation, and 0 for a no-op mutation). The initial build is
 * O(nodes + edges) once and is never reported in `ops`. Pass the clock
 * explicitly — to the factory (`{ nowMs }` or a bare number) or to
 * `frontier(nowMs)` — so ages stay deterministic; the default is 0, giving
 * ageMs 0 for any future-dated history rather than a wall-clock read.
 *
 * Semantics mirror the oracle exactly:
 *
 * - edges naming a node the graph does not carry never block. Adjacency is
 *   retained for such edges, so upserting the missing node later activates
 *   them and removing a node deactivates them (re-adding revives them).
 * - `setState` changes only the node's state, never its state history, so a
 *   blocker's age is still measured from its latest history entry.
 * - `upsertNode` replaces the whole node (state and history); it cannot add
 *   or remove edges — the edge set is the one the frontier was built with.
 *
 * Inputs are copied on the way in and results are built fresh on every call:
 * mutating the source graph, an upserted node, or a returned frontier never
 * affects the frontier, and the source graph is never mutated.
 */
import { TERMINAL_STATES } from "../../graph/src/frontier.ts";
import type { BlockedNode, FrontierGraph, NodeId } from "../../graph/src/frontier.ts";
import type { LoopGraphNode, LoopStateHistoryEntry } from "./loop-graph.ts";

/** The frontier plus `ops`, the edges touched by the most recent mutation. */
export interface IncrementalFrontierResult {
	ready: NodeId[];
	blocked: BlockedNode[];
	terminal: NodeId[];
	/** `depends` edges touched by the most recent upsert/setState/remove (0 = none or no-op). */
	ops: number;
}

/** The incremental frontier handle. */
export interface IncrementalFrontier {
	/** Insert a node, or replace the node with the same id (state and history). O(degree). */
	upsertNode(node: LoopGraphNode): void;
	/** Remove a node; its edges go inactive until it is upserted again. O(dependents). */
	removeNode(id: NodeId): void;
	/** Change a node's state (history untouched). Unknown ids are a no-op. O(dependents). */
	setState(id: NodeId, state: string | null): void;
	/** Snapshot of the current frontier; deep-equal to the oracle `frontier()` minus `ops`. */
	frontier(nowMs?: number): IncrementalFrontierResult;
}

/** Options for {@link createIncrementalFrontier}. */
export interface IncrementalFrontierOptions {
	/** The `nowMs` blocker ages are measured at when `frontier()` is called without one. Defaults to 0. */
	nowMs?: number;
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

function isTerminalState(state: string | null | undefined): boolean {
	if (state === null || state === undefined) return false;
	return (TERMINAL_STATES as readonly string[]).includes(state.trim().toLowerCase());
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

/** Copy a node so later caller-side mutation cannot reach the frontier's state. */
function copyNode(node: LoopGraphNode): LoopGraphNode {
	return { ...node, stateHistory: [...node.stateHistory] };
}

/**
 * Build the incremental frontier for `graph`. The graph is read once
 * (O(nodes + edges)); afterwards only the mutated node's neighbourhood is
 * touched per mutation.
 */
export function createIncrementalFrontier(graph: FrontierGraph, nowMsOrOptions?: number | IncrementalFrontierOptions): IncrementalFrontier {
	const defaultNowMs = typeof nowMsOrOptions === "number" ? nowMsOrOptions : (nowMsOrOptions?.nowMs ?? 0);

	const nodes = new Map<NodeId, LoopGraphNode>();
	for (const node of graph.nodes) nodes.set(node.id, copyNode(node));

	// All `depends` edges, retained even while an endpoint is missing so a
	// later upsert activates them, mirroring the oracle's skip-missing rule.
	const dependencies = new Map<NodeId, Set<NodeId>>();
	const dependents = new Map<NodeId, Set<NodeId>>();
	for (const edge of graph.edges) {
		if (edge.kind !== "depends") continue;
		let targets = dependencies.get(edge.from);
		if (targets === undefined) {
			targets = new Set<NodeId>();
			dependencies.set(edge.from, targets);
		}
		targets.add(edge.to);
		let sources = dependents.get(edge.to);
		if (sources === undefined) {
			sources = new Set<NodeId>();
			dependents.set(edge.to, sources);
		}
		sources.add(edge.from);
	}

	// blockers.get(id): existing, non-terminal dependencies of id. Kept for
	// every node (terminal ones included) so a terminal node that flips back
	// to non-terminal already has an accurate blocker set.
	const blockers = new Map<NodeId, Set<NodeId>>();
	const readySet = new Set<NodeId>();
	const blockedSet = new Set<NodeId>();
	const terminalSet = new Set<NodeId>();

	let lastOps = 0;

	function classify(id: NodeId): void {
		const node = nodes.get(id);
		if (node === undefined) return;
		readySet.delete(id);
		blockedSet.delete(id);
		terminalSet.delete(id);
		if (isTerminalState(node.state)) terminalSet.add(id);
		else if ((blockers.get(id)?.size ?? 0) === 0) readySet.add(id);
		else blockedSet.add(id);
	}

	for (const node of nodes.values()) {
		const ids = new Set<NodeId>();
		for (const to of dependencies.get(node.id) ?? []) {
			const dependency = nodes.get(to);
			if (dependency !== undefined && !isTerminalState(dependency.state)) ids.add(to);
		}
		blockers.set(node.id, ids);
		classify(node.id);
	}

	/**
	 * `id`'s terminal status just flipped to `nowTerminal`: update every
	 * direct dependent's blocker set and bucket. Returns the edges touched.
	 */
	function propagateTerminalFlip(id: NodeId, nowTerminal: boolean): number {
		let touched = 0;
		for (const dependentId of dependents.get(id) ?? []) {
			touched += 1;
			const dependentBlockers = blockers.get(dependentId);
			if (dependentBlockers === undefined) continue;
			if (nowTerminal) dependentBlockers.delete(id);
			else dependentBlockers.add(id);
			classify(dependentId);
		}
		return touched;
	}

	function upsertNode(node: LoopGraphNode): void {
		const copied = copyNode(node);
		const existing = nodes.get(copied.id);
		if (existing === undefined) {
			nodes.set(copied.id, copied);
			let touched = 0;
			const ids = new Set<NodeId>();
			for (const to of dependencies.get(copied.id) ?? []) {
				touched += 1;
				const dependency = nodes.get(to);
				if (dependency !== undefined && !isTerminalState(dependency.state)) ids.add(to);
			}
			blockers.set(copied.id, ids);
			classify(copied.id);
			// This node now exists: it becomes a blocker (or not) for its
			// dependents. A self-edge is already reflected in `ids` above.
			const nowTerminal = isTerminalState(copied.state);
			for (const dependentId of dependents.get(copied.id) ?? []) {
				if (dependentId === copied.id) continue;
				touched += 1;
				const dependentBlockers = blockers.get(dependentId);
				if (dependentBlockers === undefined) continue;
				if (nowTerminal) dependentBlockers.delete(copied.id);
				else dependentBlockers.add(copied.id);
				classify(dependentId);
			}
			lastOps = touched;
			return;
		}
		const wasTerminal = isTerminalState(existing.state);
		nodes.set(copied.id, copied);
		const nowTerminal = isTerminalState(copied.state);
		lastOps = wasTerminal === nowTerminal ? 0 : propagateTerminalFlip(copied.id, nowTerminal);
		classify(copied.id);
	}

	function removeNode(id: NodeId): void {
		const node = nodes.get(id);
		if (node === undefined) {
			lastOps = 0;
			return;
		}
		nodes.delete(id);
		blockers.delete(id);
		readySet.delete(id);
		blockedSet.delete(id);
		terminalSet.delete(id);
		// Only a non-terminal removed node was blocking anyone; a terminal
		// one needs no propagation. Adjacency is retained for a re-add.
		lastOps = isTerminalState(node.state) ? 0 : propagateTerminalFlip(id, true);
	}

	function setState(id: NodeId, state: string | null): void {
		const node = nodes.get(id);
		if (node === undefined || node.state === state) {
			lastOps = 0;
			return;
		}
		const wasTerminal = isTerminalState(node.state);
		node.state = state;
		const nowTerminal = isTerminalState(state);
		// A label change within one terminal class cannot move any bucket:
		// blocker entries read the state at snapshot time.
		lastOps = wasTerminal === nowTerminal ? 0 : propagateTerminalFlip(id, nowTerminal);
		classify(id);
	}

	function frontier(nowMs: number = defaultNowMs): IncrementalFrontierResult {
		const ready = [...readySet].sort(compareText);
		const terminal = [...terminalSet].sort(compareText);
		const blocked: BlockedNode[] = [...blockedSet]
			.sort(compareText)
			.map((id) => ({
				node: id,
				blockers: [...(blockers.get(id) ?? [])]
					.sort(compareText)
					.map((blockerId) => {
						const blocker = nodes.get(blockerId);
						return { node: blockerId, state: blocker?.state ?? null, ageMs: blocker === undefined ? 0 : ageMs(blocker, nowMs) };
					}),
			}));
		return { ready, blocked, terminal, ops: lastOps };
	}

	return { upsertNode, removeNode, setState, frontier };
}
