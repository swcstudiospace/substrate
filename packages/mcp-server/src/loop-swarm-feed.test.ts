/**
 * `loop-swarm-feed`: A01 assignment envelopes become work-unit nodes with
 * `depends` edges, and the frontier's ready list answers delegation.
 *
 * Proved here: a three-unit chain projects three work-unit nodes and two
 * `depends` edges, with the plan steps on each node's metadata; ready
 * nodes from a frontier are delegable, in frontier order; an envelope
 * without a graphId (or with an empty one) is refused with the typed
 * `missing-graph-id` code; and the envelope's correlation id threads
 * through the node, its provenance, and its edges.
 */
import { describe, expect, test } from "bun:test";
import {
	SWARM_WORKFLOW_STAGES,
	delegationFromFrontier,
	graphHealthWithHostedTransitions,
	recordSwarmLoopEvent,
	swarmAssignmentToNodes,
	type SwarmAssignment,
} from "./loop-swarm-feed.ts";
import { recordPstackLoopEvent } from "./loop-pstack.ts";
import type { LoopTransitionEvent } from "./loop-event.ts";

function assignment(overrides: Partial<SwarmAssignment> = {}): SwarmAssignment {
	return {
		graphId: "graph-1",
		unitId: "unit-1",
		correlationId: "run-1",
		plan: ["step-1"],
		dependsOn: [],
		...overrides,
	};
}

function projected(envelope: SwarmAssignment) {
	const result = swarmAssignmentToNodes(envelope);
	if (result.type !== "projected") throw new Error("test envelope unexpectedly refused");
	return result;
}

describe("swarmAssignmentToNodes chain", () => {
	test("a three-unit chain projects three work-unit nodes and two depends edges", () => {
		const envelopes = [
			assignment({ unitId: "unit-1", plan: ["plan-1a", "plan-1b"], dependsOn: [] }),
			assignment({ unitId: "unit-2", plan: ["plan-2"], dependsOn: ["unit-1"] }),
			assignment({ unitId: "unit-3", plan: ["plan-3"], dependsOn: ["unit-2"] }),
		];
		const results = envelopes.map(projected);
		const nodes = results.map((result) => result.node);
		const edges = results.flatMap((result) => result.edges);

		expect(nodes.map((node) => node.id)).toEqual(["unit-1", "unit-2", "unit-3"]);
		expect(nodes.every((node) => node.type === "workunit")).toBe(true);
		expect(nodes.every((node) => node.graphId === "graph-1")).toBe(true);
		expect(nodes.map((node) => node.metadata.plan)).toEqual([["plan-1a", "plan-1b"], ["plan-2"], ["plan-3"]]);
		expect(edges.map((edge) => [edge.from, edge.to, edge.kind])).toEqual([
			["unit-2", "unit-1", "depends"],
			["unit-3", "unit-2", "depends"],
		]);
	});
});

describe("swarmAssignmentToNodes plan metadata", () => {
	test("plan steps are copied onto the node, not aliased to the envelope", () => {
		const envelope = assignment({ plan: ["step-1", "step-2"] });
		const { node } = projected(envelope);
		envelope.plan.push("step-3");
		expect(node.metadata.plan).toEqual(["step-1", "step-2"]);
	});
});

describe("swarmAssignmentToNodes graphId", () => {
	test("an envelope without graphId is refused with the typed code", () => {
		const result = swarmAssignmentToNodes({ unitId: "unit-1", correlationId: "run-1", plan: [], dependsOn: [] });
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("missing-graph-id");
		expect(result.reason.field).toBe("graphId");
	});

	test("an envelope with an empty graphId is refused too", () => {
		const result = swarmAssignmentToNodes(assignment({ graphId: "" }));
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("missing-graph-id");
	});
});

describe("swarmAssignmentToNodes correlation", () => {
	test("the correlation id threads through the node, provenance, and edges", () => {
		const { node, edges } = projected(assignment({ correlationId: "run-42", dependsOn: ["unit-0"] }));
		expect(node.correlation_id).toBe("run-42");
		expect(node.provenance).toEqual({ inferred: false, schema_version: "1", correlation_id: "run-42", class: "emitted" });
		expect(edges).toHaveLength(1);
		expect(edges.every((edge) => edge.correlation_id === "run-42")).toBe(true);
		expect(edges.every((edge) => edge.provenance !== "legacy")).toBe(true);
	});
});


describe("recordSwarmLoopEvent", () => {
	function swarmInput(overrides: Partial<Parameters<typeof recordSwarmLoopEvent>[0]> = {}): Parameters<typeof recordSwarmLoopEvent>[0] {
		return {
			graphId: "graph-1",
			nodeId: "node-a",
			stage: "dispatched" as Parameters<typeof recordSwarmLoopEvent>[0]["stage"],
			fromState: "swarm:queued",
			correlationId: "corr-1",
			seq: 1,
			wallTs: "2026-08-26T00:00:01.000Z",
			idempotencyKey: "idem-swarm-1",
			...overrides,
		};
	}

	test("the workflow stages are the closed seven", () => {
		expect(SWARM_WORKFLOW_STAGES).toEqual(["queued", "dispatched", "running", "blocked", "completed", "failed", "cancelled"]);
	});

	test("records the transition as a loop event with origin-preserved actor and to_state", () => {
		const result = recordSwarmLoopEvent(swarmInput());
		expect(result.type).toBe("recorded");
		if (result.type !== "recorded") return;
		expect(result.event.actor).toBe("swarm:dispatched");
		expect(result.event.to_state).toBe("swarm:dispatched");
		expect(result.event.phase).toBe("plan");
		expect(result.event.from_state).toBe("swarm:queued");
		expect(result.event.schema_version).toBe("1");
	});

	test("an unknown stage is refused typed, naming the received stage", () => {
		const result = recordSwarmLoopEvent(swarmInput({ stage: "quantum" as Parameters<typeof recordSwarmLoopEvent>[0]["stage"] }));
		expect(result.type).toBe("refused");
		if (result.type !== "refused") return;
		expect(result.reason.code).toBe("unknown-origin-value");
		expect(result.reason.origin).toBe("swarm");
		expect(result.reason.message).toContain("quantum");
	});
});

describe("graphHealthWithHostedTransitions", () => {
	const DRIFT = { stale: false, projectedThroughSeq: 3, fsmSeq: 3, lagMs: 12 };

	function recorded(input: Parameters<typeof recordSwarmLoopEvent>[0]) {
		const result = recordSwarmLoopEvent(input);
		if (result.type !== "recorded") throw new Error("test swarm event unexpectedly refused");
		return result.event;
	}

	function pstackRecorded(input: Parameters<typeof recordPstackLoopEvent>[0]) {
		const result = recordPstackLoopEvent(input);
		if (result.type !== "recorded") throw new Error("test pstack event unexpectedly refused");
		return result.event;
	}

	function ultrathinkEvent(overrides: Partial<LoopTransitionEvent> = {}): LoopTransitionEvent {
		return {
			graph_id: "graph-1",
			node_id: "node-a",
			phase: "execute",
			from_state: "planned",
			to_state: "executed",
			correlation_id: "corr-1",
			actor: "ultrathink",
			evidence_refs: [],
			idempotency_key: "idem-ultra-1",
			wall_ts: "2026-08-26T00:00:01.000Z",
			seq: 1,
			schema_version: "1",
			...overrides,
		};
	}

	test("a swarm and a pstack transition appear in one graph_health answer with origins intact", () => {
		const swarm = recorded({
			graphId: "graph-1",
			nodeId: "node-a",
			stage: "dispatched",
			fromState: "swarm:queued",
			correlationId: "corr-1",
			seq: 2,
			wallTs: "2026-08-26T00:00:02.000Z",
			idempotencyKey: "idem-swarm-2",
		});
		const pstack = pstackRecorded({
			graphId: "graph-1",
			nodeId: "node-a",
			hostState: "running",
			fromState: "pstack:validating",
			correlationId: "corr-1",
			seq: 3,
			wallTs: "2026-08-26T00:00:03.000Z",
			idempotencyKey: "idem-pstack-3",
		});
		const answer = graphHealthWithHostedTransitions({ graphId: "graph-1", events: [ultrathinkEvent(), swarm, pstack], health: { ready: 1 }, drift: DRIFT });
		expect(answer.graph_id).toBe("graph-1");
		expect(answer.health).toEqual({ ready: 1 });
		expect(answer.nodes).toEqual([{ node_id: "node-a", ultrathink_phase: "execute", swarm_stage: "dispatched", pstack_state: "running" }]);
		expect(answer.drift).toEqual(DRIFT);
		expect(swarm.actor).toBe("swarm:dispatched");
		expect(pstack.actor).toBe("pstack:running");
	});

	test("the drift section is kept on every answer, echoed verbatim", () => {
		const swarm = recorded({
			graphId: "graph-1",
			nodeId: "node-a",
			stage: "running",
			fromState: "swarm:dispatched",
			correlationId: "corr-1",
			seq: 1,
			wallTs: "2026-08-26T00:00:01.000Z",
			idempotencyKey: "idem-swarm-1",
		});
		const answer = graphHealthWithHostedTransitions({ graphId: "graph-1", events: [swarm], drift: DRIFT });
		expect(answer.drift).toEqual(DRIFT);
		expect(answer.nodes[0]?.ultrathink_phase).toBeNull();
	});

	test("an event with an unknown origin is not attributed to any hosted lane", () => {
		const unknown = ultrathinkEvent({ actor: "quantum:hovering", to_state: "quantum:hovering", seq: 2 });
		const answer = graphHealthWithHostedTransitions({ graphId: "graph-1", events: [ultrathinkEvent(), unknown], drift: DRIFT });
		expect(answer.nodes).toEqual([{ node_id: "node-a", ultrathink_phase: "execute", swarm_stage: null, pstack_state: null }]);
	});
});
describe("delegationFromFrontier", () => {
	test("ready nodes are delegable, in frontier order", () => {
		expect(delegationFromFrontier({ ready: ["unit-1", "unit-3"] })).toEqual([{ unitId: "unit-1" }, { unitId: "unit-3" }]);
	});

	test("an empty frontier delegates nothing", () => {
		expect(delegationFromFrontier({ ready: [] })).toEqual([]);
	});
});
