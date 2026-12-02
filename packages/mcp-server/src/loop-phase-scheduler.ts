/**
 * Phase scheduler (FSM enhancements C7): ready-set and blocked-cycle helpers.
 *
 * Two pure functions over a small directed graph, in the same shape
 * `loop-wave-plan.ts` layers into waves (nodes plus `from -> to` edges, where
 * `from` must land before `to`), but for incremental execution instead of
 * whole-plan layering:
 *
 * - `readySet(nodes, edges, done)` reports every not-yet-done node whose
 *   dependencies have all completed, sorted by node id. A scheduler hands
 *   these out as the currently runnable frontier: callers mark work done
 *   and call again to advance.
 * - `findCycle(nodes, edges)` reports the members of one directed cycle, or
 *   `null` when the graph is acyclic. A scheduler calls this to detect a
 *   blocked cycle up front: nodes in a cycle can never become ready.
 *
 * Both functions are pure: they copy what they need, never mutate their
 * inputs, and return fresh arrays on every call. They never throw on a
 * malformed graph:
 *
 * - edges naming a node that is not in `nodes` are ignored, so dangling
 *   references neither gate a node nor pull phantom nodes out;
 * - duplicate edges and duplicate node ids collapse to one;
 * - node ids that are not non-empty strings are ignored, and a `done` set
 *   naming unknown ids is harmless.
 */

export interface SchedulerNode {
	id: string;
}

export interface SchedulerEdge {
	from: string;
	to: string;
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

interface Graph {
	ids: Set<string>;
	predecessors: Map<string, Set<string>>;
	successors: Map<string, Set<string>>;
}

function buildGraph(nodes: readonly SchedulerNode[], edges: readonly SchedulerEdge[]): Graph {
	const ids = new Set<string>();
	for (const node of nodes) {
		if (typeof node?.id === "string" && node.id !== "") ids.add(node.id);
	}
	const predecessors = new Map<string, Set<string>>();
	const successors = new Map<string, Set<string>>();
	for (const id of ids) {
		predecessors.set(id, new Set());
		successors.set(id, new Set());
	}
	for (const edge of edges) {
		const from = edge?.from;
		const to = edge?.to;
		if (typeof from !== "string" || typeof to !== "string") continue;
		if (!ids.has(from) || !ids.has(to)) continue;
		const preds = predecessors.get(to);
		const succs = successors.get(from);
		if (preds === undefined || succs === undefined) continue;
		preds.add(from);
		succs.add(to);
	}
	return { ids, predecessors, successors };
}

/**
 * The runnable frontier: nodes not in `done` whose every dependency is in
 * `done`, sorted by node id. A node with no dependencies is runnable
 * immediately; a node behind an unfinished dependency never appears, no
 * matter how the edges arrive.
 */
export function readySet(nodes: readonly SchedulerNode[], edges: readonly SchedulerEdge[], done: ReadonlySet<string>): string[] {
	const { ids, predecessors } = buildGraph(nodes, edges);
	const ready: string[] = [];
	for (const id of ids) {
		if (done.has(id)) continue;
		let gated = false;
		for (const dep of predecessors.get(id) ?? []) {
			if (!done.has(dep)) {
				gated = true;
				break;
			}
		}
		if (!gated) ready.push(id);
	}
	return ready.sort(compareText);
}

/**
 * The members of one directed cycle, as the distinct ids along it in cycle
 * order, or `null` when the graph is acyclic. Deterministic: the same
 * graph always reports the same members, because the search starts from
 * the lexicographically smallest remaining id and follows sorted
 * successors.
 */
export function findCycle(nodes: readonly SchedulerNode[], edges: readonly SchedulerEdge[]): string[] | null {
	const { ids, successors } = buildGraph(nodes, edges);
	if (ids.size === 0) return null;

	// Kahn peel: repeatedly drop nodes whose predecessors have all been
	// dropped. Whatever survives has a predecessor inside the survivor set,
	// so it stands on a cycle (or leads only into one).
	const indegree = new Map<string, number>();
	for (const id of ids) {
		let degree = 0;
		for (const source of ids) {
			if (successors.get(source)?.has(id)) degree += 1;
		}
		indegree.set(id, degree);
	}
	const remaining = new Set(ids);
	const queue: string[] = [...ids].filter((id) => indegree.get(id) === 0);
	while (queue.length > 0) {
		const id = queue.pop();
		if (id === undefined || !remaining.has(id)) continue;
		remaining.delete(id);
		for (const target of successors.get(id) ?? []) {
			const left = (indegree.get(target) ?? 0) - 1;
			indegree.set(target, left);
			if (left === 0) queue.push(target);
		}
	}
	if (remaining.size === 0) return null;

	// Walk successors inside the survivor set from its smallest id. Every
	// survivor has a successor inside the set (Kahn's algorithm would have
	// peeled it otherwise), so the walk must revisit an id and close a
	// cycle; slicing from that first revisit yields the distinct members
	// in cycle order.
	let current = [...remaining].sort(compareText)[0];
	const path: string[] = [];
	const seen = new Set<string>();
	while (current !== undefined && !seen.has(current)) {
		seen.add(current);
		path.push(current);
		const next = [...(successors.get(current) ?? [])].filter((target) => remaining.has(target)).sort(compareText)[0];
		current = next;
	}
	if (current === undefined) return null;
	return path.slice(path.indexOf(current));
}
