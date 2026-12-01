/**
 * GSPL loop-transition projection into the graph (Phase 2, unit U1).
 *
 * Pure projection: `projectLoopTransitions(events, prior)` turns parsed
 * `loop.transition` events (`loop-event.ts`) into a `LoopGraphDelta` — the
 * nodes and edges the graph frontier consumes. It reads nothing, writes
 * nothing, and never consults a clock or RNG, so the same inputs always
 * produce the same delta (idempotent re-projection: feeding a delta back as
 * `prior` with the same events yields an equal delta, with no duplicated
 * state history and no doubled loop-back counts).
 *
 * Node identity and type. A delta node keeps the event's `node_id` verbatim
 * as `id` (scoped by `graphId`). The event carries a `phase` but no node
 * type, so `type` is derived deterministically:
 *
 *   1. a type already carried by `prior` wins;
 *   2. else the `node_id` prefix (the segment before the first `/`, `:`,
 *      `-` or `_`, lower-cased): `phase` -> "phase", `plan`/`planning` ->
 *      "plan", `workunit`/`work-unit`/`wu`/`unit`/`work`/`task` ->
 *      "workunit";
 *   3. else the node's latest phase: `discuss` -> "phase", `plan` ->
 *      "plan", `execute`/`verify`/`ship` -> "workunit";
 *   4. else (no phase known) -> "workunit", the leaf default.
 *
 * Edges. Events carry no dependency information, so `depends` edges are
 * never fabricated: they are exactly the `prior` graph edges, preserved
 * as-is (de-duplicated; store-shaped `requires`/`blocks`/`gated_by` kinds
 * normalise to `depends`). `loopback` edges are derived: when a node's
 * transition re-enters an earlier phase — `discuss < plan < execute <
 * verify < ship` regresses, whether via the `phase` sequence across the
 * node's history or via `from_state`/`to_state` naming phases — one
 * self-loop edge on that node (`from === to === node id`) is counted per
 * occurrence. Counts are recomputed from the full history on every
 * projection, never incremented onto a prior count, which is what makes
 * re-projection idempotent.
 *
 * Provenance. Every event-derived fact (node, history entry, edge) carries
 * `{ inferred, schema_version, correlation_id }`, mirrored on the fact and
 * grouped under `provenance`. Material that arrives with no header — prior
 * store rows (`graph_nodes`/`graph_edges` carry no provenance columns) —
 * is marked `provenance: "legacy"` and is never upgraded to verified.
 *
 * Persistence. `applyLoopGraphDelta` is the only writer: it persists a
 * delta through the existing `IndexStore.registerGraph` helper (no new
 * tables), upserting each node's current `state` and replacing the graph's
 * dependency edges with the delta's `depends` set (mapped to the store's
 * `requires` kind). `registerGraph` replaces edges only when `edges` is
 * supplied, so a delta with no `depends` edges passes no `edges` and
 * leaves the stored set untouched. State history is not written to
 * `graph_steps` (its `step` is a planning ordinal, not a transition
 * `seq`); it lives in the delta. Loop-back edges likewise have no
 * `EDGE_KINDS` representation, so they are not passed to `registerGraph`
 * (which would filter them); when the store offers an
 * `insertGraphEdge` hook they are handed to it, otherwise they remain
 * projection facts on the delta.
 */
import { LOOP_PHASES, type LoopPhase, type LoopTransitionEvent } from "./loop-event.ts";

/** A parsed transition event: the parser always sets `inferred`; an absent flag is treated as emitted. */
export type LoopTransition = LoopTransitionEvent & { inferred?: boolean };

/** Node kinds a projected node can be. */
export type LoopNodeType = "phase" | "plan" | "workunit";

/** Provenance class of a projected fact. `legacy` = unheaded prior material. */
export type LoopProvenanceClass = "emitted" | "inferred" | "legacy";

/** The provenance every event-derived fact carries. */
export interface LoopProvenance {
	inferred: boolean;
	schema_version: string;
	correlation_id: string;
	class: Exclude<LoopProvenanceClass, "legacy">;
}

/** A fact's provenance: the header triple, or `"legacy"` for unheaded material. */
export type LoopProvenanceValue = LoopProvenance | "legacy";

/** One appended state transition in a node's history. History only ever grows. */
export interface LoopStateHistoryEntry {
	from: string;
	to: string;
	seq: number;
	wall_ts: string;
	inferred: boolean;
	/** The event's phase, or null for legacy history that named none. */
	phase: LoopPhase | null;
	schema_version: string;
	correlation_id: string;
	idempotency_key: string;
	provenance: LoopProvenanceValue;
}

/** A projected graph node. */
export interface LoopGraphNode {
	id: string;
	graphId: string;
	type: LoopNodeType;
	state: string | null;
	/** The node's latest phase, or null when no event named one. */
	phase: LoopPhase | null;
	stateHistory: LoopStateHistoryEntry[];
	provenance: LoopProvenanceValue;
	inferred: boolean;
	schema_version: string | null;
	correlation_id: string | null;
}

/** A projected graph edge. `depends` is preserved prior structure; `loopback` is derived. */
export interface LoopGraphEdge {
	from: string;
	to: string;
	kind: "depends" | "loopback";
	count: number;
	graphId: string;
	provenance: LoopProvenanceValue;
	inferred: boolean;
	schema_version: string | null;
	correlation_id: string | null;
}

/** The store-shaped view of a delta, for consumers that read a graph (frontier, queries). */
export interface LoopGraphView {
	graph_id: string;
	nodes: Array<{ node_id: string; state: string | null; phase: string | null }>;
	edges: Array<{ from_node: string; to_node: string; kind: string }>;
}

/** The pure projection output: nodes and edges, deterministically ordered. */
export interface LoopGraphDelta {
	nodes: LoopGraphNode[];
	edges: LoopGraphEdge[];
	/**
	 * The store-shaped view of the (single, or first sorted) graph in this
	 * delta, so graph consumers can read the projection without re-shaping
	 * it. The top-level `nodes`/`edges` remain authoritative, including
	 * across multiple graphs.
	 */
	graph: LoopGraphView;
	/** The highest transition `seq` reflected in this delta, or null when there were no events. */
	projectedThroughSeq: number | null;
}

/**
 * What `projectLoopTransitions` accepts as `prior`: a previous delta, a
 * store `GraphView` (or any `{ nodes, edges }` bag in either shape), or
 * nullish for a first projection. Store-shaped rows (snake_case, no
 * provenance) are legacy material by definition.
 */
export type LoopGraphPrior =
	| LoopGraphDelta
	| { graph: LoopGraphView }
	| { graph_id?: string; nodes?: ReadonlyArray<Record<string, unknown>>; edges?: ReadonlyArray<Record<string, unknown>> }
	| null
	| undefined;

/** The plan `applyLoopGraphDelta` hands the store's `registerGraph` helper. */
export interface LoopGraphRegisterPlan {
	graph_id: string;
	nodes?: Array<{ node_id: string; state?: string | null }>;
	edges?: Array<{ from_node: string; to_node: string; kind: string }>;
}

/** The store surface `applyLoopGraphDelta` writes through: the existing helper only. */
export type LoopGraphStore = {
	registerGraph: (plan: LoopGraphRegisterPlan) => Promise<unknown>;
	/** Optional hook for kinds `registerGraph` cannot store (loop-back). */
	insertGraphEdge?: (edge: { graph_id: string; from_node: string; to_node: string; kind: string; count: number }) => Promise<unknown> | unknown;
};

/** What `applyLoopGraphDelta` reports: what it handed the store, per delta. */
export interface LoopGraphApplySummary {
	graphIds: string[];
	nodes: number;
	dependsEdges: number;
	loopbackEdges: number;
}

/** Phase order for loop-back detection: discuss < plan < execute < verify < ship. */
const PHASE_ORDER: ReadonlyArray<LoopPhase> = LOOP_PHASES;

function phaseIndex(value: string | null | undefined): number {
	if (value === null || value === undefined) return -1;
	const index = (PHASE_ORDER as readonly string[]).indexOf(value);
	return index;
}

function asPhase(value: unknown): LoopPhase | null {
	return typeof value === "string" && phaseIndex(value) >= 0 ? (value as LoopPhase) : null;
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Total deterministic order for transitions and history entries. */
function compareTransitions(a: { seq: number; wall_ts: string; from: string; to: string; correlation_id: string }, b: { seq: number; wall_ts: string; from: string; to: string; correlation_id: string }): number {
	return a.seq - b.seq || compareText(a.wall_ts, b.wall_ts) || compareText(a.from, b.from) || compareText(a.to, b.to) || compareText(a.correlation_id, b.correlation_id);
}

function nodeKey(graphId: string, id: string): string {
	return `${graphId}\u0000${id}`;
}

function edgeKey(graphId: string, from: string, to: string, kind: string): string {
	return `${graphId}\u0000${from}\u0000${to}\u0000${kind}`;
}

/** Derive a node type from its id prefix, then its latest phase. See module doc. */
export function deriveLoopNodeType(id: string, phase: LoopPhase | null | undefined): LoopNodeType {
	const prefix = id.split(/[/:\-_]/, 1)[0]?.toLowerCase() ?? "";
	if (prefix === "phase" || prefix === "phases") return "phase";
	if (prefix === "plan" || prefix === "planning") return "plan";
	if (prefix === "workunit" || prefix === "wu" || prefix === "unit" || prefix === "work" || prefix === "task") return "workunit";
	if (phase === "discuss") return "phase";
	if (phase === "plan") return "plan";
	return "workunit";
}

interface DraftNode {
	id: string;
	graphId: string;
	type: LoopNodeType | null;
	state: string | null;
	phase: LoopPhase | null;
	history: LoopStateHistoryEntry[];
	provenance: LoopProvenanceValue;
	inferred: boolean;
	schema_version: string | null;
	correlation_id: string | null;
}

function newDraft(id: string, graphId: string): DraftNode {
	return { id, graphId, type: null, state: null, phase: null, history: [], provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

function provenanceOf(event: { inferred?: boolean; schema_version: string; correlation_id: string }): LoopProvenance {
	const inferred = event.inferred === true;
	return { inferred, schema_version: event.schema_version, correlation_id: event.correlation_id, class: inferred ? "inferred" : "emitted" };
}

/** Normalise one prior history entry; unheaded entries stay legacy. */
function normaliseHistoryEntry(raw: Record<string, unknown>): LoopStateHistoryEntry | null {
	const from = typeof raw["from"] === "string" ? raw["from"] : typeof raw["from_state"] === "string" ? raw["from_state"] : null;
	const to = typeof raw["to"] === "string" ? raw["to"] : typeof raw["to_state"] === "string" ? raw["to_state"] : null;
	if (from === null || to === null) return null;
	const provenanceRaw = raw["provenance"];
	const provenance: LoopProvenanceValue =
		typeof provenanceRaw === "object" && provenanceRaw !== null
			? {
					inferred: (provenanceRaw as Record<string, unknown>)["inferred"] === true,
					schema_version: String((provenanceRaw as Record<string, unknown>)["schema_version"] ?? raw["schema_version"] ?? ""),
					correlation_id: String((provenanceRaw as Record<string, unknown>)["correlation_id"] ?? raw["correlation_id"] ?? ""),
					class: (provenanceRaw as Record<string, unknown>)["class"] === "inferred" ? "inferred" : "emitted",
				}
			: "legacy";
	const inferred = typeof raw["inferred"] === "boolean" ? raw["inferred"] : provenance !== "legacy" ? provenance.inferred : false;
	return {
		from,
		to,
		seq: typeof raw["seq"] === "number" ? raw["seq"] : 0,
		wall_ts: typeof raw["wall_ts"] === "string" ? raw["wall_ts"] : "",
		inferred,
		phase: asPhase(raw["phase"]) ?? asPhase(to) ?? asPhase(from),
		schema_version: typeof raw["schema_version"] === "string" ? raw["schema_version"] : provenance !== "legacy" ? provenance.schema_version : "",
		correlation_id: typeof raw["correlation_id"] === "string" ? raw["correlation_id"] : provenance !== "legacy" ? provenance.correlation_id : "",
		idempotency_key: typeof raw["idempotency_key"] === "string" ? raw["idempotency_key"] : "",
		provenance,
	};
}

interface PriorEdge {
	graphId: string;
	from: string;
	to: string;
	kind: "depends" | "loopback";
	count: number;
	provenance: LoopProvenanceValue;
	inferred: boolean;
	schema_version: string | null;
	correlation_id: string | null;
}

/** Normalise one prior edge from either the delta shape or the store shape. */
function normalisePriorEdge(raw: Record<string, unknown>, fallbackGraphId: string | null): PriorEdge | null {
	const from = typeof raw["from"] === "string" ? raw["from"] : typeof raw["from_node"] === "string" ? raw["from_node"] : null;
	const to = typeof raw["to"] === "string" ? raw["to"] : typeof raw["to_node"] === "string" ? raw["to_node"] : null;
	if (from === null || to === null) return null;
	const kindRaw = typeof raw["kind"] === "string" ? raw["kind"] : "depends";
	const kind: PriorEdge["kind"] = kindRaw === "loopback" ? "loopback" : "depends";
	const provenanceRaw = raw["provenance"];
	const provenance: LoopProvenanceValue =
		typeof provenanceRaw === "object" && provenanceRaw !== null
			? {
					inferred: (provenanceRaw as Record<string, unknown>)["inferred"] === true,
					schema_version: String((provenanceRaw as Record<string, unknown>)["schema_version"] ?? ""),
					correlation_id: String((provenanceRaw as Record<string, unknown>)["correlation_id"] ?? ""),
					class: (provenanceRaw as Record<string, unknown>)["class"] === "inferred" ? "inferred" : "emitted",
				}
			: "legacy";
	return {
		graphId: typeof raw["graphId"] === "string" ? raw["graphId"] : typeof raw["graph_id"] === "string" ? raw["graph_id"] : (fallbackGraphId ?? ""),
		from,
		to,
		kind,
		count: typeof raw["count"] === "number" && raw["count"] > 0 ? raw["count"] : 1,
		provenance,
		inferred: typeof raw["inferred"] === "boolean" ? raw["inferred"] : provenance !== "legacy" ? provenance.inferred : false,
		schema_version: typeof raw["schema_version"] === "string" ? raw["schema_version"] : provenance !== "legacy" ? provenance.schema_version : null,
		correlation_id: typeof raw["correlation_id"] === "string" ? raw["correlation_id"] : provenance !== "legacy" ? provenance.correlation_id : null,
	};
}

/**
 * Count loop-backs in one node's sorted history. A transition loops back
 * when the phase it re-enters (its `to_state` if that names a phase, else
 * its `phase`) is earlier than the highest phase the node had already
 * reached — including a `from_state` that names a phase, so a single
 * `verify -> execute` transition counts on its own.
 */
function countLoopbacks(history: ReadonlyArray<LoopStateHistoryEntry>): number {
	let count = 0;
	let maxSeen = -1;
	for (const entry of history) {
		const fromIdx = phaseIndex(entry.from);
		const toIdx = phaseIndex(entry.to);
		const phaseIdx = phaseIndex(entry.phase);
		const priorMax = Math.max(maxSeen, fromIdx);
		const reentered = toIdx >= 0 ? toIdx : phaseIdx;
		if (reentered >= 0 && priorMax >= 0 && reentered < priorMax) count += 1;
		maxSeen = Math.max(maxSeen, fromIdx, toIdx, phaseIdx);
	}
	return count;
}

/**
 * Project parsed transition events into a graph delta, on top of `prior`.
 * Pure and deterministic: outputs are sorted (nodes by graph then id,
 * edges by graph/kind/from/to, history chronologically), and re-projecting
 * the same events over the returned delta is a no-op.
 */
export function projectLoopTransitions(events: ReadonlyArray<LoopTransition>, prior?: LoopGraphPrior): LoopGraphDelta {
	const drafts = new Map<string, DraftNode>();
	const depends = new Map<string, PriorEdge>();
	const priorLoopbacks = new Map<string, PriorEdge>();

	// A sibling-shaped prior (`{ graph }` with no top-level nodes/edges) reads
	// through its graph view; all other priors read their top level.
	const priorRecord = prior as { nodes?: ReadonlyArray<Record<string, unknown>>; edges?: ReadonlyArray<Record<string, unknown>>; graph?: LoopGraphView } | null | undefined;
	const priorNodes = (priorRecord?.nodes ?? priorRecord?.graph?.nodes ?? []) as ReadonlyArray<Record<string, unknown>>;
	const priorGraphId = prior && "graph_id" in prior && typeof prior.graph_id === "string" ? prior.graph_id : (priorRecord?.graph?.graph_id ?? null);
	for (const raw of priorNodes) {
		const id = typeof raw["id"] === "string" ? raw["id"] : typeof raw["node_id"] === "string" ? raw["node_id"] : null;
		if (id === null) continue;
		const graphId = typeof raw["graphId"] === "string" ? raw["graphId"] : typeof raw["graph_id"] === "string" ? raw["graph_id"] : (priorGraphId ?? (events[0]?.graph_id ?? ""));
		const key = nodeKey(graphId, id);
		if (drafts.has(key)) continue;
		const draft = newDraft(id, graphId);
		const typeRaw = raw["type"];
		draft.type = typeRaw === "phase" || typeRaw === "plan" || typeRaw === "workunit" ? typeRaw : null;
		draft.state = typeof raw["state"] === "string" ? raw["state"] : null;
		draft.phase = asPhase(raw["phase"]);
		const historyRaw = Array.isArray(raw["stateHistory"]) ? raw["stateHistory"] : Array.isArray(raw["state_history"]) ? raw["state_history"] : [];
		for (const entryRaw of historyRaw) {
			const entry = normaliseHistoryEntry(entryRaw as Record<string, unknown>);
			if (entry) draft.history.push(entry);
		}
		if (draft.history.length > 0) {
			const provenanceRaw = raw["provenance"];
			draft.provenance =
				typeof provenanceRaw === "object" && provenanceRaw !== null
					? {
							inferred: (provenanceRaw as Record<string, unknown>)["inferred"] === true,
							schema_version: String((provenanceRaw as Record<string, unknown>)["schema_version"] ?? ""),
							correlation_id: String((provenanceRaw as Record<string, unknown>)["correlation_id"] ?? ""),
							class: (provenanceRaw as Record<string, unknown>)["class"] === "inferred" ? "inferred" : "emitted",
						}
					: draft.history[draft.history.length - 1]?.provenance ?? "legacy";
			draft.inferred = typeof raw["inferred"] === "boolean" ? raw["inferred"] : draft.provenance !== "legacy" ? draft.provenance.inferred : false;
			draft.schema_version = typeof raw["schema_version"] === "string" ? raw["schema_version"] : draft.provenance !== "legacy" ? draft.provenance.schema_version : null;
			draft.correlation_id = typeof raw["correlation_id"] === "string" ? raw["correlation_id"] : draft.provenance !== "legacy" ? draft.provenance.correlation_id : null;
		}
		drafts.set(key, draft);
	}

	const priorEdges = (priorRecord?.edges ?? priorRecord?.graph?.edges ?? []) as ReadonlyArray<Record<string, unknown>>;
	for (const raw of priorEdges) {
		const edge = normalisePriorEdge(raw, priorGraphId);
		if (!edge) continue;
		const key = edgeKey(edge.graphId, edge.from, edge.to, edge.kind);
		if (edge.kind === "loopback") {
			if (!priorLoopbacks.has(key)) priorLoopbacks.set(key, edge);
		} else if (!depends.has(key)) {
			depends.set(key, edge);
		}
	}

	const sortedEvents = [...events].sort((a, b) =>
		compareTransitions(
			{ seq: a.seq, wall_ts: a.wall_ts, from: a.from_state, to: a.to_state, correlation_id: a.correlation_id },
			{ seq: b.seq, wall_ts: b.wall_ts, from: b.from_state, to: b.to_state, correlation_id: b.correlation_id },
		),
	);
	for (const event of sortedEvents) {
		const key = nodeKey(event.graph_id, event.node_id);
		let draft = drafts.get(key);
		if (!draft) {
			draft = newDraft(event.node_id, event.graph_id);
			drafts.set(key, draft);
		}
		const provenance = provenanceOf(event);
		const entry: LoopStateHistoryEntry = {
			from: event.from_state,
			to: event.to_state,
			seq: event.seq,
			wall_ts: event.wall_ts,
			inferred: provenance.inferred,
			phase: event.phase,
			schema_version: event.schema_version,
			correlation_id: event.correlation_id,
			idempotency_key: event.idempotency_key,
			provenance,
		};
		// Idempotent re-projection: a transition already in history is not appended again.
		const duplicate = draft.history.some((existing) => compareTransitions(existing, entry) === 0 && existing.from === entry.from && existing.to === entry.to && existing.inferred === entry.inferred && existing.idempotency_key === entry.idempotency_key);
		if (!duplicate) draft.history.push(entry);
	}

	const nodes: LoopGraphNode[] = [...drafts.values()].map((draft) => {
		draft.history.sort(compareTransitions);
		const latest = draft.history[draft.history.length - 1];
		if (latest) {
			draft.state = latest.to;
			draft.phase = latest.phase ?? draft.phase;
			draft.provenance = latest.provenance;
			draft.inferred = latest.inferred;
			draft.schema_version = latest.schema_version;
			draft.correlation_id = latest.correlation_id;
		}
		return {
			id: draft.id,
			graphId: draft.graphId,
			type: draft.type ?? deriveLoopNodeType(draft.id, draft.phase),
			state: draft.state,
			phase: draft.phase,
			stateHistory: draft.history,
			provenance: draft.provenance,
			inferred: draft.inferred,
			schema_version: draft.schema_version,
			correlation_id: draft.correlation_id,
		};
	});
	nodes.sort((a, b) => compareText(a.graphId, b.graphId) || compareText(a.id, b.id));

	const edges: LoopGraphEdge[] = [...depends.values()].map((edge) => ({
		from: edge.from,
		to: edge.to,
		kind: "depends" as const,
		count: edge.count,
		graphId: edge.graphId,
		provenance: edge.provenance,
		inferred: edge.inferred,
		schema_version: edge.schema_version,
		correlation_id: edge.correlation_id,
	}));

	for (const node of nodes) {
		const computed = countLoopbacks(node.stateHistory);
		const priorEdge = priorLoopbacks.get(edgeKey(node.graphId, node.id, node.id, "loopback"));
		const hasUnknownPhase = node.stateHistory.some((entry) => entry.phase === null);
		// Recomputed counts are authoritative once history names phases; a prior
		// count is the only evidence left when it does not (legacy history, or a
		// preserved edge over an empty store-derived history).
		const count = computed > 0 && !hasUnknownPhase ? computed : Math.max(computed, priorEdge?.count ?? 0);
		if (count <= 0) continue;
		edges.push({
			from: node.id,
			to: node.id,
			kind: "loopback",
			count,
			graphId: node.graphId,
			provenance: node.provenance,
			inferred: node.inferred,
			schema_version: node.schema_version,
			correlation_id: node.correlation_id,
		});
	}
	// A preserved loop-back whose node is not in the projection (prior-only
	// node dropped from `prior.nodes` handling above cannot occur for delta
	// priors, but a store prior may carry edges for unseen nodes) is kept.
	for (const edge of priorLoopbacks.values()) {
		if (!nodes.some((node) => node.graphId === edge.graphId && node.id === edge.from)) {
			edges.push({ from: edge.from, to: edge.to, kind: "loopback", count: edge.count, graphId: edge.graphId, provenance: edge.provenance, inferred: edge.inferred, schema_version: edge.schema_version, correlation_id: edge.correlation_id });
		}
	}
	edges.sort((a, b) => compareText(a.graphId, b.graphId) || compareText(a.kind, b.kind) || compareText(a.from, b.from) || compareText(a.to, b.to));

	const graphIds = [...new Set(nodes.map((node) => node.graphId))].sort(compareText);
	const graphId = graphIds[0] ?? priorGraphId ?? "";
	const graph: LoopGraphView = {
		graph_id: graphId,
		nodes: nodes.filter((node) => node.graphId === graphId).map((node) => ({ node_id: node.id, state: node.state, phase: node.phase })),
		edges: edges.filter((edge) => edge.graphId === graphId).map((edge) => ({ from_node: edge.from, to_node: edge.to, kind: edge.kind })),
	};
	const projectedThroughSeq = sortedEvents.length > 0 ? Math.max(...sortedEvents.map((event) => event.seq)) : null;
	return { nodes, edges, graph, projectedThroughSeq };
}

/**
 * Persist a delta through `store.registerGraph` only (no new tables).
 * See the module doc for the kind mapping and the loop-back handling.
 */
export async function applyLoopGraphDelta(store: LoopGraphStore, delta: LoopGraphDelta): Promise<LoopGraphApplySummary> {
	const graphIds = [...new Set([...delta.nodes.map((node) => node.graphId), ...delta.edges.map((edge) => edge.graphId)].filter((graphId) => graphId.length > 0))].sort(compareText);
	let dependsEdges = 0;
	let loopbackEdges = 0;
	for (const graphId of graphIds) {
		const nodes = delta.nodes.filter((node) => node.graphId === graphId);
		const depends = delta.edges.filter((edge) => edge.graphId === graphId && edge.kind === "depends");
		const loopbacks = delta.edges.filter((edge) => edge.graphId === graphId && edge.kind === "loopback");
		dependsEdges += depends.length;
		loopbackEdges += loopbacks.length;
		const plan = {
			graph_id: graphId,
			nodes: nodes.map((node) => ({ node_id: node.id, state: node.state })),
			// Omitting `edges` leaves the stored set untouched; supplying it is
			// the authoritative set, which the delta already preserved.
			...(depends.length > 0 ? { edges: depends.map((edge) => ({ from_node: edge.from, to_node: edge.to, kind: "requires" })) } : {}),
		};
		// `state` is the free-form `to_state` text the `state` column holds, and
		// the depends->requires mapping is the store's closed kind set.
		await store.registerGraph(plan as never);
		if (store.insertGraphEdge) {
			for (const edge of loopbacks) {
				await store.insertGraphEdge({ graph_id: graphId, from_node: edge.from, to_node: edge.to, kind: "loopback", count: edge.count });
			}
		}
	}
	return { graphIds, nodes: delta.nodes.length, dependsEdges, loopbackEdges };
}
