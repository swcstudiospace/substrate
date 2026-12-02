/**
 * `loop-phase-states` (FSM C1): the legal path walks every state; illegal
 * jumps are refused; `transitionError` is `null` for a legal edge and a
 * typed refusal for an illegal one.
 */
import { describe, expect, test } from "bun:test";
import {
	isLoopPhaseState,
	isValidTransition,
	LOOP_PHASE_STATES,
	PHASE_TRANSITIONS,
	transitionError,
	type LoopPhaseState,
} from "./loop-phase-states.ts";

/** The backbone, with a `PHASE_BLOCKED` detour so all states are visited. */
const FULL_PATH: LoopPhaseState[] = [
	"PHASE_QUEUED",
	"PHASE_DISCUSSED",
	"PHASE_PLANNED",
	"PHASE_EXECUTING",
	"PHASE_BLOCKED",
	"PHASE_EXECUTING",
	"PHASE_IN_REVIEW",
	"PHASE_MERGED",
	"PHASE_AUDITED",
];

describe("isValidTransition", () => {
	test("the legal path queued -> ... -> audited walks all states", () => {
		for (let i = 0; i + 1 < FULL_PATH.length; i += 1) {
			const from = FULL_PATH[i];
			const to = FULL_PATH[i + 1];
			if (from === undefined || to === undefined) throw new Error("unreachable: FULL_PATH index out of bounds");
			expect(isValidTransition(from, to)).toBe(true);
		}
		expect(new Set(FULL_PATH)).toEqual(new Set(LOOP_PHASE_STATES));
	});

	test("every declared allow-list edge is valid", () => {
		for (const from of LOOP_PHASE_STATES) {
			for (const to of PHASE_TRANSITIONS[from]) {
				expect(isValidTransition(from, to)).toBe(true);
			}
		}
	});

	test("illegal jumps are refused", () => {
		const illegal: [LoopPhaseState, LoopPhaseState][] = [
			["PHASE_QUEUED", "PHASE_PLANNED"],
			["PHASE_QUEUED", "PHASE_EXECUTING"],
			["PHASE_QUEUED", "PHASE_AUDITED"],
			["PHASE_DISCUSSED", "PHASE_EXECUTING"],
			["PHASE_PLANNED", "PHASE_IN_REVIEW"],
			["PHASE_EXECUTING", "PHASE_MERGED"],
			["PHASE_EXECUTING", "PHASE_AUDITED"],
			["PHASE_IN_REVIEW", "PHASE_AUDITED"],
			["PHASE_MERGED", "PHASE_QUEUED"],
			["PHASE_MERGED", "PHASE_BLOCKED"],
			["PHASE_BLOCKED", "PHASE_MERGED"],
			["PHASE_BLOCKED", "PHASE_AUDITED"],
			["PHASE_AUDITED", "PHASE_QUEUED"],
			["PHASE_AUDITED", "PHASE_BLOCKED"],
			// Staying in place is not a transition.
			["PHASE_QUEUED", "PHASE_QUEUED"],
			["PHASE_AUDITED", "PHASE_AUDITED"],
		];
		for (const [from, to] of illegal) {
			expect(isValidTransition(from, to), `${from} -> ${to}`).toBe(false);
		}
	});

	test("BLOCKED resumes into any working state but not terminal ones", () => {
		for (const to of ["PHASE_QUEUED", "PHASE_DISCUSSED", "PHASE_PLANNED", "PHASE_EXECUTING", "PHASE_IN_REVIEW"] as const) {
			expect(isValidTransition("PHASE_BLOCKED", to)).toBe(true);
		}
	});
});

describe("transitionError", () => {
	test("is null for a legal edge", () => {
		expect(transitionError("PHASE_QUEUED", "PHASE_DISCUSSED")).toBeNull();
		expect(transitionError("PHASE_AUDITED", "PHASE_AUDITED")).not.toBeNull();
	});

	test("is a typed refusal naming from, to and the allowed successors", () => {
		const error = transitionError("PHASE_QUEUED", "PHASE_AUDITED");
		expect(error?.code).toBe("invalid-transition");
		expect(error?.from).toBe("PHASE_QUEUED");
		expect(error?.to).toBe("PHASE_AUDITED");
		expect(error?.allowed).toEqual(["PHASE_DISCUSSED", "PHASE_BLOCKED"]);
		expect(error?.message).toContain("PHASE_QUEUED");
		expect(error?.message).toContain("PHASE_AUDITED");
	});

	test("is a typed refusal from a terminal state with no successors", () => {
		const error = transitionError("PHASE_AUDITED", "PHASE_QUEUED");
		expect(error?.code).toBe("invalid-transition");
		expect(error?.allowed).toEqual([]);
		expect(error?.message).toContain("terminal");
	});
});

describe("isLoopPhaseState", () => {
	test("accepts every state and rejects anything else", () => {
		for (const state of LOOP_PHASE_STATES) expect(isLoopPhaseState(state)).toBe(true);
		expect(isLoopPhaseState("discuss")).toBe(false);
		expect(isLoopPhaseState("")).toBe(false);
		expect(isLoopPhaseState(undefined)).toBe(false);
	});
});

describe("PHASE_TRANSITIONS", () => {
	test("covers every state exactly once", () => {
		expect(Object.keys(PHASE_TRANSITIONS).sort()).toEqual([...LOOP_PHASE_STATES].sort());
	});
});
