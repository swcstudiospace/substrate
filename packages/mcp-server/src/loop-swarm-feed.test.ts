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
import { delegationFromFrontier, swarmAssignmentToNodes, type SwarmAssignment } from "./loop-swarm-feed.ts";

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

describe("delegationFromFrontier", () => {
	test("ready nodes are delegable, in frontier order", () => {
		expect(delegationFromFrontier({ ready: ["unit-1", "unit-3"] })).toEqual([{ unitId: "unit-1" }, { unitId: "unit-3" }]);
	});

	test("an empty frontier delegates nothing", () => {
		expect(delegationFromFrontier({ ready: [] })).toEqual([]);
	});
});
