/**
 * `loop-phase-scheduler`: phase ready-set and blocked-cycle detection.
 *
 * Proved here: a diamond progresses through its frontier as nodes finish
 * (`a`, then `b/c`, then `d`); a node behind an unfinished dependency is
 * gated no matter the order nodes and edges arrive in; an acyclic graph
 * reports no cycle; a cycle reports its distinct members; a self-loop is
 * a cycle of one; and edges naming unknown nodes never gate or cycle.
 */
import { describe, expect, test } from "bun:test";
import { findCycle, readySet, type SchedulerEdge, type SchedulerNode } from "./loop-phase-scheduler.ts";

function nodes(...ids: string[]): SchedulerNode[] {
	return ids.map((id) => ({ id }));
}

function edges(...pairs: Array<[string, string]>): SchedulerEdge[] {
	return pairs.map(([from, to]) => ({ from, to }));
}

describe("readySet", () => {
	test("diamond progresses through its frontier as nodes finish", () => {
		const graph = nodes("a", "b", "c", "d");
		const diamond = edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]);
		expect(readySet(graph, diamond, new Set())).toEqual(["a"]);
		expect(readySet(graph, diamond, new Set(["a"]))).toEqual(["b", "c"]);
		expect(readySet(graph, diamond, new Set(["a", "b"]))).toEqual(["c"]);
		expect(readySet(graph, diamond, new Set(["a", "b", "c"]))).toEqual(["d"]);
		expect(readySet(graph, diamond, new Set(["a", "b", "c", "d"]))).toEqual([]);
	});

	test("a node behind an unfinished dependency is gated", () => {
		const graph = nodes("setup", "build", "test");
		const chain = edges(["setup", "build"], ["build", "test"]);
		expect(readySet(graph, chain, new Set())).toEqual(["setup"]);
		expect(readySet(graph, chain, new Set(["setup"]))).toEqual(["build"]);
		expect(readySet(graph, chain, new Set(["setup", "build"]))).toEqual(["test"]);
	});

	test("the frontier is sorted whatever order nodes and edges arrive in", () => {
		const graph = nodes("z", "m", "a");
		expect(readySet(graph, [], new Set())).toEqual(["a", "m", "z"]);
		expect(readySet([...graph].reverse(), edges().reverse(), new Set())).toEqual(["a", "m", "z"]);
	});

	test("done names outside the graph are harmless", () => {
		expect(readySet(nodes("a"), [], new Set(["ghost"]))).toEqual(["a"]);
	});

	test("edges naming unknown nodes never gate", () => {
		expect(readySet(nodes("a", "b"), edges(["ghost", "b"], ["a", "phantom"]), new Set())).toEqual(["a", "b"]);
	});

	test("duplicate edges and node ids collapse to one", () => {
		const graph = [...nodes("a", "b"), { id: "a" }];
		const dupes = edges(["a", "b"], ["a", "b"]);
		expect(readySet(graph, dupes, new Set(["a"]))).toEqual(["b"]);
	});

	test("empty input has an empty frontier", () => {
		expect(readySet([], [], new Set())).toEqual([]);
	});

	test("inputs are not mutated", () => {
		const graph = nodes("a", "b");
		const graphEdges = edges(["a", "b"]);
		const done = new Set(["a"]);
		readySet(graph, graphEdges, done);
		expect(graph).toEqual([{ id: "a" }, { id: "b" }]);
		expect(graphEdges).toEqual([{ from: "a", to: "b" }]);
		expect(done).toEqual(new Set(["a"]));
	});
});

describe("findCycle", () => {
	test("an acyclic graph reports no cycle", () => {
		const diamond = edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]);
		expect(findCycle(nodes("a", "b", "c", "d"), diamond)).toBeNull();
		expect(findCycle([], [])).toBeNull();
	});

	test("a cycle reports its distinct members", () => {
		const cycle = edges(["a", "b"], ["b", "c"], ["c", "a"]);
		expect(findCycle(nodes("a", "b", "c"), cycle)).toEqual(["a", "b", "c"]);
	});

	test("a self-loop is a cycle of one", () => {
		expect(findCycle(nodes("a"), edges(["a", "a"]))).toEqual(["a"]);
	});

	test("a cycle reachable past acyclic nodes names only the cycle", () => {
		const graph = nodes("a", "b", "c");
		const edgesToCycle = edges(["a", "b"], ["b", "c"], ["c", "b"]);
		expect(findCycle(graph, edgesToCycle)).toEqual(["b", "c"]);
	});

	test("edges naming unknown nodes neither cycle nor rescue a cycle", () => {
		expect(findCycle(nodes("a", "b"), edges(["ghost", "a"], ["a", "b"]))).toBeNull();
		expect(findCycle(nodes("a", "b"), edges(["a", "b"], ["b", "a"], ["b", "ghost"]))).toEqual(["a", "b"]);
	});

	test("two disjoint cycles report one deterministically", () => {
		const graph = nodes("a", "b", "c", "d");
		const two = edges(["c", "d"], ["d", "c"], ["a", "b"], ["b", "a"]);
		expect(findCycle(graph, two)).toEqual(["a", "b"]);
		expect(findCycle([...graph].reverse(), [...two].reverse())).toEqual(["a", "b"]);
	});

	test("inputs are not mutated", () => {
		const graph = nodes("a", "b");
		const graphEdges = edges(["a", "b"], ["b", "a"]);
		findCycle(graph, graphEdges);
		expect(graph).toEqual([{ id: "a" }, { id: "b" }]);
		expect(graphEdges).toEqual([{ from: "a", to: "b" }, { from: "b", to: "a" }]);
	});
});
