/**
 * GSPL loop planning-phase states (FSM enhancements C1): the lifecycle a
 * node moves through, from `PHASE_QUEUED` to `PHASE_AUDITED`.
 *
 * Pure, no I/O. The canonical transition allow-list lives here as
 * `PHASE_TRANSITIONS` and is the single source of truth for every guard:
 * `isValidTransition` and `transitionError` read it, and the central guard
 * registry (`loop-guard-registry.ts`) re-exports it as `GUARD_REGISTRY` so
 * there is never a second copy of the table to drift.
 *
 * The shape is a linear backbone with one detour and one rework loop:
 * `PHASE_QUEUED -> PHASE_DISCUSSED -> PHASE_PLANNED -> PHASE_EXECUTING ->
 * PHASE_IN_REVIEW -> PHASE_MERGED -> PHASE_AUDITED`. Any working state may
 * fall into `PHASE_BLOCKED`, which resumes into any working state (it does
 * not remember where it came from). Review may loop back to
 * `PHASE_EXECUTING` for rework, or fall into `PHASE_BLOCKED`.
 * `PHASE_AUDITED` is terminal. Staying in place is not a transition: there
 * are no self-loops.
 */

/** Every planning-phase state, in lifecycle order. */
export const LOOP_PHASE_STATES = [
	"PHASE_QUEUED",
	"PHASE_DISCUSSED",
	"PHASE_PLANNED",
	"PHASE_EXECUTING",
	"PHASE_BLOCKED",
	"PHASE_IN_REVIEW",
	"PHASE_MERGED",
	"PHASE_AUDITED",
] as const;

/** One of the planning-phase states in {@link LOOP_PHASE_STATES}. */
export type LoopPhaseState = (typeof LOOP_PHASE_STATES)[number];

/** Whether `value` is a known planning-phase state. */
export function isLoopPhaseState(value: unknown): value is LoopPhaseState {
	return typeof value === "string" && (LOOP_PHASE_STATES as readonly string[]).includes(value);
}

/**
 * The transition allow-list: for each state, the states it may move to next.
 * `PHASE_AUDITED` has none (terminal). Every state is a key, so a state
 * missing here is a compile error, not a silent dead end.
 */
export const PHASE_TRANSITIONS: Record<LoopPhaseState, LoopPhaseState[]> = {
	PHASE_QUEUED: ["PHASE_DISCUSSED", "PHASE_BLOCKED"],
	PHASE_DISCUSSED: ["PHASE_PLANNED", "PHASE_BLOCKED"],
	PHASE_PLANNED: ["PHASE_EXECUTING", "PHASE_BLOCKED"],
	PHASE_EXECUTING: ["PHASE_IN_REVIEW", "PHASE_BLOCKED"],
	PHASE_BLOCKED: ["PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW"],
	PHASE_IN_REVIEW: ["PHASE_MERGED", "PHASE_EXECUTING", "PHASE_BLOCKED"],
	PHASE_MERGED: ["PHASE_AUDITED"],
	PHASE_AUDITED: [],
};

/** Whether `to` may directly follow `from`. Unknown states never transition. */
export function isValidTransition(from: LoopPhaseState, to: LoopPhaseState): boolean {
	return (PHASE_TRANSITIONS[from] ?? []).includes(to);
}

/** The refusal code a {@link LoopPhaseTransitionError} carries. */
export const LOOP_PHASE_TRANSITION_ERROR_CODE = "invalid-transition" as const;
export type LoopPhaseTransitionErrorCode = typeof LOOP_PHASE_TRANSITION_ERROR_CODE;

/**
 * A typed refusal for an illegal transition. `allowed` is the list of legal
 * next states from `from` (a copy, so callers may retain it safely).
 */
export interface LoopPhaseTransitionError {
	code: LoopPhaseTransitionErrorCode;
	from: LoopPhaseState;
	to: LoopPhaseState;
	allowed: LoopPhaseState[];
	message: string;
}

/**
 * Describe why `from -> to` is illegal, or `null` when it is legal. The
 * message names both states and the allowed successors, so callers branch on
 * `code` and report `message` verbatim.
 */
export function transitionError(from: LoopPhaseState, to: LoopPhaseState): LoopPhaseTransitionError | null {
	const allowed = PHASE_TRANSITIONS[from] ?? [];
	if (allowed.includes(to)) return null;
	return {
		code: LOOP_PHASE_TRANSITION_ERROR_CODE,
		from,
		to,
		allowed: [...allowed],
		message: `invalid transition ${from} -> ${to}; allowed: ${allowed.length > 0 ? allowed.join(", ") : "none (terminal)"}`,
	};
}
