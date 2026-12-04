/**
 * `loop-guard-registry` (FSM C6): the registry covers every state,
 * `assertTransition` throws `InvalidTransitionError` with expected/actual on
 * an illegal edge, and `forbiddenEdges` is the complement of the allow-list.
 */
import { describe, expect, test } from "bun:test";
import { assertTransition, evaluateGuard, forbiddenEdges, GUARD_REGISTRY, GUARD_REGISTRY_VERSION, InvalidTransitionError } from "./loop-guard-registry.ts";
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

describe("evaluateGuard", () => {
	test("evaluates a guard identically for two consumers citing it by name", () => {
		const inputs = { evidenceRefs: ["ev-1"], leaseExpiresAtMs: 200, nowMs: 100, anchorVerified: true };
		const briefConsumer = { consumer: "brief", guard: "evidence-present" as const, inputs };
		const boardConsumer = { consumer: "board", guard: "evidence-present" as const, inputs };
		expect(evaluateGuard(boardConsumer.guard, boardConsumer.inputs)).toEqual(
			evaluateGuard(briefConsumer.guard, briefConsumer.inputs),
		);
	});

	test("records the registry version and the evaluation inputs with the verdict", () => {
		const inputs = { evidenceRefs: ["ev-1"], leaseExpiresAtMs: 200, nowMs: 100, anchorVerified: true };
		const verdict = evaluateGuard("anchor-verified", inputs);
		expect(verdict.guard).toBe("anchor-verified");
		expect(verdict.version).toBe(GUARD_REGISTRY_VERSION);
		expect(verdict.satisfied).toBe(true);
		expect(verdict.inputs).toEqual(inputs);
	});

	test("evidence-present is satisfied only when at least one ref is non-empty", () => {
		expect(evaluateGuard("evidence-present", { evidenceRefs: ["", "ev-2"] }).satisfied).toBe(true);
		expect(evaluateGuard("evidence-present", { evidenceRefs: [""] }).satisfied).toBe(false);
		expect(evaluateGuard("evidence-present", { evidenceRefs: [] }).satisfied).toBe(false);
	});

	test("lease-valid is satisfied only when the lease expires strictly after now", () => {
		expect(evaluateGuard("lease-valid", { leaseExpiresAtMs: 101, nowMs: 100 }).satisfied).toBe(true);
		expect(evaluateGuard("lease-valid", { leaseExpiresAtMs: 100, nowMs: 100 }).satisfied).toBe(false);
		expect(evaluateGuard("lease-valid", { leaseExpiresAtMs: 99, nowMs: 100 }).satisfied).toBe(false);
	});

	test("a missing input is unsatisfied for every guard", () => {
		expect(evaluateGuard("evidence-present").satisfied).toBe(false);
		expect(evaluateGuard("lease-valid", { nowMs: 100 }).satisfied).toBe(false);
		expect(evaluateGuard("anchor-verified", {}).satisfied).toBe(false);
		expect(evaluateGuard("anchor-verified", { anchorVerified: false }).satisfied).toBe(false);
	});

	test("does not mutate its inputs and snapshots them on the verdict", () => {
		const inputs = { evidenceRefs: ["ev-1"], nowMs: 100 };
		const before = JSON.stringify(inputs);
		const verdict = evaluateGuard("evidence-present", inputs);
		expect(JSON.stringify(inputs)).toBe(before);
		inputs.evidenceRefs.push("ev-2");
		expect(verdict.inputs.evidenceRefs).toEqual(["ev-1"]);
	});
});
