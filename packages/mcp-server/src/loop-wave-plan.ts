/**
 * DAG wave planner (Graph Engineering upgrade, unit 1).
 *
 * `planWaves` layers a directed graph into waves with Kahn's algorithm:
 * wave 0 is every source (no incoming edge), and each following wave holds
 * the nodes whose predecessors have all landed in earlier waves, so a node
 * always sits in the earliest wave after its predecessors. Each wave is
 * sorted by node id, so the same graph always plans to the same waves
 * regardless of the order nodes and edges were supplied in.
 *
 * The planner is pure: it copies what it needs, never mutates its inputs,
 * and builds fresh result arrays on every call. It never throws on a
 * malformed graph:
 *
 * - edges naming a node that is not in `nodes` are ignored, so dangling
 *   references neither block nor pull phantom nodes into a wave;
 * - duplicate edges (and duplicate node ids) collapse to one;
 * - a directed cycle cannot be layered, so the result is
 *   `{ ok: false, cycle }` naming one real cycle, as the ids along it with
 *   the first repeated at the end (`["a", "b", "a"]` for `a -> b -> a`).
 */

/** A node in the graph to be layered. Only `id` is read; extra fields are ignored. */
export interface WaveNode {
	id: string;
}

/** A directed edge `from -> to`: `from` must land in an earlier wave than `to`. */
export interface WaveEdge {
	from: string;
	to: string;
}

/** The waves for an acyclic graph, or one cycle when the graph cannot be layered. */
export type WavePlanResult = { ok: true; waves: string[][] } | { ok: false; cycle: string[] };

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * One cycle through `remaining` (the nodes Kahn's algorithm could not place,
 * each of which still has an unplaced predecessor), as the ids along it
 * with the first repeated at the end. Iterative DFS with sorted starts and
 * sorted successors, so the same graph always names the same cycle. Returns
 * the remaining ids sorted when no cycle is found — unreachable when every
 * remaining node has indegree within `remaining`, but keeps the planner
 * total rather than throwing.
 */
function findCycle(remaining: ReadonlySet<string>, successors: ReadonlyMap<string, readonly string[]>): string[] {
	const ON_PATH = 1;
	const DONE = 2;
	const state = new Map<string, number>();
	for (const start of [...remaining].sort(compareText)) {
		if (state.has(start)) continue;
		const stack: Array<{ readonly id: string; next: number }> = [{ id: start, next: 0 }];
		const path: string[] = [start];
		state.set(start, ON_PATH);
		while (stack.length > 0) {
			const frame = stack[stack.length - 1];
			if (frame === undefined) break;
			const targets = successors.get(frame.id) ?? [];
			if (frame.next >= targets.length) {
				state.set(frame.id, DONE);
				stack.pop();
				path.pop();
				continue;
			}
			const target = targets[frame.next];
			frame.next += 1;
			if (target === undefined || !remaining.has(target)) continue;
			const seen = state.get(target);
			if (seen === ON_PATH) return [...path.slice(path.indexOf(target)), target];
			if (seen === undefined) {
				state.set(target, ON_PATH);
				stack.push({ id: target, next: 0 });
				path.push(target);
			}
		}
	}
	return [...remaining].sort(compareText);
}

/**
 * Layer `nodes` into waves: wave 0 holds the sources, and every other node
 * lands in the earliest wave after all of its predecessors. Returns
 * `{ ok: true, waves }`, or `{ ok: false, cycle }` naming one cycle when
 * the edges form one.
 */
export function planWaves(nodes: readonly WaveNode[], edges: readonly WaveEdge[]): WavePlanResult {
	const ids = new Set<string>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "") ids.add(node.id);
	}
	if (ids.size === 0) return { ok: true, waves: [] };

	const successors = new Map<string, Set<string>>();
	const indegree = new Map<string, number>();
	for (const id of ids) {
		successors.set(id, new Set());
		indegree.set(id, 0);
	}
	for (const edge of edges) {
		const from = edge?.from;
		const to = edge?.to;
		if (typeof from !== "string" || typeof to !== "string") continue;
		if (!ids.has(from) || !ids.has(to)) continue;
		const targets = successors.get(from);
		if (targets === undefined || targets.has(to)) continue;
		targets.add(to);
		indegree.set(to, (indegree.get(to) ?? 0) + 1);
	}
	const sortedSuccessors = new Map<string, string[]>();
	for (const [id, targets] of successors) sortedSuccessors.set(id, [...targets].sort(compareText));

	const waves: string[][] = [];
	const placed = new Set<string>();
	let frontier = [...ids].filter((id) => indegree.get(id) === 0).sort(compareText);
	while (frontier.length > 0) {
		waves.push(frontier);
		const next: string[] = [];
		for (const id of frontier) {
			placed.add(id);
			for (const target of sortedSuccessors.get(id) ?? []) {
				const left = (indegree.get(target) ?? 0) - 1;
				indegree.set(target, left);
				if (left === 0) next.push(target);
			}
		}
		next.sort(compareText);
		frontier = next;
	}

	if (placed.size !== ids.size) {
		const remaining = new Set([...ids].filter((id) => !placed.has(id)));
		return { ok: false, cycle: findCycle(remaining, sortedSuccessors) };
	}
	return { ok: true, waves };
}

/**
 * Frontier position of one node in a planned DAG (S4 4.3 lane recall at
 * dispatch). Pure and total like `planWaves`: never throws, never mutates
 * its inputs, and derives the wave from `planWaves` output so the position
 * always agrees with the planner's layering.
 *
 * - `wave` is the node's 0-based index into the `planWaves` waves and
 *   `waveCount` the number of waves; both degrade to `-1` / `0` when the
 *   node is absent from the graph or the graph is cyclic (fail-open: a
 *   caller can still render the counts below).
 * - `depsDone` / `depsPending` count the node's direct predecessors
 *   (unique edges `-> nodeId`) that are / are not in `doneNodeIds`;
 *   dangling and duplicate edges collapse exactly as in `planWaves`.
 * - `done` / `pending` count every graph node (not just the node's deps)
 *   in / not in `doneNodeIds`, so a brief can state the node's place in
 *   the whole frontier, not only its own dependencies.
 */
export interface FrontierPosition {
	nodeId: string;
	wave: number;
	waveCount: number;
	depsDone: number;
	depsPending: number;
	done: number;
	pending: number;
}

/** The frontier position of `nodeId` given the ids already done. */
export function frontierPosition(
	nodes: readonly WaveNode[],
	edges: readonly WaveEdge[],
	nodeId: string,
	doneNodeIds: readonly string[] = [],
): FrontierPosition {
	const ids = new Set<string>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "") ids.add(node.id);
	}
	const done = new Set<string>();
	for (const id of doneNodeIds) {
		if (typeof id === "string" && ids.has(id)) done.add(id);
	}
	const predecessors = new Set<string>();
	for (const edge of edges) {
		const from = edge?.from;
		const to = edge?.to;
		if (typeof from !== "string" || typeof to !== "string") continue;
		if (to !== nodeId || from === nodeId) continue;
		if (!ids.has(from)) continue;
		predecessors.add(from);
	}
	let depsDone = 0;
	for (const predecessor of predecessors) {
		if (done.has(predecessor)) depsDone += 1;
	}
	const plan = planWaves(nodes, edges);
	let wave = -1;
	let waveCount = 0;
	if (plan.ok) {
		waveCount = plan.waves.length;
		for (let index = 0; index < plan.waves.length; index += 1) {
			if (plan.waves[index]?.includes(nodeId)) {
				wave = index;
				break;
			}
		}
	}
	return {
		nodeId,
		wave,
		waveCount,
		depsDone,
		depsPending: predecessors.size - depsDone,
		done: done.size,
		pending: ids.size - done.size,
	};
}
