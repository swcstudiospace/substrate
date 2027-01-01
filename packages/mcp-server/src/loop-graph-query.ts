/**
 * GSPL Phase 2 unit U3: the MCP query surface over the projected loop graph —
 * `graph_frontier`, `graph_node_history`, `graph_blocked_by`, `graph_health`,
 * `graph_search`.
 *
 * Pure-ish handlers: every input is data (a stored graph view plus parsed loop
 * transition events) and every output is data (ids, states, counters, the drift
 * section). The two sibling modules are reached through the injected `deps`,
 * wired by `mcp.ts`:
 *
 * - `projectLoopTransitions(events, prior)` — `loop-graph.ts` (sibling unit):
 *   folds FSM transition events into a projected graph delta. `prior` is the
 *   stored graph view (or null); the delta carries the projected graph and the
 *   projection watermark.
 * - `frontier(graph)` / `graphHealth(graph)` — `packages/graph/src/frontier.ts`
 *   (sibling unit): the ready-node frontier and the graph health counts.
 *
 * Drift semantics (see `docs/projection-contract.md`, redaction note): every
 * answer carries a `drift` section — { stale, projectedThroughSeq, fsmSeq,
 * lagMs } — computed from the projection watermark versus the FSM truth (the
 * loop transition events). Replies carry ids, states, phase labels and counters
 * only: never event payloads, lease ids, or content.
 */

import { envFlag } from "./env-flag.ts";
import { LOOP_PHASES, parseLoopTransition, type LoopTransitionEvent, type ParseLoopTransitionResult } from "./loop-event.ts";
import type { Frontier, FrontierGraph } from "../../graph/src/frontier.ts";
import { cacheFrontier, readFrontierCache, type CacheLike } from "./loop-hotstate.ts";
import { resolveFrontier, type FrontierCacheHint } from "./loop-truth.ts";
import {
	blastRadius,
	extractSubgraph,
	searchNodes,
	type BlastRadiusDirection,
	type GraphSearchAppliedFilters,
	type GraphSearchEdge,
	type GraphSearchNode,
} from "./loop-graph-search.ts";

/**
 * A transition event as `parseLoopTransition` returns it: the `emitted`
 * variant carries `inferred: false`, the `inferred` variant `inferred: true`.
 * The `LoopTransitionEvent` schema type alone does not declare that marker.
 */
export type ParsedLoopTransitionEvent = Exclude<ParseLoopTransitionResult, { type: "refused" }>["event"];

/** The smallest structural view of a loop graph this module needs. */
export interface LoopGraph {
	graph_id: string;
	nodes: Array<{ node_id: string; state?: string | null; phase?: string | null; [key: string]: unknown }>;
	edges: Array<{ from_node: string; to_node: string; kind: string; [key: string]: unknown }>;
}

/** What `projectLoopTransitions` returns: the projected graph plus its watermark. */
export interface LoopGraphDelta {
	graph: LoopGraph;
	projectedThroughSeq?: number | null;
}

/** Optional frontier-hint cache wiring for `graph_frontier` (GSPL live-wiring unit 2). */
export interface FrontierCacheDeps {
	/** The hotstate store the hint lives in (Dragonfly in production, a fake in tests). */
	cache: CacheLike;
	/** How long a repopulated hint lives (`cacheFrontier` `ttlMs`). */
	ttlMs: number;
	/** Maximum hint age that still counts as fresh (`readFrontierCache` / `resolveFrontier` `maxStaleMs`). */
	maxStaleMs: number;
}

/** The injected sibling entry points. `mcp.ts` binds the real modules here. */
export interface LoopGraphDeps {
	projectLoopTransitions: (events: LoopTransitionEvent[], prior: LoopGraph | null) => LoopGraphDelta;
	frontier: (graph: LoopGraph, nowMs: number) => unknown;
	graphHealth: (graph: LoopGraph) => unknown;
	/** Present only when `SUBSTRATE_LOOP_CACHE=on` is wired; absent means truth-only, as before. */
	frontierCache?: FrontierCacheDeps;
}

/** Drift of the projected graph against the FSM truth (the transition events). */
export interface DriftSection {
	/** True when the projected graph is behind the FSM or disagrees with it. */
	stale: boolean;
	/** The highest transition seq fully reflected in the projected graph. */
	projectedThroughSeq: number;
	/** The highest transition seq the FSM has emitted (0 when there are none). */
	fsmSeq: number;
	/** Milliseconds between the newest transition and the answer (0 with no events). */
	lagMs: number;
}

/** One step of a node's state chain, as `graph_node_history` reports it. */
export interface NodeHistoryStep {
	seq: number;
	from_state: string;
	to_state: string;
	phase: string;
	wall_ts: string;
	actor: string;
	inferred: boolean;
}

/** One node in the `graph_frontier` reply: an id, a state, a phase — nothing more. */
export interface FrontierNode {
	node_id: string;
	state: string | null;
	phase: string | null;
}

/** One link in the `graph_blocked_by` chain: the blocking node and its state. */
export interface BlockedByLink {
	node_id: string;
	state: string | null;
	phase: string | null;
	kind: string;
}

/**
 * Narrow an arbitrary event row to its loop-transition payloads and parse them.
 * A row is a candidate when it carries a `payload` object (the ledger shape,
 * parsed only when the caller asked for payloads) or is itself payload-shaped.
 * Refused rows are counted, never thrown: a partial ledger still answers.
 */
export function transitionEventsFromLedger(rows: unknown[]): { events: ParsedLoopTransitionEvent[]; skipped: number } {
	const events: ParsedLoopTransitionEvent[] = [];
	let skipped = 0;
	for (const row of rows) {
		const payload = payloadOf(row);
		if (payload === null) continue;
		const action = payload.action;
		if (typeof action === "string" && action !== "loop.transition") continue;
		const source = payload.source;
		const parsed = parseLoopTransition(
			payload,
			source === "emitted" || source === "inferred" ? source : undefined,
		);
		if (parsed.type === "refused") {
			skipped += 1;
			continue;
		}
		events.push(parsed.event);
	}
	return { events, skipped };
}

/** The payload object of one ledger row, or null when the row carries none. */
function payloadOf(row: unknown): Record<string, unknown> | null {
	const record = asRecord(row);
	if (record === null) return null;
	if ("payload" in record) {
		const payload = asRecord(record.payload);
		if (payload !== null) return payload;
	}
	// A bare payload row (no envelope): it must at least name its graph and node.
	if (typeof record.graph_id === "string" && typeof record.node_id === "string") return record;
	return null;
}

/** An object value as a record, or null when it is not a plain object. */
function asRecord(value: unknown): Record<string, unknown> | null {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

/** The stored graph view narrowed to the fields this module may report. */
export function toLoopGraph(view: {
	graph_id: string;
	nodes: Array<{ node_id: string; state?: string | null | undefined; phase?: string | undefined }>;
	edges?: Array<{ from_node: string; to_node: string; kind: string }> | undefined;
}): LoopGraph {
	return {
		graph_id: view.graph_id,
		nodes: view.nodes.map((node) => ({
			node_id: node.node_id,
			state: node.state ?? null,
			...(typeof node.phase === "string" ? { phase: node.phase } : {}),
		})),
		edges: (view.edges ?? []).map((edge) => ({
			from_node: edge.from_node,
			to_node: edge.to_node,
			kind: edge.kind,
		})),
	};
}

/**
 * Adapt this module's `LoopGraph` view (snake_case `node_id` / `from_node` /
 * `to_node`, string edge kinds) to the `FrontierGraph` `packages/graph/src/frontier.ts`
 * reads (`id` / `from` / `to`, `depends` | `loopback` kinds, full projected
 * node/edge rows). The view carries no history or provenance, so adapted rows
 * are legacy with empty history: frontier classification (ready / blocked /
 * terminal) reads only id, state and dependency edges, which are preserved.
 * `blocks` edges run opposite the dependency direction, so they are flipped;
 * every other non-loopback kind reads as `depends`, matching the stored
 * graph's `from` waits on `to` convention.
 */
export function toFrontierGraph(graph: LoopGraph): FrontierGraph {
	return {
		nodes: graph.nodes.map((node) => ({
			id: node.node_id,
			graphId: graph.graph_id,
			type: node.type === "phase" || node.type === "plan" || node.type === "workunit" ? node.type : "workunit",
			state: node.state ?? null,
			phase: typeof node.phase === "string" && (LOOP_PHASES as readonly string[]).includes(node.phase) ? (node.phase as (typeof LOOP_PHASES)[number]) : null,
			stateHistory: [],
			provenance: "legacy",
			inferred: false,
			schema_version: null,
			correlation_id: null,
		})),
		edges: graph.edges.map((edge) => {
			const blocks = edge.kind === "blocks";
			return {
				from: blocks ? edge.to_node : edge.from_node,
				to: blocks ? edge.from_node : edge.to_node,
				kind: edge.kind === "loopback" ? ("loopback" as const) : ("depends" as const),
				count: typeof edge.count === "number" && Number.isFinite(edge.count) && edge.count > 0 ? edge.count : 1,
				graphId: graph.graph_id,
				provenance: "legacy" as const,
				inferred: false,
				schema_version: null,
				correlation_id: null,
			};
		}),
	};
}

/** Project, then measure drift of the projected graph against the FSM events. */
export function projectWithDrift(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: LoopTransitionEvent[],
	nowMs: number,
): { delta: LoopGraphDelta; drift: DriftSection } {
	const delta = deps.projectLoopTransitions(events, graph);
	const drift = computeDrift(delta, events, nowMs);
	return { delta, drift };
}

/**
 * Totally ordered by (seq, wall_ts, id key): `seq` is the per-graph logical
 * sequence, ties fall back to wall time, then to a stable id so equal rows
 * order deterministically and the fold never depends on input order.
 */
function bySeq(a: LoopTransitionEvent, b: LoopTransitionEvent): number {
	if (a.seq !== b.seq) return a.seq - b.seq;
	const wall = a.wall_ts.localeCompare(b.wall_ts);
	if (wall !== 0) return wall;
	return `${a.node_id}:${a.from_state}:${a.to_state}:${a.actor}`.localeCompare(
		`${b.node_id}:${b.from_state}:${b.to_state}:${b.actor}`,
	);
}

/** The FSM truth: the state each node should be in, the max seq, newest wall time. */
function fsmTruth(events: LoopTransitionEvent[]): {
	states: Map<string, string>;
	fsmSeq: number;
	latestWallTs: string | null;
} {
	const states = new Map<string, string>();
	let fsmSeq = 0;
	let latestWallTs: string | null = null;
	for (const event of [...events].sort(bySeq)) {
		states.set(event.node_id, event.to_state);
		if (event.seq > fsmSeq) fsmSeq = event.seq;
		if (latestWallTs === null || event.wall_ts > latestWallTs) latestWallTs = event.wall_ts;
	}
	return { states, fsmSeq, latestWallTs };
}

/**
 * Drift of one projected delta against the FSM truth. The watermark is the
 * delta's own when it carries one; otherwise it is derived as the longest
 * prefix of the ordered events whose fold the projected states already match.
 * `stale` is true when the watermark trails the FSM or any projected state
 * disagrees with the fold — a sabotaged or half-applied projection reports.
 */
export function computeDrift(delta: LoopGraphDelta, events: LoopTransitionEvent[], nowMs: number): DriftSection {
	const { states, fsmSeq, latestWallTs } = fsmTruth(events);
	const projected = new Map<string, string | null>();
	for (const node of delta.graph.nodes) projected.set(node.node_id, node.state ?? null);
	const declared = delta.projectedThroughSeq;
	const declaredClamped =
		typeof declared === "number" && Number.isInteger(declared) && declared >= 0 ? Math.min(declared, fsmSeq) : fsmSeq;
	let disagrees = false;
	for (const [nodeId, state] of states) {
		if (projected.get(nodeId) !== state) {
			disagrees = true;
			break;
		}
	}
	// A declared watermark never outruns the observed agreement: when the
	// projected states disagree with the fold, the honest watermark is the
	// longest fully-reflected prefix, not the claimed one.
	const projectedThroughSeq = disagrees ? Math.min(declaredClamped, prefixWatermark(events, projected)) : declaredClamped;
	const lagMs = latestWallTs === null ? 0 : Math.max(0, nowMs - Date.parse(latestWallTs));
	return { stale: projectedThroughSeq < fsmSeq || disagrees, projectedThroughSeq, fsmSeq, lagMs };
}

/**
 * The longest prefix of the ordered events whose fold the projected states
 * already match, reported as that prefix's last seq (0 when even the first
 * event is not reflected). O(N): the running mismatch count updates in O(1)
 * per event, so a 10k-node graph costs one pass, not one scan per event.
 */
function prefixWatermark(events: LoopTransitionEvent[], projected: Map<string, string | null>): number {
	const prefix = new Map<string, string>();
	let mismatch = 0;
	let watermark = 0;
	for (const event of [...events].sort(bySeq)) {
		const prev = prefix.get(event.node_id);
		const wasMatching = prev !== undefined && projected.get(event.node_id) === prev;
		prefix.set(event.node_id, event.to_state);
		const nowMatching = projected.get(event.node_id) === event.to_state;
		if (prev === undefined) {
			if (!nowMatching) mismatch += 1;
		} else if (wasMatching && !nowMatching) mismatch += 1;
		else if (!wasMatching && nowMatching) mismatch -= 1;
		if (mismatch > 0) break;
		watermark = event.seq;
	}
	return watermark;
}

/** `SUBSTRATE_LOOP_CACHE` (1, true, yes or on; any case, trimmed) enables the frontier-hint cache; anything else is off. */
function isLoopCacheEnabled(): boolean {
	return envFlag(process.env.SUBSTRATE_LOOP_CACHE);
}

/** The truth frontier as `loop-truth` reads it: the sibling's `Frontier` itself, or its ready ids when it answered otherwise. */
function toFrontierLike(raw: unknown, normalized: FrontierNode[]): Frontier {
	const record = asRecord(raw);
	if (record !== null && Array.isArray(record.ready) && Array.isArray(record.blocked) && Array.isArray(record.terminal)) {
		return raw as Frontier;
	}
	return { ready: normalized.map((node) => node.node_id), blocked: [], terminal: [] };
}

/** `graph_frontier`: the projected ready frontier (or a fresh hint) plus the drift section. */
export function graphFrontier(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: LoopTransitionEvent[],
	nowMs: number = Date.now(),
): { graph_id: string; frontier: FrontierNode[]; drift: DriftSection } | Promise<{ graph_id: string; frontier: FrontierNode[]; drift: DriftSection }> {
	if (!isLoopCacheEnabled() || deps.frontierCache === undefined) {
		const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
		return { graph_id: graph.graph_id, frontier: normalizeFrontier(deps.frontier(delta.graph, nowMs)), drift };
	}
	return graphFrontierCached(deps, deps.frontierCache, graph, events, nowMs);
}

/** The flag-on path: fresh hint first, truth behind it, repopulated after truth; cache errors fall back to truth. */
async function graphFrontierCached(
	deps: LoopGraphDeps,
	cacheDeps: FrontierCacheDeps,
	graph: LoopGraph,
	events: LoopTransitionEvent[],
	nowMs: number,
): Promise<{ graph_id: string; frontier: FrontierNode[]; drift: DriftSection }> {
	const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
	const truthRaw = deps.frontier(delta.graph, nowMs);
	const truthNodes = normalizeFrontier(truthRaw);
	const truth = toFrontierLike(truthRaw, truthNodes);
	let cached: FrontierCacheHint | null = null;
	try {
		const read = await readFrontierCache(cacheDeps.cache, graph.graph_id, nowMs, cacheDeps.maxStaleMs);
		if (read.frontier !== null) cached = { frontier: read.frontier, ageMs: read.ageMs, stale: read.stale };
	} catch {
		cached = null;
	}
	const resolved = resolveFrontier({ cached, truth, nowMs, maxStaleMs: cacheDeps.maxStaleMs });
	if (resolved.source === "truth") {
		try {
			await cacheFrontier(cacheDeps.cache, graph.graph_id, truth, cacheDeps.ttlMs, nowMs);
		} catch {
			// Repopulating is best-effort: the truth answer stands.
		}
		return { graph_id: graph.graph_id, frontier: truthNodes, drift };
	}
	return { graph_id: graph.graph_id, frontier: normalizeFrontier(resolved.frontier), drift };
}

/** `graph_health`: the projected health counts plus the drift section. */
export function graphHealth(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: LoopTransitionEvent[],
	nowMs: number = Date.now(),
): { graph_id: string; health: unknown; drift: DriftSection } {
	const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
	return { graph_id: graph.graph_id, health: deps.graphHealth(delta.graph), drift };
}

/** `graph_node_history`: the node's state chain, oldest first, plus drift. */
export function graphNodeHistory(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: ParsedLoopTransitionEvent[],
	nodeId: string,
	nowMs: number = Date.now(),
): { graph_id: string; node_id: string; history: NodeHistoryStep[]; current_state: string | null; drift: DriftSection } {
	const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
	const history = [...events]
		.filter((event) => event.node_id === nodeId)
		.sort(bySeq)
		.map((event) => ({
			seq: event.seq,
			from_state: event.from_state,
			to_state: event.to_state,
			phase: event.phase,
			wall_ts: event.wall_ts,
			actor: event.actor,
			inferred: event.inferred === true,
		}));
	const current = delta.graph.nodes.find((node) => node.node_id === nodeId);
	return {
		graph_id: graph.graph_id,
		node_id: nodeId,
		history,
		current_state: current ? (current.state ?? null) : null,
		drift,
	};
}

/**
 * `graph_blocked_by`: the transitive chain of nodes this node waits on —
 * direct blockers first, then theirs — each with its projected state. Edge
 * kinds follow the stored graph (requires | blocks | gated_by); `blocks`
 * reads as the inverse direction, so both spellings walk toward the blocker.
 * A visited set keeps cyclic edges finite; the chain order is breadth-first.
 */
export function graphBlockedBy(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: LoopTransitionEvent[],
	nodeId: string,
	nowMs: number = Date.now(),
): { graph_id: string; node_id: string; blocked_by: BlockedByLink[]; drift: DriftSection } {
	const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
	const projected = new Map(delta.graph.nodes.map((node) => [node.node_id, node]));
	const blockers = new Map<string, Array<{ node_id: string; kind: string }>>();
	const link = (waiter: string, blocker: string, kind: string) => {
		const list = blockers.get(waiter);
		if (list) list.push({ node_id: blocker, kind });
		else blockers.set(waiter, [{ node_id: blocker, kind }]);
	};
	for (const edge of delta.graph.edges) {
		if (edge.kind === "blocks") link(edge.to_node, edge.from_node, edge.kind);
		else link(edge.from_node, edge.to_node, edge.kind);
	}
	const chain: BlockedByLink[] = [];
	const seen = new Set<string>([nodeId]);
	const queue = [nodeId];
	while (queue.length > 0) {
		const current = queue.shift() as string;
		for (const blocker of blockers.get(current) ?? []) {
			if (seen.has(blocker.node_id)) continue;
			seen.add(blocker.node_id);
			queue.push(blocker.node_id);
			const node = projected.get(blocker.node_id);
			chain.push({
				node_id: blocker.node_id,
				state: node ? (node.state ?? null) : null,
				phase: node && typeof node.phase === "string" ? node.phase : null,
				kind: blocker.kind,
			});
		}
	}
	return { graph_id: graph.graph_id, node_id: nodeId, blocked_by: chain, drift };
}

/**
 * Narrow a `frontier(graph)` answer to ids, states and phases. The sibling
 * returns either the ready nodes (array) or an object carrying them under
 * `ready` (the real `Frontier` shape: ready node ids), `nodes`/`frontier`;
 * anything else yields an empty frontier, never a leak.
 */
function normalizeFrontier(raw: unknown): FrontierNode[] {
	const record = asRecord(raw);
	const list = Array.isArray(raw) ? raw : Array.isArray(record?.ready) ? record.ready : Array.isArray(record?.nodes) ? record.nodes : Array.isArray(record?.frontier) ? record.frontier : [];
	const out: FrontierNode[] = [];
	for (const entry of list) {
		if (typeof entry === "string") {
			out.push({ node_id: entry, state: null, phase: null });
			continue;
		}
		const node = asRecord(entry);
		if (node === null || typeof node.node_id !== "string") continue;
		out.push({
			node_id: node.node_id,
			state: typeof node.state === "string" ? node.state : null,
			phase: typeof node.phase === "string" ? node.phase : null,
		});
	}
	return out;
}

/** One node row in the `graph_search` reply: the search match with its measured age and loop count. */
export interface GraphSearchMatch {
	node_id: string;
	state: string | null;
	phase: string | null;
	/** Milliseconds since the node's latest transition at `nowMs`, or null when unknown. */
	ageMs: number | null;
	/** Transition count for the node (its loop count for this query). */
	loopCount: number;
}

/** The induced subgraph section of the `graph_search` reply. */
export interface GraphSearchSubgraph {
	nodes: GraphSearchMatch[];
	edges: Array<{ from_node: string; to_node: string; kind: string }>;
	empty: boolean;
}

/** What `graphSearch` accepts: conjunctive filters plus an optional subgraph request. */
export interface GraphSearchQuery {
	state?: string;
	phase?: string;
	minAgeMs?: number;
	maxAgeMs?: number;
	minLoopCount?: number;
	maxLoopCount?: number;
	/**
	 * Subgraph request: explicit `nodeIds`, or a `root` + `direction` whose
	 * blast radius seeds the subgraph. Omitted means `subgraph: null` in the
	 * reply. An unknown root seeds an empty (labelled) subgraph, never an error.
	 */
	subgraph?: { nodeIds?: string[]; root?: string; direction?: BlastRadiusDirection };
}

/** What `graphSearch` answers: matches, the applied filters echoed, and drift. */
export interface GraphSearchResult {
	graph_id: string;
	nodes: GraphSearchMatch[];
	match_count: number;
	/** True when no node matched: a labelled empty set, never an error or a fabricated row. */
	empty: boolean;
	applied_filters: GraphSearchAppliedFilters;
	subgraph: GraphSearchSubgraph | null;
	drift: DriftSection;
}

/**
 * `graph_search`: the first-class query over the projected graph — filter
 * nodes by state / phase / age / loop count and optionally extract the
 * induced subgraph, answering stuck (age over a threshold) and hot (loop
 * count at or above a threshold) questions across plugins. Age is
 * `nowMs - latest transition`; loop count is the node's transition count
 * in `events` (0 with none). Fail open: an empty result is the labelled
 * empty set above; a bad subgraph root is an empty subgraph.
 */
export function graphSearch(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	events: ParsedLoopTransitionEvent[],
	query: GraphSearchQuery,
	nowMs: number = Date.now(),
): GraphSearchResult {
	const { delta, drift } = projectWithDrift(deps, graph, events, nowMs);
	const latestMs = new Map<string, number>();
	const loopCounts = new Map<string, number>();
	for (const event of events) {
		loopCounts.set(event.node_id, (loopCounts.get(event.node_id) ?? 0) + 1);
		const parsed = Date.parse(event.wall_ts);
		if (!Number.isFinite(parsed)) continue;
		const current = latestMs.get(event.node_id);
		if (current === undefined || parsed > current) latestMs.set(event.node_id, parsed);
	}
	const searchNodesInput: GraphSearchNode[] = delta.graph.nodes.map((node) => ({
		id: node.node_id,
		state: node.state ?? null,
		phase: typeof node.phase === "string" ? node.phase : null,
		lastTransitionMs: latestMs.get(node.node_id) ?? null,
		loopCount: loopCounts.get(node.node_id) ?? 0,
	}));
	const searchEdges: GraphSearchEdge[] = delta.graph.edges.map((edge) => ({
		from: edge.from_node,
		to: edge.to_node,
		kind: edge.kind,
	}));
	const found = searchNodes(searchNodesInput, query, nowMs);
	const toMatch = (node: GraphSearchNode): GraphSearchMatch => {
		const last = typeof node.lastTransitionMs === "number" ? node.lastTransitionMs : null;
		return {
			node_id: node.id,
			state: node.state ?? null,
			phase: node.phase ?? null,
			ageMs: last !== null && Number.isFinite(nowMs) ? Math.max(0, nowMs - last) : null,
			loopCount: typeof node.loopCount === "number" ? node.loopCount : 0,
		};
	};
	const nodes = found.matches.map(toMatch);
	let subgraph: GraphSearchSubgraph | null = null;
	if (query.subgraph !== undefined) {
		const seeds =
			query.subgraph.nodeIds ??
			(typeof query.subgraph.root === "string"
				? blastRadius(searchNodesInput, searchEdges, query.subgraph.root, query.subgraph.direction ?? "both")
				: found.matches.map((node) => node.id));
		const extracted = extractSubgraph(searchNodesInput, searchEdges, seeds);
		subgraph = {
			nodes: extracted.nodes.map(toMatch),
			edges: extracted.edges.map((edge) => ({ from_node: edge.from, to_node: edge.to, kind: edge.kind ?? "" })),
			empty: extracted.empty,
		};
	}
	return {
		graph_id: graph.graph_id,
		nodes,
		match_count: nodes.length,
		empty: found.empty,
		applied_filters: found.appliedFilters,
		subgraph,
		drift,
	};
}
