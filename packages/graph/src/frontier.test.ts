/**
 * The frontier contract, pinned against a hand-computed diamond: ready nodes are exactly those whose
 * dependencies are all terminal, a blocked node reports each direct blocker's state and age, loop-back
 * edges are counted per pair, and the health buckets always sum to the node count.
 */
import { describe, expect, test } from "bun:test";
import type { LoopGraphEdge, LoopGraphNode, LoopStateHistoryEntry } from "../../mcp-server/src/loop-graph.ts";
import { frontier, graphHealth, loopBacks, TERMINAL_STATES, type FrontierGraph } from "./frontier.ts";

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
 * The diamond: A ← B, A ← C, {B, C} ← D, with A terminal. Oracle: terminal is [A] plus the shipped
 * node E (terminal nodes are never ready, even with an unfinished dependency); ready is exactly the
 * nodes whose dependencies are all terminal, [B, C]; D is blocked by both B and C. Nodes are listed
 * out of order on purpose: every answer is ordered by id, not by position.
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
		edges: [depends("b", "a"), depends("c", "a"), depends("d", "b"), depends("d", "c"), depends("e", "b")],
	};
}

describe("frontier", () => {
	test("diamond: ready is exactly the nodes whose dependencies are terminal", () => {
		const result = frontier(diamond(), NOW);
		expect(result.terminal).toEqual(["a", "e"]);
		expect(result.ready).toEqual(["b", "c"]);
		expect(result.blocked).toEqual([
			{
				node: "d",
				blockers: [
					{ node: "b", state: "running", ageMs: NOW - Date.parse("2026-11-30T09:58:00.000Z") },
					{ node: "c", state: "running", ageMs: NOW - Date.parse("2026-11-30T10:01:00.000Z") },
				],
			},
		]);
	});

	test("chain: a blocked node reports its blocker state and age; a root with no dependencies is ready", () => {
		const graph: FrontierGraph = {
			nodes: [
				node("a", "running", [history("planning", "running", 1, "2026-11-30T10:00:00.000Z")]),
				node("b", "running", [history("running", "running", 2, "2026-11-30T10:03:00.000Z")]),
				node("c", "running"),
			],
			edges: [depends("b", "a"), depends("c", "b")],
		};
		const result = frontier(graph, NOW);
		expect(result.ready).toEqual(["a"]);
		expect(result.terminal).toEqual([]);
		expect(result.blocked).toEqual([
			{ node: "b", blockers: [{ node: "a", state: "running", ageMs: 300_000 }] },
			{ node: "c", blockers: [{ node: "b", state: "running", ageMs: 120_000 }] },
		]);
	});

	test("terminal matching ignores case and surrounding whitespace", () => {
		const graph: FrontierGraph = {
			nodes: [node("a", "Done"), node("b", " SHIPPED "), node("c", "Verified"), node("d", "running")],
			edges: [],
		};
		const result = frontier(graph, NOW);
		expect(result.terminal).toEqual(["a", "b", "c"]);
		expect(result.ready).toEqual(["d"]);
		expect(new Set(TERMINAL_STATES)).toEqual(new Set(["complete", "completed", "done", "shipped", "passed", "verified"]));
	});

	test("an edge to a node the graph does not carry never blocks", () => {
		const graph: FrontierGraph = {
			nodes: [node("a", "running")],
			edges: [depends("a", "missing")],
		};
		expect(frontier(graph, NOW).ready).toEqual(["a"]);
	});

	test("empty graph: nothing is ready, blocked or terminal", () => {
		const graph: FrontierGraph = { nodes: [], edges: [] };
		expect(frontier(graph, NOW)).toEqual({ ready: [], blocked: [], terminal: [] });
		expect(loopBacks(graph)).toEqual([]);
		expect(graphHealth(graph)).toEqual({ total: 0, readyCount: 0, blockedCount: 0, terminalCount: 0, loopBackTotal: 0 });
	});
});

describe("loopBacks", () => {
	test("rework edges are counted per pair, duplicates summed, ordered by from then to", () => {
		const graph: FrontierGraph = {
			nodes: [node("n1", "running"), node("n2", "running")],
			edges: [loopback("n2", "n1", 1), loopback("n1", "n1", 2), loopback("n1", "n1", 1), depends("n1", "n2")],
		};
		expect(loopBacks(graph)).toEqual([
			{ from: "n1", to: "n1", count: 3 },
			{ from: "n2", to: "n1", count: 1 },
		]);
	});
});

describe("graphHealth", () => {
	test("buckets sum to the node count and loop-backs stay separate", () => {
		const graph = diamond();
		const health = graphHealth({ ...graph, edges: [...graph.edges, loopback("b", "b", 2)] });
		expect(health).toEqual({ total: 5, readyCount: 2, blockedCount: 1, terminalCount: 2, loopBackTotal: 2 });
		expect(health.readyCount + health.blockedCount + health.terminalCount).toBe(health.total);
	});
});
