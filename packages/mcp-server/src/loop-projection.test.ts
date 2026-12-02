/**
 * `loop-projection`: enriching a projected node with metadata derived
 * from its own transition history.
 *
 * Proved here: a terminal node gets `outcome` (its latest `to_state`)
 * and the loop-back `reworkCount`; a non-terminal node omits
 * `outcome`; no `plan:<name>` evidence ref omits `planName`; other
 * nodes' transitions never leak in; and neither input is mutated.
 */
import { describe, expect, test } from "bun:test";
import { enrichNodeMetadata } from "./loop-projection.ts";
import type { LoopGraphNode, LoopTransition } from "./loop-graph.ts";

let keyCounter = 0;

function transition(overrides: Partial<LoopTransition> & { node_id: string }): LoopTransition {
	keyCounter += 1;
	return {
		graph_id: "graph-1",
		from_state: "ready",
		to_state: "running",
		phase: "execute",
		correlation_id: "run-1",
		actor: "agent-1",
		evidence_refs: [],
		idempotency_key: `loop:test:${keyCounter}`,
		wall_ts: "2026-12-01T00:00:00.000Z",
		seq: 1,
		schema_version: "1",
		inferred: false,
		...overrides,
	};
}

function node(overrides: Partial<LoopGraphNode> = {}): LoopGraphNode {
	return {
		id: "wu-1",
		graphId: "graph-1",
		type: "workunit",
		state: "running",
		phase: "execute",
		stateHistory: [],
		provenance: "legacy",
		inferred: false,
		schema_version: null,
		correlation_id: null,
		...overrides,
	};
}

describe("enrichNodeMetadata terminal node", () => {
	test("terminal node gets outcome and rework count", () => {
		const history = [
			transition({ node_id: "wu-1", seq: 1, phase: "verify", from_state: "execute", to_state: "verify", evidence_refs: ["plan:checkout-flow"] }),
			transition({ node_id: "wu-1", seq: 2, phase: "execute", from_state: "verify", to_state: "execute", correlation_id: "run-2" }),
			transition({ node_id: "wu-1", seq: 3, phase: "ship", from_state: "verify", to_state: "shipped", correlation_id: "run-3" }),
		];
		const enriched = enrichNodeMetadata(node({ state: "shipped" }), history);
		expect(enriched.metadata).toEqual({ planName: "checkout-flow", outcome: "shipped", reworkCount: 1, lastCorrelationId: "run-3" });
	});

	test("non-terminal node omits outcome", () => {
		const enriched = enrichNodeMetadata(node(), [transition({ node_id: "wu-1", to_state: "running" })]);
		expect(enriched.metadata).toEqual({ reworkCount: 0, lastCorrelationId: "run-1" });
		expect("outcome" in enriched.metadata).toBe(false);
	});

	test("no evidence omits planName", () => {
		const enriched = enrichNodeMetadata(node(), [transition({ node_id: "wu-1", evidence_refs: ["evidence-1", "note:hi"] })]);
		expect("planName" in enriched.metadata).toBe(false);
	});

	test("odd evidence refs never fabricate a plan name", () => {
		const enriched = enrichNodeMetadata(node(), [transition({ node_id: "wu-1", evidence_refs: ["plan:", "planname:x", ""] })]);
		expect("planName" in enriched.metadata).toBe(false);
	});
});

describe("enrichNodeMetadata scoping", () => {
	test("other nodes' transitions never leak into metadata", () => {
		const enriched = enrichNodeMetadata(node(), [
			transition({ node_id: "wu-2", seq: 1, to_state: "shipped", evidence_refs: ["plan:other-plan"], correlation_id: "run-9" }),
		]);
		expect(enriched.metadata).toEqual({ reworkCount: 0 });
	});

	test("graph mismatch is another node's history", () => {
		const enriched = enrichNodeMetadata(node(), [transition({ node_id: "wu-1", graph_id: "graph-2", to_state: "shipped", evidence_refs: ["plan:other-plan"] })]);
		expect(enriched.metadata).toEqual({ reworkCount: 0 });
	});

	test("latest plan ref and latest correlation win, regardless of input order", () => {
		const history = [
			transition({ node_id: "wu-1", seq: 2, to_state: "running", evidence_refs: ["plan:new-plan"], correlation_id: "run-2" }),
			transition({ node_id: "wu-1", seq: 1, to_state: "discuss", phase: "discuss", evidence_refs: ["plan:old-plan"], correlation_id: "run-1" }),
			transition({ node_id: "wu-1", seq: 3, to_state: "running", correlation_id: "run-3" }),
		];
		const enriched = enrichNodeMetadata(node(), history);
		expect(enriched.metadata).toEqual({ planName: "new-plan", reworkCount: 0, lastCorrelationId: "run-3" });
	});

	test("empty history yields only the zero rework count", () => {
		expect(enrichNodeMetadata(node(), []).metadata).toEqual({ reworkCount: 0 });
	});
});

describe("enrichNodeMetadata immutability", () => {
	test("input node and transitions are not mutated", () => {
		const inputNode = node({ stateHistory: [{ from: "ready", to: "running", seq: 1, wall_ts: "2026-12-01T00:00:00.000Z", inferred: false, phase: "execute", schema_version: "1", correlation_id: "run-1", idempotency_key: "loop:test:1", provenance: "legacy" }] });
		const history = [
			transition({ node_id: "wu-1", seq: 2, from_state: "running", to_state: "verify", phase: "verify", correlation_id: "run-2" }),
			transition({ node_id: "wu-1", seq: 1, to_state: "running", evidence_refs: ["plan:checkout-flow"] }),
		];
		const nodeBefore = structuredClone(inputNode);
		const historyBefore = structuredClone(history);
		const enriched = enrichNodeMetadata(inputNode, history);
		expect(inputNode).toEqual(nodeBefore);
		expect(history).toEqual(historyBefore);
		expect(enriched).not.toBe(inputNode);
		expect(enriched.id).toBe(inputNode.id);
		expect(enriched.metadata.reworkCount).toBe(0);
	});
});
