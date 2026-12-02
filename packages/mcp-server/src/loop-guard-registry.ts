/**
 * The central guard registry for planning-phase transitions (FSM
 * enhancements C6). `GUARD_REGISTRY` is the one table every guard reads: it
 * is the canonical allow-list from `loop-phase-states.ts` viewed as the
 * registry `Record<LoopPhaseState, LoopPhaseState[]>` (every state is a
 * key, so coverage is total). Pure, no I/O: `assertTransition` throws on an
 * illegal edge, `forbiddenEdges` reports the edges that are not legal.
 */
import { isValidTransition, LOOP_PHASE_STATES, PHASE_TRANSITIONS, type LoopPhaseState } from "./loop-phase-states.ts";

/**
 * The central transition registry. Keyed by every `LoopPhaseState`; each
 * value is the list of legal successors. Same reference as
 * `PHASE_TRANSITIONS`: mutating it would change `isValidTransition` too.
 */
export const GUARD_REGISTRY: Record<LoopPhaseState, LoopPhaseState[]> = PHASE_TRANSITIONS;

/**
 * Thrown by {@link assertTransition} for an illegal edge. `expected` is the
 * allowed successor list from `from` (a copy); `actual` is the attempted
 * target `to`. The message carries both, so a throw site needs no second
 * look-up.
 */
export class InvalidTransitionError extends Error {
	readonly from: LoopPhaseState;
	readonly to: LoopPhaseState;
	readonly expected: LoopPhaseState[];
	readonly actual: LoopPhaseState;

	constructor(from: LoopPhaseState, to: LoopPhaseState, allowed: LoopPhaseState[]) {
		super(
			`invalid transition ${from} -> ${to}; expected one of: ${allowed.length > 0 ? allowed.join(", ") : "none (terminal)"}`,
		);
		this.name = "InvalidTransitionError";
		this.from = from;
		this.to = to;
		this.expected = [...allowed];
		this.actual = to;
	}
}

/**
 * Assert `from -> to` is a legal transition. Returns nothing on a legal
 * edge; throws `InvalidTransitionError` carrying the expected (allowed)
 * successors and the actual attempted target otherwise.
 */
export function assertTransition(from: LoopPhaseState, to: LoopPhaseState): void {
	if (!isValidTransition(from, to)) {
		throw new InvalidTransitionError(from, to, GUARD_REGISTRY[from] ?? []);
	}
}

/**
 * Every state `from` may not move to, in `LOOP_PHASE_STATES` order. The
 * complement of `GUARD_REGISTRY[from]`: for a terminal state this is every
 * state, for `PHASE_QUEUED` it includes the skipped backbone states.
 */
export function forbiddenEdges(from: LoopPhaseState): LoopPhaseState[] {
	const allowed = GUARD_REGISTRY[from] ?? [];
	return LOOP_PHASE_STATES.filter((state) => !allowed.includes(state));
}
