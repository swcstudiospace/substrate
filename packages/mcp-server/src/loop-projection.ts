/**
 * GSPL loop node metadata enrichment (Phase 2, unit U4): a richer projection
 * over transition payloads, without new store tables.
 *
 * `enrichNodeMetadata(node, transitions)` returns a copy of a projected
 * `LoopGraphNode` carrying `metadata` derived only from that node's own
 * transition history — the transitions whose `node_id` is the node's id
 * (and whose `graph_id` matches the node's graph, when the node names
 * one). Everything else in the input is ignored. The function is pure,
 * deterministic and read-only: it never mutates the node or the
 * transitions array, never consults a clock or RNG, and produces no
 * store writes.
 *
 * Metadata fields (all derived, never invented):
 *
 * - `planName`: the plan identity a transition carries in its
 *   `evidence_refs` as a `plan:<name>` ref. The latest such ref in the
 *   node's chronological order wins. Omitted entirely when no own
 *   transition carries one — a plan name is never guessed from a node
 *   id, a phase, or an evidence id.
 * - `outcome`: the latest own transition's `to_state`, but only when
 *   that state is terminal per `TERMINAL_STATES` (the frontier's
 *   declared policy: `complete`, `completed`, `done`, `shipped`,
 *   `passed`, `verified`, matched case-insensitively). Omitted for
 *   non-terminal nodes; the value is the `to_state` verbatim.
 * - `reworkCount`: how many of the node's transitions loop back —
 *   re-enter a phase earlier than the highest phase the node had
 *   already reached (phases ordered discuss < plan < execute < verify
 *   < ship; a transition's re-entered phase is its `to_state` when that
 *   names a phase, else its `phase`; a `from_state` naming a phase
 *   raises the reached maximum first, so one `verify -> execute`
 *   transition counts on its own). This is the same rule the graph
 *   projection (`loop-graph.ts`) uses to count `loopback` edges, so
 *   the count agrees with the projected edges. Always present: the
 *   loop-back count of an empty history is honestly zero.
 * - `lastCorrelationId`: the latest own transition's
 *   `correlation_id`. Omitted when the node has no own transitions.
 *
 * Chronological order is the projection's total order (`seq`, then
 * `wall_ts`, then `from_state`/`to_state`/`correlation_id`), applied
 * to a copy, so the result does not depend on the input array's order.
 */
import { TERMINAL_STATES } from "../../graph/src/frontier.ts";
import { LOOP_PHASES, type LoopPhase } from "./loop-event.ts";
import type { LoopGraphNode, LoopTransition } from "./loop-graph.ts";

/** The evidence ref prefix that carries a plan name: `plan:<name>`. */
export const PLAN_EVIDENCE_REF_PREFIX = "plan:";

/** Metadata derived for one projected node from its own transitions. */
export interface LoopNodeMetadata {
	/** The plan identity from the latest `plan:<name>` evidence ref, when present. */
	planName?: string;
	/** The latest `to_state` verbatim, when it is a terminal state. */
	outcome?: string;
	/** Loop-back occurrences in the node's history; always present. */
	reworkCount: number;
	/** The latest own transition's correlation id, when present. */
	lastCorrelationId?: string;
}

/** A projected node enriched with derived metadata. */
export type EnrichedLoopGraphNode = LoopGraphNode & { metadata: LoopNodeMetadata };

/** Phase order for loop-back detection: discuss < plan < execute < verify < ship. */
const PHASE_ORDER: ReadonlyArray<LoopPhase> = LOOP_PHASES;

function phaseIndex(value: string | null | undefined): number {
	if (value === null || value === undefined) return -1;
	return PHASE_ORDER.indexOf(value as LoopPhase);
}

function compareText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** The projection's total order for transitions, oldest first. */
function compareTransitions(a: LoopTransition, b: LoopTransition): number {
	return (
		a.seq - b.seq ||
		compareText(a.wall_ts, b.wall_ts) ||
		compareText(a.from_state, b.from_state) ||
		compareText(a.to_state, b.to_state) ||
		compareText(a.correlation_id, b.correlation_id)
	);
}

/**
 * Count loop-backs in one node's chronologically ordered own transitions,
 * using the same rule as the graph projection's `loopback` edge count.
 */
function countLoopbacks(ordered: ReadonlyArray<LoopTransition>): number {
	let count = 0;
	let maxSeen = -1;
	for (const transition of ordered) {
		const fromIdx = phaseIndex(transition.from_state);
		const toIdx = phaseIndex(transition.to_state);
		const phaseIdx = phaseIndex(transition.phase);
		const priorMax = Math.max(maxSeen, fromIdx);
		const reentered = toIdx >= 0 ? toIdx : phaseIdx;
		if (reentered >= 0 && priorMax >= 0 && reentered < priorMax) count += 1;
		maxSeen = Math.max(maxSeen, fromIdx, toIdx, phaseIdx);
	}
	return count;
}

/**
 * Derive a node's metadata from its own transition history. Returns a
 * new node object; `node` and `transitions` are never mutated.
 */
export function enrichNodeMetadata(node: LoopGraphNode, transitions: ReadonlyArray<LoopTransition>): EnrichedLoopGraphNode {
	// Only the node's own history counts; other nodes' transitions never
	// leak into this node's metadata. Sorted on a copy so the caller's
	// array order is untouched.
	const own = transitions
		.filter((transition) => transition.node_id === node.id && (node.graphId === "" || transition.graph_id === node.graphId))
		.slice()
		.sort(compareTransitions);

	const latest = own.length > 0 ? own[own.length - 1] : undefined;

	// Latest `plan:<name>` evidence ref across the node's own history.
	let planName: string | undefined;
	for (const transition of own) {
		for (const ref of transition.evidence_refs ?? []) {
			if (typeof ref !== "string" || !ref.startsWith(PLAN_EVIDENCE_REF_PREFIX)) continue;
			const name = ref.slice(PLAN_EVIDENCE_REF_PREFIX.length);
			if (name.length > 0) planName = name;
		}
	}

	const outcome = latest !== undefined && (TERMINAL_STATES as readonly string[]).includes(latest.to_state.trim().toLowerCase()) ? latest.to_state : undefined;
	const lastCorrelationId = latest !== undefined && latest.correlation_id.length > 0 ? latest.correlation_id : undefined;

	const metadata: LoopNodeMetadata = {
		...(planName !== undefined ? { planName } : {}),
		...(outcome !== undefined ? { outcome } : {}),
		reworkCount: countLoopbacks(own),
		...(lastCorrelationId !== undefined ? { lastCorrelationId } : {}),
	};

	return { ...node, metadata };
}
