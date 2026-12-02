/**
 * `loop-guard-registry` (FSM C6): the registry covers every state,
 * `assertTransition` throws `InvalidTransitionError` with expected/actual on
 * an illegal edge, and `forbiddenEdges` is the complement of the allow-list.
 */
import { describe, expect, test } from "bun:test";
import { assertTransition, forbiddenEdges, GUARD_REGISTRY, InvalidTransitionError } from "./loop-guard-registry.ts";
import { isValidTransition, LOOP_PHASE_STATES, PHASE_TRANSITIONS, type LoopPhaseState } from "./loop-phase-states.ts";

describe("GUARD_REGISTRY", () => {
	test("covers every state", () => {
		expect(Object.keys(GUARD_REGISTRY).sort()).toEqual([...LOOP_PHASE_STATES].sort());
	});

	test("agrees with the canonical allow-list on the full state matrix", () => {
		for (const from of LOOP_PHASE_STATES) {
			expect(GUARD_REGISTRY[from]).toEqual(PHASE_TRANSITIONS[from]);
			for (const to of LOOP_PHASE_STATES) {
				expect(isValidTransition(from, to)).toBe(GUARD_REGISTRY[from].includes(to));
			}
		}
	});
});

describe("assertTransition", () => {
	test("returns without throwing on the legal backbone", () => {
		const path: LoopPhaseState[] = [
			"PHASE_QUEUED",
			"PHASE_DISCUSSED",
			"PHASE_PLANNED",
			"PHASE_EXECUTING",
			"PHASE_IN_REVIEW",
			"PHASE_MERGED",
			"PHASE_AUDITED",
		];
		for (let i = 0; i + 1 < path.length; i += 1) {
			const from = path[i];
			const to = path[i + 1];
			if (from === undefined || to === undefined) throw new Error("unreachable: path index out of bounds");
			expect(() => assertTransition(from, to)).not.toThrow();
		}
	});

	test("throws InvalidTransitionError with expected/actual on an illegal jump", () => {
		let caught: unknown;
		try {
			assertTransition("PHASE_QUEUED", "PHASE_AUDITED");
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(InvalidTransitionError);
		const error = caught as InvalidTransitionError;
		expect(error.name).toBe("InvalidTransitionError");
		expect(error.from).toBe("PHASE_QUEUED");
		expect(error.actual).toBe("PHASE_AUDITED");
		expect(error.expected).toEqual(["PHASE_DISCUSSED", "PHASE_BLOCKED"]);
		expect(error.message).toContain("PHASE_QUEUED");
		expect(error.message).toContain("PHASE_AUDITED");
	});

	test("throws for a terminal state with an empty expected list", () => {
		let caught: unknown;
		try {
			assertTransition("PHASE_AUDITED", "PHASE_QUEUED");
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(InvalidTransitionError);
		expect((caught as InvalidTransitionError).expected).toEqual([]);
	});
});

describe("forbiddenEdges", () => {
	test("is the complement of the allow-list for every state", () => {
		for (const from of LOOP_PHASE_STATES) {
			const forbidden = forbiddenEdges(from);
			for (const to of LOOP_PHASE_STATES) {
				expect(isValidTransition(from, to)).toBe(!forbidden.includes(to));
			}
		}
	});

	test("forbids every state from the terminal state", () => {
		expect(forbiddenEdges("PHASE_AUDITED")).toEqual([...LOOP_PHASE_STATES]);
	});

	test("forbids the skipped backbone states from QUEUED", () => {
		const forbidden = forbiddenEdges("PHASE_QUEUED");
		expect(forbidden).toContain("PHASE_AUDITED");
		expect(forbidden).toContain("PHASE_EXECUTING");
		expect(forbidden).not.toContain("PHASE_DISCUSSED");
		expect(forbidden).not.toContain("PHASE_BLOCKED");
	});
});
