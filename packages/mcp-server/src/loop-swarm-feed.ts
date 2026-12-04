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
import { LOOP_TRANSITION_SCHEMA_VERSION, type LoopPhase, type LoopTransitionEvent } from "./loop-event.ts";
import { frontierPosition, type FrontierPosition, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";
import type { LoopGraphEdge, LoopGraphNode, LoopProvenance } from "./loop-graph.ts";
import { hostedActor, parseHostedActor, type HostedRecordResult } from "./loop-pstack.ts";
import type { DriftSection } from "./loop-graph-query.ts";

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

/**
 * Lane run-start brief (S4 4.3 lane recall at dispatch). Additive and
 * fail-open: every field here is new, existing brief/feed shapes and their
 * field order are untouched, and the A01 run-start brief's `graphId`
 * contract is carried through unchanged — only the workbook digest and
 * the frontier position are added.
 *
 * The workbook digest comes from an injected lookup (the workbook
 * registry lives in another lane and is deliberately not implemented
 * here): a returned digest is rendered verbatim, an explicit no-workbook
 * answer renders `none-assigned` (never a fabricated digest), and an
 * absent or throwing lookup renders the labelled `unavailable` marker so
 * the brief still carries the frontier position. The frontier position
 * reuses `planWaves` output via `frontierPosition`.
 */

/** Marker rendered when the lookup ran and no workbook is registered for the node. */
export const WORKBOOK_DIGEST_NONE_ASSIGNED = "none-assigned" as const;

/** Marker rendered when no digest lookup is available (absent or throwing). */
export const WORKBOOK_DIGEST_UNAVAILABLE = "unavailable" as const;

/** How the rendered workbook digest was resolved. */
export type WorkbookDigestStatus = "assigned" | "none-assigned" | "unavailable";

/**
 * Injected workbook-digest lookup, defined here as an interface only —
 * the registry that answers it is owned by another lane. Returns the
 * node's workbook digest, or null/undefined when none is registered.
 * May throw; the brief treats a throw as `unavailable`, never as fatal.
 */
export interface WorkbookDigestLookup {
	digestForNode(nodeId: string): string | null | undefined;
}

/** A lookup supplied as a bare function instead of an object. */
export type WorkbookDigestLookupFn = (nodeId: string) => string | null | undefined;

/** Either lookup shape an injected caller may supply. */
export type WorkbookDigestLookupInput = WorkbookDigestLookup | WorkbookDigestLookupFn;

/** A resolved workbook digest: the value to render plus how it was resolved. */
export interface WorkbookDigestResolution {
	digest: string;
	status: WorkbookDigestStatus;
}

/**
 * Resolve the workbook digest for `nodeId` from an injected lookup.
 * Fail-open and total: no lookup (or a throwing one) yields
 * `unavailable`; a lookup that answers with no digest yields
 * `none-assigned`; any non-empty answer is carried verbatim.
 */
export function resolveWorkbookDigest(
	lookup: WorkbookDigestLookupInput | null | undefined,
	nodeId: string,
): WorkbookDigestResolution {
	if (lookup === null || lookup === undefined) {
		return { digest: WORKBOOK_DIGEST_UNAVAILABLE, status: "unavailable" };
	}
	let answer: string | null | undefined;
	try {
		answer = typeof lookup === "function" ? lookup(nodeId) : lookup.digestForNode(nodeId);
	} catch {
		return { digest: WORKBOOK_DIGEST_UNAVAILABLE, status: "unavailable" };
	}
	if (typeof answer === "string" && answer.length > 0) return { digest: answer, status: "assigned" };
	return { digest: WORKBOOK_DIGEST_NONE_ASSIGNED, status: "none-assigned" };
}

/** Input to `laneRunStartBrief`. All fields beyond the node are optional. */
export interface LaneRunStartBriefInput {
	/** The graph id, carried unchanged from the A01 run-start brief. */
	graphId: string;
	/** The lane's node (work unit) id. */
	nodeId: string;
	/** DAG nodes for the frontier position; defaults to just this node. */
	nodes?: readonly WaveNode[];
	/** DAG edges for the frontier position; defaults to none. */
	edges?: readonly WaveEdge[];
	/** Ids already done, for the deps done/pending counts. */
	doneNodeIds?: readonly string[];
	/** Injected workbook-digest lookup; absent means `unavailable`. */
	workbookDigestLookup?: WorkbookDigestLookupInput | null;
}

/** A lane's run-start brief: graph id plus the two additive S4 4.3 fields. */
export interface LaneRunStartBrief {
	graphId: string;
	nodeId: string;
	workbookDigest: string;
	workbookDigestStatus: WorkbookDigestStatus;
	frontier: FrontierPosition;
	depsDone: number;
	depsPending: number;
	/** The rendered brief text; `renderLaneRunStartBrief` reproduces it. */
	text: string;
}

/** Render a lane run-start brief as labelled plain text. */
export function renderLaneRunStartBrief(brief: LaneRunStartBrief): string {
	const lines = [
		"[run-start brief]",
		`graph: ${brief.graphId}`,
		`node: ${brief.nodeId}`,
		`workbook_digest: ${brief.workbookDigest}`,
		`workbook_digest_status: ${brief.workbookDigestStatus}`,
		`frontier_wave: ${brief.frontier.wave}`,
		`frontier_waves: ${brief.frontier.waveCount}`,
		`frontier_deps_done: ${brief.depsDone}`,
		`frontier_deps_pending: ${brief.depsPending}`,
		`frontier_done: ${brief.frontier.done}`,
		`frontier_pending: ${brief.frontier.pending}`,
	];
	return lines.join("\n");
}

/**
 * Build a lane's run-start brief: the A01 `graphId` unchanged, the node's
 * workbook digest (or an explicit marker) from the injected lookup, and
 * the frontier position from `planWaves` output. Never throws on a
 * missing/throwing lookup or a malformed graph — it degrades to the
 * labelled markers and counts instead.
 */
export function laneRunStartBrief(input: LaneRunStartBriefInput): LaneRunStartBrief {
	const nodeId = input.nodeId;
	const nodes = input.nodes ?? [{ id: nodeId }];
	const edges = input.edges ?? [];
	const frontier = frontierPosition(nodes, edges, nodeId, input.doneNodeIds ?? []);
	const resolution = resolveWorkbookDigest(input.workbookDigestLookup, nodeId);
	const brief: LaneRunStartBrief = {
		graphId: input.graphId,
		nodeId,
		workbookDigest: resolution.digest,
		workbookDigestStatus: resolution.status,
		frontier,
		depsDone: frontier.depsDone,
		depsPending: frontier.depsPending,
		text: "",
	};
	brief.text = renderLaneRunStartBrief(brief);
	return brief;
}
/**
 * Hosted transition logs — Swarm stage mapper and side-by-side health
 * view (S7 7.1). The Swarm workflow FSM stays authoritative; this section
 * records its stage transitions as loop transition events with the
 * origin preserved (`swarm:<stage>` in both the actor and `to_state`),
 * reusing the hosted-origin surface from `loop-pstack.ts`, and answers
 * one query surface that shows a node's Ultrathink phase, its Swarm
 * stage and its pstack run state side by side. It never drives either
 * sibling FSM.
 *
 * Stage vocabulary (the Swarm WorkflowStage set, in lifecycle order):
 * - `queued`: work created, not yet assigned -> `discuss` (pre-execution triage).
 * - `dispatched`: assigned to an agent, plan about to run -> `plan`.
 * - `running`: actively executing -> `execute`.
 * - `blocked` / `failed`: non-terminal, needing attention -> `verify`
 *   (never shipped: a failed unit is not a successful outcome).
 * - `completed` / `cancelled`: terminal, no work remaining -> `ship`.
 *   `cancelled` groups with `completed` because a cancelled unit will
 *   not be resumed.
 */

/** The Swarm WorkflowStage values, in lifecycle order. Closed: anything else is refused typed. */
export const SWARM_WORKFLOW_STAGES = ["queued", "dispatched", "running", "blocked", "completed", "failed", "cancelled"] as const;

/** A Swarm workflow stage. */
export type SwarmWorkflowStage = (typeof SWARM_WORKFLOW_STAGES)[number];

/** Stage -> loop phase. Exhaustive over `SwarmWorkflowStage` by construction. */
const SWARM_STAGE_PHASE_MAP: Record<SwarmWorkflowStage, LoopPhase> = {
	queued: "discuss",
	dispatched: "plan",
	running: "execute",
	blocked: "verify",
	failed: "verify",
	completed: "ship",
	cancelled: "ship",
};

/** Input to `recordSwarmLoopEvent`. `fromState` is the sibling FSM's reported predecessor; never fabricated here. */
export interface SwarmLoopEventInput {
	graphId: string;
	nodeId: string;
	stage: SwarmWorkflowStage;
	fromState: string;
	correlationId: string;
	seq: number;
	wallTs: string;
	idempotencyKey: string;
}

/**
 * Record one Swarm workflow-stage transition as a loop transition event:
 * the phase comes from {@link SWARM_STAGE_PHASE_MAP}, the actor is
 * `swarm:<stage>` and `to_state` is `swarm:<stage>`, so the origin is
 * preserved. A stage outside `SwarmWorkflowStage` is refused typed with
 * code `unknown-origin-value`, naming the received stage — never coerced
 * to a phase. Records only; writes no FSM state.
 */
export function recordSwarmLoopEvent(input: SwarmLoopEventInput): HostedRecordResult {
	const phase = SWARM_STAGE_PHASE_MAP[input.stage];
	if (phase === undefined) {
		return { type: "refused", reason: { code: "unknown-origin-value", origin: "swarm", message: `unknown swarm origin value: ${String(input.stage)}` } };
	}
	const event: LoopTransitionEvent = {
		graph_id: input.graphId,
		node_id: input.nodeId,
		phase,
		from_state: input.fromState,
		to_state: `swarm:${input.stage}`,
		correlation_id: input.correlationId,
		actor: hostedActor("swarm", input.stage),
		evidence_refs: [],
		idempotency_key: input.idempotencyKey,
		wall_ts: input.wallTs,
		seq: input.seq,
		schema_version: LOOP_TRANSITION_SCHEMA_VERSION,
	};
	return { type: "recorded", event };
}

/** One node's three lanes in the hosted health answer: Ultrathink phase, Swarm stage, pstack run state. */
export interface HostedNodeHealth {
	node_id: string;
	/** The node's Ultrathink loop phase (latest non-hosted event), or null when none has been recorded. */
	ultrathink_phase: LoopPhase | null;
	/** The latest Swarm stage value (without the `swarm:` prefix), or null when no Swarm transition has been recorded. */
	swarm_stage: string | null;
	/** The latest pstack host-state value (without the `pstack:` prefix), or null when no pstack transition has been recorded. */
	pstack_state: string | null;
}

/** What `graphHealthWithHostedTransitions` answers: the health value and the hosted lanes, plus drift on every answer. */
export interface HostedGraphHealth {
	graph_id: string;
	health: unknown;
	nodes: HostedNodeHealth[];
	drift: DriftSection | null;
}

/** The hosted lanes for one node, folded from its events in (seq, wall_ts) order. */
function hostedLanesFor(nodeEvents: LoopTransitionEvent[]): HostedNodeHealth {
	let ultrathinkPhase: LoopPhase | null = null;
	let swarmStage: string | null = null;
	let pstackState: string | null = null;
	const ordered = [...nodeEvents].sort((a, b) => a.seq - b.seq || a.wall_ts.localeCompare(b.wall_ts));
	for (const event of ordered) {
		const parsed = parseHostedActor(event.actor) ?? parseHostedActor(event.to_state);
		if (parsed === null) {
			const colon = event.actor.indexOf(":");
			if (colon > 0) continue;
			ultrathinkPhase = event.phase;
			continue;
		}
		if (parsed.origin === "swarm") swarmStage = parsed.value;
		else pstackState = parsed.value;
	}
	return { node_id: nodeEvents[0]?.node_id ?? "", ultrathink_phase: ultrathinkPhase, swarm_stage: swarmStage, pstack_state: pstackState };
}

/**
 * `graph_health` sibling view: the injected `health` value (as
 * `graphHealth` computes it from the projected graph) plus, side by side
 * per node, the Ultrathink phase, the Swarm stage and the pstack run
 * state, with origins intact (values are the origin-prefixed values
 * without their prefix; the recorded events keep `swarm:<stage>` /
 * `pstack:<state>` in actor and `to_state`). The `drift` section is kept
 * on every answer, echoed verbatim from the caller. Pure lens: it reads
 * events and writes no FSM state. Nodes are sorted by id; events whose
 * actor carries an unknown origin prefix are not attributed to any lane.
 */
export function graphHealthWithHostedTransitions(input: {
	graphId: string;
	events: LoopTransitionEvent[];
	health?: unknown;
	drift?: DriftSection | null;
}): HostedGraphHealth {
	const byNode = new Map<string, LoopTransitionEvent[]>();
	for (const event of input.events) {
		const list = byNode.get(event.node_id) ?? [];
		list.push(event);
		byNode.set(event.node_id, list);
	}
	const nodes = [...byNode.keys()].sort().map((nodeId) => {
		const lanes = hostedLanesFor(byNode.get(nodeId) ?? []);
		lanes.node_id = nodeId;
		return lanes;
	});
	return { graph_id: input.graphId, health: input.health ?? null, nodes, drift: input.drift ?? null };
}
