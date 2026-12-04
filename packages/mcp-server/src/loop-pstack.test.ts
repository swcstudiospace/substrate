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
	HOSTED_ORIGINS,
	PSTACK_HOST_STATES,
	classifyPstack,
	gatePendingFor,
	hostedActor,
	isHostedOrigin,
	parseHostedActor,
	pstackToLoopTransition,
	recordPstackLoopEvent,
	validateHostedOrigin,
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

describe("hosted origin surface", () => {
	test("the hosted origins are swarm and pstack, closed", () => {
		expect(HOSTED_ORIGINS).toEqual(["swarm", "pstack"]);
		expect(isHostedOrigin("swarm")).toBe(true);
		expect(isHostedOrigin("pstack")).toBe(true);
	});

	test("hostedActor prefixes the origin", () => {
		expect(hostedActor("pstack", "running")).toBe("pstack:running");
		expect(hostedActor("swarm", "dispatched")).toBe("swarm:dispatched");
	});

	test("validateHostedOrigin passes known origins", () => {
		expect(validateHostedOrigin("pstack")).toEqual({ type: "ok", origin: "pstack" });
		expect(validateHostedOrigin("swarm")).toEqual({ type: "ok", origin: "swarm" });
	});

	test("an unknown origin is refused typed, naming the received origin", () => {
		const result = validateHostedOrigin("quantum");
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("unknown-origin");
		expect(result.reason.origin).toBe("quantum");
		expect(result.reason.message).toContain("quantum");
	});

	test("parseHostedActor parses hosted actors and rejects unknown origins", () => {
		expect(parseHostedActor("pstack:running")).toEqual({ origin: "pstack", value: "running" });
		expect(parseHostedActor("swarm:dispatched")).toEqual({ origin: "swarm", value: "dispatched" });
		expect(parseHostedActor("quantum:hovering")).toBeNull();
		expect(parseHostedActor("ultrathink")).toBeNull();
		expect(parseHostedActor("swarm:")).toBeNull();
	});
});

describe("recordPstackLoopEvent", () => {
	function pstackInput(overrides: Partial<Parameters<typeof recordPstackLoopEvent>[0]> = {}): Parameters<typeof recordPstackLoopEvent>[0] {
		return {
			graphId: "graph-1",
			nodeId: "node-a",
			hostState: "running" as PstackHostState,
			fromState: "pstack:validating",
			correlationId: "corr-1",
			seq: 1,
			wallTs: "2026-08-26T00:00:01.000Z",
			idempotencyKey: "idem-pstack-1",
			...overrides,
		};
	}

	test("records the transition as a loop event with origin-preserved actor and to_state", () => {
		const result = recordPstackLoopEvent(pstackInput());
		expect(result.type).toBe("recorded");
		if (result.type !== "recorded") return;
		expect(result.event.actor).toBe("pstack:running");
		expect(result.event.to_state).toBe("pstack:running");
		expect(result.event.phase).toBe("execute");
		expect(result.event.from_state).toBe("pstack:validating");
		expect(result.event.graph_id).toBe("graph-1");
		expect(result.event.node_id).toBe("node-a");
		expect(result.event.schema_version).toBe("1");
	});

	test("maps every host state to its phase in the recorded event", () => {
		for (const hostState of PSTACK_HOST_STATES) {
			const result = recordPstackLoopEvent(pstackInput({ hostState, seq: 2 }));
			expect(result.type).toBe("recorded");
			if (result.type !== "recorded") continue;
			expect(result.event.phase).toBe(EXPECTED_PHASE[hostState]);
			expect(result.event.actor).toBe(`pstack:${hostState}`);
		}
	});

	test("an unknown host state is refused typed, naming the received state", () => {
		const result = recordPstackLoopEvent(pstackInput({ hostState: "paused" as PstackHostState }));
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("unknown-origin-value");
		expect(result.reason.origin).toBe("pstack");
		expect(result.reason.message).toContain("paused");
	});
});

