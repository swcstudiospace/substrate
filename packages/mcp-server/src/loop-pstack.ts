/**
 * GSPL loop enhance unit 2: the pstack lifecycle mapper.
 *
 * Pure mapping between pstack host states and GSPL loop phases. Reads no
 * I/O, writes no FSM state (one-writer rule): the results are records a
 * caller threads into the loop transition / hotstate surfaces itself.
 *
 * Two decisions live here:
 * - {@link classifyPstack}: whether a pstack run is `required` (its result
 *   gates hot-state pending) or `advisory` (records-only). Required iff
 *   strict-armed OR units-dispatched OR playbook-sole-executor; advisory
 *   is the default when no signal holds.
 * - {@link pstackToLoopTransition}: the loop phase a pstack host state
 *   maps onto, with the host state preserved in `to_state` as
 *   `pstack:<state>` so the origin is never lost.
 *
 * Phase mapping (all eight anchor host states):
 * - `validating` (+ the `start` alias): pre-execution triage -> `discuss`.
 * - `running`: actively executing -> `execute`.
 * - `completed` / `stopped` / `skipped`: terminal, no work remaining ->
 *   `ship`. `skipped` groups with `completed`/`stopped` because a skipped
 *   run is also finished: it will not be resumed.
 * - `blocked` / `degraded` / `orphaned`: non-terminal and needing
 *   attention -> `verify`. `orphaned` groups with `blocked`/`degraded`
 *   because an orphaned run (owner gone) is not a successful outcome: it
 *   must be re-checked, never shipped.
 *
 * The mapper never fabricates a `from_state`: it receives no previous
 * host state, so {@link LoopTransitionLike} carries no origin field. A
 * caller that needs a full wire event supplies its own `from_state`.
 */
import type { LoopPhase } from "./loop-event.ts";

/** The eight pstack host states, in lifecycle order. */
export const PSTACK_HOST_STATES = [
	"validating",
	"running",
	"completed",
	"skipped",
	"degraded",
	"blocked",
	"stopped",
	"orphaned",
] as const;

/** A pstack host state. `start` is accepted as an alias for `validating`. */
export type PstackHostState = (typeof PSTACK_HOST_STATES)[number] | "start";

/** Whether a pstack run gates hot-state pending (`required`) or is records-only (`advisory`). */
export type PstackClassification = "required" | "advisory";

/** The three independent required-signals `classifyPstack` reads. */
export interface PstackSignals {
	strictArmed: boolean;
	unitsDispatched: boolean;
	playbookSoleExecutor: boolean;
}

/** Input to `pstackToLoopTransition`. `classification` does not alter the transition (see below). */
export interface PstackTransitionInput {
	graphId: string;
	nodeId: string;
	hostState: PstackHostState;
	classification: PstackClassification;
	correlationId: string;
	seq: number;
}

/**
 * The records-only loop projection of one pstack host state: the fields
 * loop consumers need to place it, without inventing an origin.
 */
export interface LoopTransitionLike {
	graph_id: string;
	node_id: string;
	phase: LoopPhase;
	to_state: string;
	correlation_id: string;
	seq: number;
}

/** Host state -> loop phase. Exhaustive over `PstackHostState` by construction. */
const PSTACK_PHASE_MAP: Record<PstackHostState, LoopPhase> = {
	validating: "discuss",
	start: "discuss",
	running: "execute",
	completed: "ship",
	stopped: "ship",
	skipped: "ship",
	blocked: "verify",
	degraded: "verify",
	orphaned: "verify",
};

/**
 * `required` iff any required-signal holds (strict-armed, units-dispatched
 * or playbook-sole-executor), else `advisory`. Each signal independently
 * suffices; the all-false case is the only advisory outcome.
 */
export function classifyPstack(signals: PstackSignals): PstackClassification {
	return signals.strictArmed || signals.unitsDispatched || signals.playbookSoleExecutor ? "required" : "advisory";
}

/**
 * Whether a run with this classification gates hot-state pending: `true`
 * only for `required`. Advisory runs are records-only and never gate.
 */
export function gatePendingFor(classification: PstackClassification): boolean {
	return classification === "required";
}

/**
 * Project one pstack host state onto the loop transition surface: the
 * phase comes from {@link PSTACK_PHASE_MAP}, the host state is preserved
 * verbatim in `to_state` as `pstack:<state>`, and ids/sequence pass
 * through untouched. `classification` is accepted so callers can thread
 * the classify-then-map pair in one value, but it never changes the
 * transition — gating is decided separately by {@link gatePendingFor}.
 * Throws on a host state outside `PstackHostState` (fail-closed: an
 * unmapped host state is never silently coerced to a phase).
 */
export function pstackToLoopTransition(input: PstackTransitionInput): LoopTransitionLike {
	const phase = PSTACK_PHASE_MAP[input.hostState];
	if (phase === undefined) {
		throw new Error(`unknown pstack host state: ${String(input.hostState)}`);
	}
	return {
		graph_id: input.graphId,
		node_id: input.nodeId,
		phase,
		to_state: `pstack:${input.hostState}`,
		correlation_id: input.correlationId,
		seq: input.seq,
	};
}
