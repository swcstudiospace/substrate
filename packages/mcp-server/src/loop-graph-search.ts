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
	/** Projected state label (e.g. `ready`), when the caller carries one. */
	state?: string | null;
	/** Projected phase label (e.g. `execute`), when the caller carries one. */
	phase?: string | null;
	/** Epoch ms of the node's latest transition, or null when unknown (age filters skip unknown). */
	lastTransitionMs?: number | null;
	/** Loop-back / transition count for the node, when the caller carries one (loop filters skip unknown). */
	loopCount?: number;
}

/** One directed edge: `from -> to`. `kind` is carried through extraction, never read by search. */
export interface GraphSearchEdge {
	from: string;
	to: string;
	kind?: string;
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

/**
 * Conjunctive filters for {@link searchNodes}: every present filter must
 * hold. Age is `nowMs - lastTransitionMs` (strictly `>` for `minAgeMs`,
 * `<=` for `maxAgeMs`, matching the board's stuck rule); a node with an
 * unknown age or loop count never satisfies an age / loop filter.
 * Non-finite numeric filters are not applied (fail open).
 */
export interface GraphSearchFilters {
	state?: string;
	phase?: string;
	minAgeMs?: number;
	maxAgeMs?: number;
	minLoopCount?: number;
	maxLoopCount?: number;
}

/** The filters {@link searchNodes} actually applied, echoed back (null = not applied). */
export interface GraphSearchAppliedFilters {
	state: string | null;
	phase: string | null;
	minAgeMs: number | null;
	maxAgeMs: number | null;
	minLoopCount: number | null;
	maxLoopCount: number | null;
}

/** What {@link searchNodes} answers: matches sorted by id, plus the empty label. */
export interface SearchNodesResult {
	matches: GraphSearchNode[];
	matchCount: number;
	/** True when no node matched: a labelled empty set, never an error. */
	empty: boolean;
	appliedFilters: GraphSearchAppliedFilters;
}

/** One finite numeric filter, or null when absent / non-finite (not applied). */
function finiteOrNull(value: number | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function textOrNull(value: string | undefined): string | null {
	return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Query nodes by state / phase / age / loop count (all conjunctive).
 * `nowMs` is the caller-supplied clock (this module never reads one);
 * age filters need it, and without a finite `nowMs` no node can satisfy
 * an age filter. Matches are sorted by id. An empty result is
 * `{ matches: [], empty: true, appliedFilters }` — never a throw, never
 * a fabricated row.
 */
export function searchNodes(
	nodes: readonly GraphSearchNode[],
	filters?: GraphSearchFilters,
	nowMs?: number,
): SearchNodesResult {
	const appliedFilters: GraphSearchAppliedFilters = {
		state: textOrNull(filters?.state),
		phase: textOrNull(filters?.phase),
		minAgeMs: finiteOrNull(filters?.minAgeMs),
		maxAgeMs: finiteOrNull(filters?.maxAgeMs),
		minLoopCount: finiteOrNull(filters?.minLoopCount),
		maxLoopCount: finiteOrNull(filters?.maxLoopCount),
	};
	const hasAgeFilter = appliedFilters.minAgeMs !== null || appliedFilters.maxAgeMs !== null;
	const matches: GraphSearchNode[] = [];
	for (const node of nodes) {
		if (appliedFilters.state !== null && node.state !== appliedFilters.state) continue;
		if (appliedFilters.phase !== null && node.phase !== appliedFilters.phase) continue;
		if (hasAgeFilter) {
			if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) continue;
			if (typeof node.lastTransitionMs !== "number" || !Number.isFinite(node.lastTransitionMs)) continue;
			const ageMs = nowMs - node.lastTransitionMs;
			if (appliedFilters.minAgeMs !== null && !(ageMs > appliedFilters.minAgeMs)) continue;
			if (appliedFilters.maxAgeMs !== null && !(ageMs <= appliedFilters.maxAgeMs)) continue;
		}
		if (appliedFilters.minLoopCount !== null) {
			if (typeof node.loopCount !== "number" || !Number.isFinite(node.loopCount)) continue;
			if (!(node.loopCount >= appliedFilters.minLoopCount)) continue;
		}
		if (appliedFilters.maxLoopCount !== null) {
			if (typeof node.loopCount !== "number" || !Number.isFinite(node.loopCount)) continue;
			if (!(node.loopCount <= appliedFilters.maxLoopCount)) continue;
		}
		matches.push(node);
	}
	matches.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return { matches, matchCount: matches.length, empty: matches.length === 0, appliedFilters };
}

/** The induced subgraph {@link extractSubgraph} answers. */
export interface SubgraphResult {
	nodes: GraphSearchNode[];
	edges: GraphSearchEdge[];
	empty: boolean;
}

/**
 * The induced subgraph on `nodeIds`: exactly the listed nodes (unknown
 * ids ignored) and exactly the edges whose both ends are listed — no
 * edge to or from an unlisted node survives. Nodes sort by id, edges by
 * `(from, to)`. Never throws; an empty selection is an empty subgraph.
 */
export function extractSubgraph(
	nodes: readonly GraphSearchNode[],
	edges: readonly GraphSearchEdge[],
	nodeIds: readonly string[],
): SubgraphResult {
	const wanted = new Set(nodeIds);
	const keptNodes = nodes.filter((node) => wanted.has(node.id));
	keptNodes.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	const keptIds = new Set(keptNodes.map((node) => node.id));
	const keptEdges = edges.filter((edge) => keptIds.has(edge.from) && keptIds.has(edge.to));
	keptEdges.sort((a, b) => {
		if (a.from !== b.from) return a.from < b.from ? -1 : 1;
		return a.to < b.to ? -1 : a.to > b.to ? 1 : 0;
	});
	return { nodes: keptNodes, edges: keptEdges, empty: keptNodes.length === 0 };
}
