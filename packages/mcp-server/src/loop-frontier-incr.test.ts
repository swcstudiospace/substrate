/**
 * The incremental frontier must be indistinguishable from the full recompute:
 * after every mutation in a sequence, its ready/blocked/terminal must
 * deep-equal `frontier()` from `packages/graph/src/frontier.ts` evaluated on
 * the same graph, while the reported `ops` stays proportional to degree.
 */
import { describe, expect, test } from "bun:test";
import { frontier as oracleFrontier } from "../../graph/src/frontier.ts";
import type { Frontier, FrontierGraph } from "../../graph/src/frontier.ts";
import type { LoopGraphEdge, LoopGraphNode, LoopStateHistoryEntry } from "./loop-graph.ts";
import { createIncrementalFrontier } from "./loop-frontier-incr.ts";
import type { IncrementalFrontierResult } from "./loop-frontier-incr.ts";

const NOW = Date.parse("2026-11-30T10:05:00.000Z");

function history(from: string, to: string, seq: number, wallTs: string): LoopStateHistoryEntry {
	return {
		from,
		to,
		seq,
		wall_ts: wallTs,
		inferred: false,
		phase: null,
		schema_version: "1",
		correlation_id: "corr-test",
		idempotency_key: `key-${seq}`,
		provenance: "legacy",
	};
}

function node(id: string, state: string | null, stateHistory: LoopStateHistoryEntry[] = []): LoopGraphNode {
	return { id, graphId: "g1", type: "workunit", state, phase: null, stateHistory, provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

function depends(from: string, to: string): LoopGraphEdge {
	return { from, to, kind: "depends", count: 1, graphId: "g1", provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

function loopback(from: string, to: string, count: number): LoopGraphEdge {
	return { from, to, kind: "loopback", count, graphId: "g1", provenance: "legacy", inferred: false, schema_version: null, correlation_id: null };
}

/**
 * The diamond A <- B, A <- C, {B, C} <- D, E <- B (from depends on to), plus
 * rework loopback edges (which the frontier ignores) and an edge from the
 * absent node f to a (an edge naming a missing node never blocks, until f
 * is upserted). A and E start terminal; B, C, D run.
 */
function diamond(): FrontierGraph {
	return {
		nodes: [
			node("d", "running", [history("planning", "running", 2, "2026-11-30T10:02:00.000Z")]),
			node("e", "shipped"),
			node("c", "running", [history("planning", "running", 1, "2026-11-30T10:01:00.000Z")]),
			node("a", "done", [history("running", "done", 1, "2026-11-30T10:00:00.000Z")]),
			node("b", "running", [history("planning", "running", 1, "2026-11-30T09:58:00.000Z")]),
		],
		edges: [
			depends("b", "a"),
			depends("c", "a"),
			depends("d", "b"),
			depends("d", "c"),
			depends("e", "b"),
			depends("f", "a"),
			loopback("b", "b", 2),
			loopback("d", "b", 1),
		],
	};
}

/** Strip `ops` so the rest can deep-equal the oracle's Frontier. */
function withoutOps(result: IncrementalFrontierResult): Frontier {
	return { ready: result.ready, blocked: result.blocked, terminal: result.terminal };
}

/** Apply the same mutation to a plain mirror graph the oracle can read. */
function mirrorSetState(graph: FrontierGraph, id: string, state: string | null): void {
	const target = graph.nodes.find((entry) => entry.id === id);
	if (target !== undefined) target.state = state;
}

function mirrorUpsert(graph: FrontierGraph, replacement: LoopGraphNode): void {
	const index = graph.nodes.findIndex((entry) => entry.id === replacement.id);
	if (index === -1) graph.nodes.push(replacement);
	else graph.nodes[index] = replacement;
}

function mirrorRemove(graph: FrontierGraph, id: string): void {
	graph.nodes = graph.nodes.filter((entry) => entry.id !== id);
}

describe("createIncrementalFrontier equivalence with the full recompute", () => {
	test("matches the oracle on the diamond, then through a mutation sequence", () => {
		const graph = diamond();
		const mirror = diamond();
		const inc = createIncrementalFrontier(graph, { nowMs: NOW });
		const expectOracle = () => expect(withoutOps(inc.frontier())).toEqual(oracleFrontier(mirror, NOW));

		expectOracle();

		// Terminal flip: b done, so d is now blocked by c alone.
		inc.setState("b", "done");
		mirrorSetState(mirror, "b", "done");
		expectOracle();

		// Node removal: c gone, so d's edge to c goes inactive and d is ready.
		inc.removeNode("c");
		mirrorRemove(mirror, "c");
		expectOracle();

		// Re-adding c revives its edges: d is blocked by c again.
		const restoredC = node("c", "running", [history("restart", "running", 5, "2026-11-30T10:04:00.000Z")]);
		inc.upsertNode(restoredC);
		mirrorUpsert(mirror, node("c", "running", [history("restart", "running", 5, "2026-11-30T10:04:00.000Z")]));
		expectOracle();

		// Terminal flip on c makes d ready.
		inc.setState("c", "complete");
		mirrorSetState(mirror, "c", "complete");
		expectOracle();

		// Terminal un-flip: a running again. Its dependents b and c are
		// terminal, so no bucket moves except a itself becoming ready.
		inc.setState("a", "running");
		mirrorSetState(mirror, "a", "running");
		expectOracle();

		// Upserting the previously-absent f activates its edge to a: f is
		// blocked by the now-running a.
		inc.upsertNode(node("f", "running", [history("planning", "running", 1, "2026-11-30T10:03:00.000Z")]));
		mirrorUpsert(mirror, node("f", "running", [history("planning", "running", 1, "2026-11-30T10:03:00.000Z")]));
		expectOracle();

		// Flip a back to terminal; f becomes ready.
		inc.setState("a", "DONE");
		mirrorSetState(mirror, "a", "DONE");
		expectOracle();

		// Remove a terminal node: its dependents were never blocked by it.
		inc.removeNode("a");
		mirrorRemove(mirror, "a");
		expectOracle();

		// Terminal flip on d; then a non-terminal-to-non-terminal label
		// change on f, which must not move any bucket.
		inc.setState("d", "shipped");
		mirrorSetState(mirror, "d", "shipped");
		expectOracle();
		inc.setState("f", "working");
		mirrorSetState(mirror, "f", "working");
		expect(inc.frontier().ops).toBe(0);
		expectOracle();
	});

	test("matches the oracle when the clock is passed to frontier() instead", () => {
		const graph = diamond();
		const inc = createIncrementalFrontier(graph);
		expect(withoutOps(inc.frontier(NOW))).toEqual(oracleFrontier(graph, NOW));
	});

	test("empty graph, unknown ids and no-op mutations", () => {
		const inc = createIncrementalFrontier({ nodes: [], edges: [] }, { nowMs: NOW });
		expect(inc.frontier()).toEqual({ ready: [], blocked: [], terminal: [], ops: 0 });

		inc.setState("missing", "done");
		expect(inc.frontier().ops).toBe(0);
		inc.removeNode("missing");
		expect(inc.frontier().ops).toBe(0);

		inc.upsertNode(node("a", "running"));
		expect(withoutOps(inc.frontier())).toEqual({ ready: ["a"], blocked: [], terminal: [] });
		inc.setState("a", "running");
		expect(inc.frontier().ops).toBe(0);
		expect(withoutOps(inc.frontier())).toEqual({ ready: ["a"], blocked: [], terminal: [] });
	});

	test("self-dependency blocks the node until it turns terminal", () => {
		const graph: FrontierGraph = {
			nodes: [node("a", "running", [history("planning", "running", 1, "2026-11-30T10:00:00.000Z")])],
			edges: [depends("a", "a")],
		};
		const inc = createIncrementalFrontier(graph, { nowMs: NOW });
		expect(withoutOps(inc.frontier())).toEqual(oracleFrontier(graph, NOW));
		inc.setState("a", "done");
		expect(withoutOps(inc.frontier())).toEqual({ ready: [], blocked: [], terminal: ["a"] });
		inc.setState("a", "running");
		expect(withoutOps(inc.frontier())).toEqual(oracleFrontier({ ...graph, nodes: [node("a", "running", [history("planning", "running", 1, "2026-11-30T10:00:00.000Z")])] }, NOW));
	});
});

describe("createIncrementalFrontier ops stay proportional to degree", () => {
	test("a single flip on a 100-node chain touches O(degree), not O(N)", () => {
		const nodes: LoopGraphNode[] = [];
		const edges: LoopGraphEdge[] = [];
		for (let i = 0; i < 100; i += 1) {
			nodes.push(node(`n${i}`, "running", [history("planning", "running", 1, "2026-11-30T10:00:00.000Z")]));
			if (i > 0) edges.push(depends(`n${i}`, `n${i - 1}`));
		}
		const graph: FrontierGraph = { nodes, edges };
		const mirror: FrontierGraph = { nodes: nodes.map((entry) => ({ ...entry })), edges: [...edges] };
		const inc = createIncrementalFrontier(graph, { nowMs: NOW });

		inc.setState("n50", "done");
		const result = inc.frontier();
		// One dependent edge (n51 <- n50) is touched; the bound is N/10.
		expect(result.ops).toBeLessThan(100 / 10);
		expect(result.ops).toBe(1);
		mirrorSetState(mirror, "n50", "done");
		expect(withoutOps(result)).toEqual(oracleFrontier(mirror, NOW));

		// Flipping the tail touches no dependent at all.
		inc.setState("n99", "done");
		expect(inc.frontier().ops).toBe(0);
		mirrorSetState(mirror, "n99", "done");
		expect(withoutOps(inc.frontier())).toEqual(oracleFrontier(mirror, NOW));
	});

	test("ops count the edges of the neighbourhood actually touched", () => {
		const inc = createIncrementalFrontier(diamond(), { nowMs: NOW });
		// d depends on b and c: flipping b touches d and e (2 dependents).
		inc.setState("b", "done");
		expect(inc.frontier().ops).toBe(2);
		// Removing a non-terminal c touches its one dependent d.
		inc.removeNode("c");
		expect(inc.frontier().ops).toBe(1);
		// Upserting a node with no edges touches nothing.
		inc.upsertNode(node("z", "running"));
		expect(inc.frontier().ops).toBe(0);
	});
});

describe("createIncrementalFrontier leaves shared state alone", () => {
	test("mutating the source graph, upserted nodes or returned snapshots changes nothing", () => {
		const graph = diamond();
		const graphSnapshot = JSON.parse(JSON.stringify(graph)) as FrontierGraph;
		const inc = createIncrementalFrontier(graph, { nowMs: NOW });
		const before = withoutOps(inc.frontier());

		// Mutate the caller's graph and an upserted node after the fact.
		graph.nodes[0]?.stateHistory.push(history("x", "y", 99, "2026-11-30T10:05:00.000Z"));
		const upserted = node("f", "running", [history("planning", "running", 1, "2026-11-30T10:03:00.000Z")]);
		inc.upsertNode(upserted);
		upserted.state = "done";
		upserted.stateHistory.length = 0;

		// Mutate a returned snapshot, then re-read the frontier.
		const snapshot = inc.frontier();
		snapshot.ready.push("bogus");
		snapshot.blocked.push({ node: "bogus", blockers: [] });
		snapshot.terminal.length = 0;

		inc.removeNode("f");
		expect(withoutOps(inc.frontier())).toEqual(before);
		// The source graph was never mutated by the frontier itself: the only
		// difference from the snapshot is our own deliberate push above.
		expect(graph.nodes[0]?.stateHistory).toHaveLength((graphSnapshot.nodes[0]?.stateHistory.length ?? 0) + 1);
		expect(graphSnapshot).not.toBe(graph);
	});

	test("construction and mutations do not mutate the input graph", () => {
		const graph = diamond();
		const snapshot = JSON.stringify(graph);
		const inc = createIncrementalFrontier(graph, { nowMs: NOW });
		inc.setState("b", "done");
		inc.removeNode("c");
		inc.upsertNode(node("f", "running"));
		inc.frontier();
		expect(JSON.stringify(graph)).toBe(snapshot);
	});
});
