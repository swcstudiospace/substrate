/**
 * GSPL Swarm feed (unit 5): A01 work-unit assignment envelopes become graph
 * nodes, and the frontier answers delegation.
 *
 * `swarmAssignmentToNodes` turns one task-assignment envelope — a single
 * work unit with its plan steps and the units it depends on — into one
 * graph node (type `workunit`) plus its `depends` edges. The node keeps the
 * envelope's `unitId` verbatim as `id` (scoped by `graphId`), exactly as
 * `projectLoopTransitions` keeps an event's `node_id`. Plan steps ride on
 * the node as metadata (`metadata.plan`), copied verbatim, so an A01 plan
 * can be read back off the graph.
 *
 * Edges are never fabricated beyond the envelope: one `depends` edge per
 * `dependsOn` entry, running from the dependent to what it needs (`from`
 * depends on `to` — the direction the frontier reads), de-duplicated in
 * envelope order. A `dependsOn` id the feed has not seen still yields its
 * edge: the edge's other endpoint is carried as data, never a node invented
 * to match. Nothing else is emitted — no gates, no orderings, no peers.
 *
 * An envelope without a `graphId` is refused with a typed refusal
 * (`missing-graph-id`), never defaulted: a feed node without a graph would
 * be unscoped and unqueryable, so the caller must name the graph. The
 * envelope's `correlationId` is carried through onto the node, its
 * provenance, and every edge, mirroring how `projectLoopTransitions` fans
 * one event's header out over all the facts it produces.
 *
 * `delegationFromFrontier` is the other half of the feed: the graph
 * frontier already classifies every node as ready, blocked or terminal, and
 * a `ready` node is a unit whose dependencies are all finished — so it is
 * delegable. Delegation is the ready list, in frontier order, as `{ unitId }`
 * items. Blocked and terminal nodes are never delegated here.
 *
 * Pure: no I/O, no clock, no RNG. The same envelope always produces the
 * same node and edges.
 */
import { LOOP_TRANSITION_SCHEMA_VERSION } from "./loop-event.ts";
import type { LoopGraphEdge, LoopGraphNode, LoopProvenance } from "./loop-graph.ts";

/** The closed set of refusal codes `swarmAssignmentToNodes` can carry. */
export const SWARM_FEED_REFUSAL_CODES = ["missing-graph-id"] as const;
export type SwarmFeedRefusalCode = (typeof SWARM_FEED_REFUSAL_CODES)[number];

/** A refusal: `code` from the closed set; `field` names the offending field. */
export interface SwarmFeedRefusal {
	code: SwarmFeedRefusalCode;
	field?: string;
	message: string;
}

/**
 * One A01 task-assignment envelope: a work unit, its plan, and what it
 * depends on. `graphId` is optional only so that its absence is a value the
 * function can refuse with a typed code; an envelope without one is never
 * accepted and its graph is never guessed.
 */
export interface SwarmAssignment {
	graphId?: string;
	unitId: string;
	correlationId: string;
	plan: string[];
	dependsOn: string[];
}

/** Node metadata the feed carries: the assignment's plan steps, verbatim. */
export interface SwarmFeedNodeMetadata {
	plan: string[];
}

/** A feed node: the projected work-unit node plus its envelope metadata. */
export interface SwarmFeedNode extends LoopGraphNode {
	metadata: SwarmFeedNodeMetadata;
}

/** What `swarmAssignmentToNodes` returns. */
export type SwarmAssignmentProjection = { type: "projected"; node: SwarmFeedNode; edges: LoopGraphEdge[] } | { type: "refused"; reason: SwarmFeedRefusal };

/** The slice of a frontier the delegation half reads. */
export interface FrontierView {
	ready: ReadonlyArray<string>;
}

/** One delegation: a ready unit that may be handed to an agent. */
export interface Delegation {
	unitId: string;
}

function refused(field: string, message: string): SwarmAssignmentProjection {
	return { type: "refused", reason: { code: "missing-graph-id", field, message } };
}

/**
 * Project one assignment envelope into a work-unit node and its `depends`
 * edges. Refused — typed, with code `missing-graph-id` — when the envelope
 * carries no `graphId`: the graph is the envelope's to name, never a guess.
 * Otherwise one node (type `workunit`, plan steps as `metadata.plan`) and
 * one de-duplicated `depends` edge per `dependsOn` entry, in envelope
 * order; the envelope's `correlationId` threads through every fact.
 */
export function swarmAssignmentToNodes(assignment: SwarmAssignment): SwarmAssignmentProjection {
	if (typeof assignment.graphId !== "string" || assignment.graphId.length === 0) {
		return refused("graphId", "Swarm assignment envelope carries no graphId; refusing rather than guessing the graph.");
	}
	const graphId = assignment.graphId;
	const provenanceOf = (): LoopProvenance => ({ inferred: false, schema_version: LOOP_TRANSITION_SCHEMA_VERSION, correlation_id: assignment.correlationId, class: "emitted" });
	const node: SwarmFeedNode = {
		id: assignment.unitId,
		graphId,
		type: "workunit",
		state: null,
		phase: null,
		stateHistory: [],
		provenance: provenanceOf(),
		inferred: false,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
		correlation_id: assignment.correlationId,
		metadata: { plan: [...assignment.plan] },
	};
	const seen = new Set<string>();
	const edges: LoopGraphEdge[] = [];
	for (const dependency of assignment.dependsOn) {
		if (seen.has(dependency)) continue;
		seen.add(dependency);
		edges.push({
			from: assignment.unitId,
			to: dependency,
			kind: "depends",
			count: 1,
			graphId,
			provenance: provenanceOf(),
			inferred: false,
			schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
			correlation_id: assignment.correlationId,
		});
	}
	return { type: "projected", node, edges };
}

/**
 * Answer delegation from a frontier: every `ready` node is a unit whose
 * dependencies are all finished, so each one is delegable — returned, in
 * frontier order, as `{ unitId }` items. Blocked and terminal nodes are
 * never delegated through this feed.
 */
export function delegationFromFrontier(frontier: FrontierView): Delegation[] {
	return frontier.ready.map((unitId) => ({ unitId }));
}
