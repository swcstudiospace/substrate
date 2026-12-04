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

/**
 * Shared named preconditions (S7 7.2): the guards every consumer cites by
 * name. `GUARD_REGISTRY` above is the transition allow-list; the
 * `GuardName`s below are the declared preconditions published next to it.
 * Evaluation is pure and side-effect-free: `evaluateGuard` reads only its
 * inputs and records them, with {@link GUARD_REGISTRY_VERSION}, on the
 * verdict. A guard cited by two consumers with the same inputs therefore
 * evaluates identically. A missing input makes the guard unsatisfied
 * (fail-closed): absence is not evidence, not a lease, not a verification.
 */

/** Version of the shared guard definitions. Recorded on every verdict. */
export const GUARD_REGISTRY_VERSION = "1";

/** The shared precondition guards, published by name. */
export const GUARD_NAMES = ["evidence-present", "lease-valid", "anchor-verified"] as const;

/** One of the shared precondition guards in {@link GUARD_NAMES}. */
export type GuardName = (typeof GUARD_NAMES)[number];

/**
 * The inputs a guard evaluation reads. Every field is optional; which field a
 * guard reads depends on its name. `evidence-present` reads `evidenceRefs`
 * (satisfied when at least one ref is non-empty), `lease-valid` reads
 * `leaseExpiresAtMs` and `nowMs` (satisfied when the lease expires strictly
 * after `nowMs`), and `anchor-verified` reads `anchorVerified` (satisfied
 * when it is `true`).
 */
export interface GuardEvaluationInputs {
	evidenceRefs?: readonly string[];
	leaseExpiresAtMs?: number | null;
	nowMs?: number | null;
	anchorVerified?: boolean | null;
}

/**
 * A guard evaluation verdict: the guard name, the registry version it was
 * evaluated under, whether it is satisfied, and the evaluation inputs it was
 * evaluated with (a snapshot, so later caller mutation cannot rewrite it).
 */
export interface GuardVerdict {
	guard: GuardName;
	version: string;
	satisfied: boolean;
	inputs: GuardEvaluationInputs;
}

/**
 * Evaluate one named guard against `inputs`. Pure and side-effect-free:
 * the same name with the same inputs always yields the same verdict, for
 * every consumer that cites the guard. `inputs` is never mutated; the
 * verdict carries a snapshot of the inputs and the registry version.
 */
export function evaluateGuard(guard: GuardName, inputs: GuardEvaluationInputs = {}): GuardVerdict {
	let satisfied: boolean;
	if (guard === "evidence-present") {
		// Satisfied when at least one evidence ref is non-empty.
		satisfied = (inputs.evidenceRefs ?? []).some((ref) => ref.length > 0);
	} else if (guard === "lease-valid") {
		// Satisfied when the lease expires strictly after nowMs.
		const { leaseExpiresAtMs, nowMs } = inputs;
		satisfied =
			leaseExpiresAtMs !== undefined && leaseExpiresAtMs !== null && nowMs !== undefined && nowMs !== null && leaseExpiresAtMs > nowMs;
	} else {
		// `anchor-verified`: satisfied when the anchor is verified.
		satisfied = inputs.anchorVerified === true;
	}
	const recorded: GuardEvaluationInputs = { ...inputs };
	if (inputs.evidenceRefs !== undefined) recorded.evidenceRefs = [...inputs.evidenceRefs];
	return { guard, version: GUARD_REGISTRY_VERSION, satisfied, inputs: recorded };
}
