/**
 * `loop-pstack`: the pstack lifecycle mapper.
 *
 * Pinned here: every one of the eight anchor host states (plus the `start`
 * alias) maps to its loop phase with `to_state` preserving the host state
 * as `pstack:<state>`; the required predicate is a pure OR over its three
 * signals (each alone suffices, none together is advisory); and only a
 * `required` classification gates hot-state pending (advisory is
 * records-only). The mapper never writes FSM state.
 */
import { describe, expect, test } from "bun:test";
import {
	PSTACK_HOST_STATES,
	classifyPstack,
	gatePendingFor,
	pstackToLoopTransition,
	type PstackClassification,
	type PstackHostState,
	type PstackSignals,
	type PstackTransitionInput,
} from "./loop-pstack.ts";
import type { LoopPhase } from "./loop-event.ts";

function input(overrides: Partial<PstackTransitionInput> = {}): PstackTransitionInput {
	return {
		graphId: "graph-1",
		nodeId: "node-a",
		hostState: "running",
		classification: "advisory",
		correlationId: "corr-1",
		seq: 1,
		...overrides,
	};
}

const EXPECTED_PHASE: Record<PstackHostState, LoopPhase> = {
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

describe("pstackToLoopTransition phase mapping", () => {
	test("all eight host states map to their loop phase", () => {
		expect(PSTACK_HOST_STATES).toHaveLength(8);
		for (const hostState of PSTACK_HOST_STATES) {
			const transition = pstackToLoopTransition(input({ hostState }));
			expect(transition.phase).toBe(EXPECTED_PHASE[hostState]);
		}
	});

	test("the start alias maps with validating to discuss", () => {
		expect(pstackToLoopTransition(input({ hostState: "start" })).phase).toBe("discuss");
	});

	test("the host state lands in to_state as pstack:<state>", () => {
		for (const hostState of PSTACK_HOST_STATES) {
			expect(pstackToLoopTransition(input({ hostState })).to_state).toBe(`pstack:${hostState}`);
		}
		expect(pstackToLoopTransition(input({ hostState: "start" })).to_state).toBe("pstack:start");
	});

	test("ids, correlation id and seq pass through untouched", () => {
		const transition = pstackToLoopTransition(input({ graphId: "g-7", nodeId: "n-9", correlationId: "corr-42", seq: 13 }));
		expect(transition.graph_id).toBe("g-7");
		expect(transition.node_id).toBe("n-9");
		expect(transition.correlation_id).toBe("corr-42");
		expect(transition.seq).toBe(13);
	});

	test("classification does not change the transition", () => {
		const required = pstackToLoopTransition(input({ classification: "required" }));
		const advisory = pstackToLoopTransition(input({ classification: "advisory" }));
		expect(required).toEqual(advisory);
	});

	test("an unknown host state fails closed", () => {
		expect(() => pstackToLoopTransition(input({ hostState: "paused" as PstackHostState }))).toThrow(
			"unknown pstack host state: paused",
		);
	});

	test("the input is not mutated", () => {
		const given = input();
		const snapshot = { ...given };
		pstackToLoopTransition(given);
		expect(given).toEqual(snapshot);
	});
});

describe("classifyPstack required predicate", () => {
	const cases: Array<{ signals: PstackSignals; expected: PstackClassification }> = [
		{ signals: { strictArmed: false, unitsDispatched: false, playbookSoleExecutor: false }, expected: "advisory" },
		{ signals: { strictArmed: true, unitsDispatched: false, playbookSoleExecutor: false }, expected: "required" },
		{ signals: { strictArmed: false, unitsDispatched: true, playbookSoleExecutor: false }, expected: "required" },
		{ signals: { strictArmed: false, unitsDispatched: false, playbookSoleExecutor: true }, expected: "required" },
		{ signals: { strictArmed: true, unitsDispatched: true, playbookSoleExecutor: false }, expected: "required" },
		{ signals: { strictArmed: true, unitsDispatched: false, playbookSoleExecutor: true }, expected: "required" },
		{ signals: { strictArmed: false, unitsDispatched: true, playbookSoleExecutor: true }, expected: "required" },
		{ signals: { strictArmed: true, unitsDispatched: true, playbookSoleExecutor: true }, expected: "required" },
	];

	for (const { signals, expected } of cases) {
		const label = `strict=${signals.strictArmed} units=${signals.unitsDispatched} sole=${signals.playbookSoleExecutor}`;
		test(`truth table: ${label} -> ${expected}`, () => {
			expect(classifyPstack(signals)).toBe(expected);
		});
	}

	test("each rule independently forces required", () => {
		expect(classifyPstack({ strictArmed: true, unitsDispatched: false, playbookSoleExecutor: false })).toBe("required");
		expect(classifyPstack({ strictArmed: false, unitsDispatched: true, playbookSoleExecutor: false })).toBe("required");
		expect(classifyPstack({ strictArmed: false, unitsDispatched: false, playbookSoleExecutor: true })).toBe("required");
	});

	test("no signal holding is advisory", () => {
		expect(classifyPstack({ strictArmed: false, unitsDispatched: false, playbookSoleExecutor: false })).toBe("advisory");
	});
});

describe("gatePendingFor", () => {
	test("required gates hot-state pending", () => {
		expect(gatePendingFor("required")).toBe(true);
	});

	test("advisory is records-only and never gates", () => {
		expect(gatePendingFor("advisory")).toBe(false);
	});

	test("classify then gate agrees on both outcomes", () => {
		expect(gatePendingFor(classifyPstack({ strictArmed: true, unitsDispatched: false, playbookSoleExecutor: false }))).toBe(true);
		expect(gatePendingFor(classifyPstack({ strictArmed: false, unitsDispatched: false, playbookSoleExecutor: false }))).toBe(false);
	});
});
