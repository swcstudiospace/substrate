/**
 * GSPL Graph Engineering upgrade unit 2: graph search.
 *
 * Pure BFS over a directed graph given as node ids and `{ from, to }`
 * edges — the same shape `loop-graph.ts` projects (`LoopGraphNode.id`,
 * `LoopGraphEdge.from`/`to`). Reads nothing, writes nothing, never
 * consults a clock or RNG, and never throws: an unknown root/end is an
 * empty set / null, not an error. Both traversals are cycle-safe via a
 * visited set, and inputs are never mutated.
 *
 * Direction semantics (edges point `from -> to`):
 *
 * - `downstream`: follow edges forward — everything reachable from the
 *   root by following `from -> to`.
 * - `upstream`: follow edges backward — everything that can reach the
 *   root by following `from -> to` (predecessors, transitively).
 * - `both`: the union of the two.
 *
 * Only ids declared in `nodes` are known: a root not in `nodes` yields
 * `[]`, and traversal never steps onto an id absent from `nodes`.
 * Results are sorted lexicographically, root included.
 */

/** The smallest structural view of a graph node this module needs. */
export interface GraphSearchNode {
	id: string;
}

/** One directed edge: `from -> to`. */
export interface GraphSearchEdge {
	from: string;
	to: string;
}

/** Traversal direction for {@link blastRadius}. */
export type BlastRadiusDirection = "upstream" | "downstream" | "both";

function knownIds(nodes: readonly GraphSearchNode[]): Set<string> {
	const ids = new Set<string>();
	for (const node of nodes) {
		ids.add(node.id);
	}
	return ids;
}

function buildAdjacency(
	edges: readonly GraphSearchEdge[],
	known: ReadonlySet<string>,
): { forward: Map<string, string[]>; backward: Map<string, string[]> } {
	const forward = new Map<string, string[]>();
	const backward = new Map<string, string[]>();
	for (const edge of edges) {
		if (!known.has(edge.from) || !known.has(edge.to)) {
			continue;
		}
		const out = forward.get(edge.from);
		if (out !== undefined) {
			out.push(edge.to);
		} else {
			forward.set(edge.from, [edge.to]);
		}
		const into = backward.get(edge.to);
		if (into !== undefined) {
			into.push(edge.from);
		} else {
			backward.set(edge.to, [edge.from]);
		}
	}
	return { forward, backward };
}

function bfsFrom(
	start: string,
	adjacency: ReadonlyMap<string, readonly string[]>,
): Set<string> {
	const visited = new Set<string>([start]);
	const queue: string[] = [start];
	for (let head = 0; head < queue.length; head++) {
		const current = queue[head];
		if (current === undefined) {
			continue;
		}
		const neighbors = adjacency.get(current);
		if (neighbors === undefined) {
			continue;
		}
		for (const next of neighbors) {
			if (!visited.has(next)) {
				visited.add(next);
				queue.push(next);
			}
		}
	}
	return visited;
}

/**
 * The BFS reachable set from `rootId`, sorted, root included.
 * `downstream` follows edges forward, `upstream` backward, `both` the
 * union. An unknown `rootId` yields `[]` — never a throw.
 */
export function blastRadius(
	nodes: readonly GraphSearchNode[],
	edges: readonly GraphSearchEdge[],
	rootId: string,
	direction: BlastRadiusDirection,
): string[] {
	const known = knownIds(nodes);
	if (!known.has(rootId)) {
		return [];
	}
	const { forward, backward } = buildAdjacency(edges, known);
	const reachable = new Set<string>();
	if (direction === "downstream" || direction === "both") {
		for (const id of bfsFrom(rootId, forward)) {
			reachable.add(id);
		}
	}
	if (direction === "upstream" || direction === "both") {
		for (const id of bfsFrom(rootId, backward)) {
			reachable.add(id);
		}
	}
	return [...reachable].sort();
}

/**
 * The BFS shortest directed path from `fromId` to `toId`, inclusive,
 * or `null` when there is none. An unknown endpoint yields `null` —
 * never a throw. `fromId === toId` (known) yields `[fromId]`. Ties
 * between equal-length paths resolve deterministically because
 * neighbours are explored in sorted order.
 */
export function shortestPath(
	nodes: readonly GraphSearchNode[],
	edges: readonly GraphSearchEdge[],
	fromId: string,
	toId: string,
): string[] | null {
	const known = knownIds(nodes);
	if (!known.has(fromId) || !known.has(toId)) {
		return null;
	}
	if (fromId === toId) {
		return [fromId];
	}
	const { forward } = buildAdjacency(edges, known);
	const visited = new Set<string>([fromId]);
	const parent = new Map<string, string>();
	const queue: string[] = [fromId];
	for (let head = 0; head < queue.length; head++) {
		const current = queue[head];
		if (current === undefined) {
			continue;
		}
		const neighbors = forward.get(current) ?? [];
		const ordered = [...neighbors].sort();
		for (const next of ordered) {
			if (visited.has(next)) {
				continue;
			}
			visited.add(next);
			parent.set(next, current);
			if (next === toId) {
				const path: string[] = [toId];
				let cursor = toId;
				while (cursor !== fromId) {
					const previous = parent.get(cursor);
					if (previous === undefined) {
						return null;
					}
					path.unshift(previous);
					cursor = previous;
				}
				return path;
			}
			queue.push(next);
		}
	}
	return null;
}
