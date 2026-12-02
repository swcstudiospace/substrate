/**
 * `loop-graph`: projecting loop-transition events into a graph delta.
 *
 * Proved here: a diamond dependency structure arrives only through prior
 * edges and is preserved untouched (events fabricate none); a verify ->
 * execute rework counts exactly one loop-back; inferred events mark every
 * fact they produce as inferred, with schema_version and correlation_id;
 * and re-projecting the same events over the delta is a no-op — same
 * delta, no duplicated history.
 */
import { describe, expect, test } from "bun:test";
import { __loopProjectionWork, __resetLoopProjectionWork, applyLoopGraphDelta, type LoopGraphDelta, type LoopGraphRegisterPlan, type LoopTransition, projectLoopTransitions } from "./loop-graph.ts";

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

function depends(from: string, to: string): LoopGraphDelta["edges"][number] {
	return { from, to, kind: "depends", count: 1, graphId: "graph-1", provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

describe("projectLoopTransitions diamond", () => {
	test("prior diamond edges are preserved and nodes are projected", () => {
		const prior: LoopGraphDelta = { nodes: [], edges: [depends("A", "B"), depends("A", "C"), depends("B", "D"), depends("C", "D")], graph: { graph_id: "graph-1", nodes: [], edges: [] }, projectedThroughSeq: null };
		const events = [
			transition({ node_id: "A", seq: 1, phase: "discuss", from_state: "new", to_state: "discussing" }),
			transition({ node_id: "B", seq: 2, phase: "plan", from_state: "new", to_state: "planned" }),
			transition({ node_id: "C", seq: 3, phase: "plan", from_state: "new", to_state: "planned" }),
			transition({ node_id: "D", seq: 4, phase: "execute", from_state: "new", to_state: "running" }),
		];
		const delta = projectLoopTransitions(events, prior);
		expect(delta.nodes.map((node) => node.id)).toEqual(["A", "B", "C", "D"]);
		expect(delta.nodes.find((node) => node.id === "D")?.state).toBe("running");
		expect(delta.edges.filter((edge) => edge.kind === "depends").map((edge) => [edge.from, edge.to])).toEqual([
			["A", "B"],
			["A", "C"],
			["B", "D"],
			["C", "D"],
		]);
	});

	test("events alone fabricate no dependency edges", () => {
		const delta = projectLoopTransitions([transition({ node_id: "A" }), transition({ node_id: "B", seq: 2 })], null);
		expect(delta.edges).toEqual([]);
	});
});

describe("projectLoopTransitions loop-back", () => {
	test("verify -> execute rework yields one loop-back edge", () => {
		const events = [
			transition({ node_id: "wu-1", seq: 1, phase: "verify", from_state: "execute", to_state: "verify", wall_ts: "2026-12-01T00:00:00.000Z" }),
			transition({ node_id: "wu-1", seq: 2, phase: "execute", from_state: "verify", to_state: "execute", wall_ts: "2026-12-01T00:01:00.000Z" }),
		];
		const delta = projectLoopTransitions(events, null);
		const loopbacks = delta.edges.filter((edge) => edge.kind === "loopback");
		expect(loopbacks).toHaveLength(1);
		expect(loopbacks[0]).toMatchObject({ from: "wu-1", to: "wu-1", count: 1 });
	});

	test("a forward-only history yields no loop-back edge", () => {
		const events = [
			transition({ node_id: "wu-1", seq: 1, phase: "discuss", from_state: "new", to_state: "discuss", wall_ts: "2026-12-01T00:00:00.000Z" }),
			transition({ node_id: "wu-1", seq: 2, phase: "ship", from_state: "verify", to_state: "ship", wall_ts: "2026-12-01T00:01:00.000Z" }),
		];
		expect(projectLoopTransitions(events, null).edges.filter((edge) => edge.kind === "loopback")).toEqual([]);
	});
});

describe("projectLoopTransitions provenance", () => {
	test("inferred events mark node, history and edge facts inferred", () => {
		const events = [transition({ node_id: "wu-9", seq: 1, inferred: true, schema_version: "1", correlation_id: "legacy-run-9" })];
		const delta = projectLoopTransitions(events, null);
		const node = delta.nodes[0];
		expect(node?.inferred).toBe(true);
		expect(node?.provenance).toEqual({ inferred: true, schema_version: "1", correlation_id: "legacy-run-9", class: "inferred" });
		expect(node?.stateHistory[0]).toMatchObject({ inferred: true, schema_version: "1", correlation_id: "legacy-run-9" });
	});

	test("unheaded prior store material is marked legacy", () => {
		const delta = projectLoopTransitions([], { nodes: [{ graph_id: "graph-1", node_id: "old-node", state: "running" }], edges: [] });
		expect(delta.nodes[0]).toMatchObject({ id: "old-node", graphId: "graph-1", state: "running", provenance: "legacy", stateHistory: [] });
	});
});

describe("projectLoopTransitions idempotency", () => {
	test("re-projection over the delta is a no-op", () => {
		const prior: LoopGraphDelta = { nodes: [], edges: [depends("A", "B")], graph: { graph_id: "graph-1", nodes: [], edges: [] }, projectedThroughSeq: null };
		const events = [
			transition({ node_id: "A", seq: 1, phase: "discuss", from_state: "new", to_state: "discuss", inferred: true }),
			transition({ node_id: "B", seq: 1, phase: "verify", from_state: "execute", to_state: "verify" }),
			transition({ node_id: "B", seq: 2, phase: "execute", from_state: "verify", to_state: "execute" }),
		];
		const first = projectLoopTransitions(events, prior);
		const second = projectLoopTransitions(events, first);
		expect(second).toEqual(first);
		expect(second.nodes.find((node) => node.id === "B")?.stateHistory).toHaveLength(2);
		expect(second.edges.filter((edge) => edge.kind === "loopback")).toHaveLength(1);
	});

	test("input order does not change the delta", () => {
		const events = [
			transition({ node_id: "B", seq: 2, phase: "execute", from_state: "verify", to_state: "execute", wall_ts: "2026-12-01T00:01:00.000Z" }),
			transition({ node_id: "A", seq: 1, phase: "discuss", from_state: "new", to_state: "discuss" }),
			transition({ node_id: "B", seq: 1, phase: "verify", from_state: "execute", to_state: "verify" }),
		];
		expect(projectLoopTransitions([...events].reverse(), null)).toEqual(projectLoopTransitions(events, null));
	});
});

describe("projectLoopTransitions incremental ingest", () => {
	test("100 incremental chunks do not re-normalise the accumulated prior", () => {
		const n = 1000;
		const chunkSize = 10;
		const events: LoopTransition[] = [];
		for (let i = 0; i < n; i++) {
			events.push(transition({ node_id: `wu-${String(i).padStart(4, "0")}`, seq: i + 1, phase: i % 2 === 0 ? "discuss" : "execute", from_state: "new", to_state: i % 2 === 0 ? "discuss" : "running", idempotency_key: `loop:inc:${i}` }));
		}
		// Seed a prior delta carrying accumulated history (one entry per node),
		// the way the bench's fixture delta does.
		const seed = projectLoopTransitions(events.slice(0, 100), null);
		expect(seed.nodes).toHaveLength(100);
		__resetLoopProjectionWork();
		let delta: LoopGraphDelta = seed;
		for (let offset = 100; offset < events.length; offset += chunkSize) {
			delta = projectLoopTransitions(events.slice(offset, offset + chunkSize), delta);
		}
		expect(delta.nodes).toHaveLength(n);
		// Without the incremental cache this re-normalises ~sum of accumulated
		// history sizes per chunk (~80k entries); with it, prior history is
		// normalised once (cached under the seed chain) and only the ~900 new
		// nodes' histories are ever scanned for loop-backs.
		expect(__loopProjectionWork.normalisedPriorHistoryEntries).toBeLessThan(5_000);
		expect(__loopProjectionWork.loopbackHistoriesScanned).toBeLessThan(5_000);
	});
});

describe("applyLoopGraphDelta", () => {
	test("persists nodes and depends edges through registerGraph only", async () => {
		const plans: Array<LoopGraphRegisterPlan> = [];
		const store = {
			async registerGraph(plan: LoopGraphRegisterPlan): Promise<void> {
				plans.push(plan);
			},
		};
		const prior: LoopGraphDelta = { nodes: [], edges: [depends("A", "B")], graph: { graph_id: "graph-1", nodes: [], edges: [] }, projectedThroughSeq: null };
		const delta = projectLoopTransitions([transition({ node_id: "A" }), transition({ node_id: "B", seq: 2 })], prior);
		const summary = await applyLoopGraphDelta(store, delta);
		expect(summary).toEqual({ graphIds: ["graph-1"], nodes: 2, dependsEdges: 1, loopbackEdges: 0 });
		expect(plans).toHaveLength(1);
		expect(plans[0]?.["graph_id"]).toBe("graph-1");
		expect(plans[0]?.["nodes"]).toEqual([
			{ node_id: "A", state: "running" },
			{ node_id: "B", state: "running" },
		]);
		expect(plans[0]?.["edges"]).toEqual([{ from_node: "A", to_node: "B", kind: "requires" }]);
	});

	test("a delta without depends passes no edges, leaving the stored set untouched", async () => {
		const plans: Array<LoopGraphRegisterPlan> = [];
		const store = {
			async registerGraph(plan: LoopGraphRegisterPlan): Promise<void> {
				plans.push(plan);
			},
		};
		const delta = projectLoopTransitions([transition({ node_id: "A" })], null);
		await applyLoopGraphDelta(store, delta);
		expect(plans[0]).not.toHaveProperty("edges");
	});
});
