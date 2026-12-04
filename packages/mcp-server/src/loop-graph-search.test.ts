/**
 * `blastRadius` / `shortestPath`: pure BFS graph search.
 *
 * Proved here: downstream follows edges forward, upstream backward,
 * and both is their union — each sorted with the root included;
 * `shortestPath` returns the shortest directed path or `null` when
 * there is none; a cycle terminates; and an unknown root/end yields
 * `[]` / `null` rather than throwing.
 */
import { describe, expect, test } from "bun:test";
import {
	blastRadius,
	extractSubgraph,
	searchNodes,
	shortestPath,
	type GraphSearchEdge,
	type GraphSearchNode,
} from "./loop-graph-search.ts";

const nodes: GraphSearchNode[] = [
	{ id: "e" },
	{ id: "a" },
	{ id: "d" },
	{ id: "b" },
	{ id: "c" },
	{ id: "f" },
];

const edges: GraphSearchEdge[] = [
	{ from: "a", to: "b" },
	{ from: "b", to: "c" },
	{ from: "b", to: "d" },
	{ from: "c", to: "e" },
];

describe("blastRadius", () => {
	test("downstream follows edges forward, root included, sorted", () => {
		expect(blastRadius(nodes, edges, "b", "downstream")).toEqual(["b", "c", "d", "e"]);
		expect(blastRadius(nodes, edges, "a", "downstream")).toEqual(["a", "b", "c", "d", "e"]);
		expect(blastRadius(nodes, edges, "e", "downstream")).toEqual(["e"]);
	});

	test("upstream follows edges backward, root included, sorted", () => {
		expect(blastRadius(nodes, edges, "b", "upstream")).toEqual(["a", "b"]);
		expect(blastRadius(nodes, edges, "e", "upstream")).toEqual(["a", "b", "c", "e"]);
		expect(blastRadius(nodes, edges, "a", "upstream")).toEqual(["a"]);
	});

	test("both is the union of upstream and downstream", () => {
		expect(blastRadius(nodes, edges, "b", "both")).toEqual(["a", "b", "c", "d", "e"]);
		expect(blastRadius(nodes, edges, "e", "both")).toEqual(["a", "b", "c", "e"]);
		expect(blastRadius(nodes, edges, "f", "both")).toEqual(["f"]);
	});

	test("an unknown root yields an empty set, never a throw", () => {
		expect(blastRadius(nodes, edges, "missing", "downstream")).toEqual([]);
		expect(blastRadius(nodes, edges, "missing", "upstream")).toEqual([]);
		expect(blastRadius(nodes, edges, "missing", "both")).toEqual([]);
		expect(blastRadius([], [], "a", "both")).toEqual([]);
		expect(blastRadius([], edges, "a", "both")).toEqual([]);
	});
});

describe("shortestPath", () => {
	test("returns the shortest directed path, inclusive", () => {
		expect(shortestPath(nodes, edges, "a", "e")).toEqual(["a", "b", "c", "e"]);
		expect(shortestPath(nodes, edges, "b", "d")).toEqual(["b", "d"]);
	});

	test("returns null when there is no path", () => {
		expect(shortestPath(nodes, edges, "e", "a")).toBeNull();
		expect(shortestPath(nodes, edges, "f", "a")).toBeNull();
	});

	test("a known node to itself is the single-node path", () => {
		expect(shortestPath(nodes, edges, "a", "a")).toEqual(["a"]);
	});

	test("an unknown endpoint yields null, never a throw", () => {
		expect(shortestPath(nodes, edges, "missing", "a")).toBeNull();
		expect(shortestPath(nodes, edges, "a", "missing")).toBeNull();
		expect(shortestPath(nodes, edges, "missing", "missing")).toBeNull();
		expect(shortestPath([], [], "a", "a")).toBeNull();
	});
});

describe("cycle safety", () => {
	const cyclicNodes: GraphSearchNode[] = [{ id: "x" }, { id: "y" }, { id: "z" }, { id: "w" }];
	const cyclicEdges: GraphSearchEdge[] = [
		{ from: "x", to: "y" },
		{ from: "y", to: "z" },
		{ from: "z", to: "x" },
		{ from: "z", to: "w" },
	];

	test("blastRadius terminates on a cycle", () => {
		expect(blastRadius(cyclicNodes, cyclicEdges, "x", "downstream")).toEqual([
			"w",
			"x",
			"y",
			"z",
		]);
		expect(blastRadius(cyclicNodes, cyclicEdges, "x", "both")).toEqual(["w", "x", "y", "z"]);
	});

	test("shortestPath terminates on a cycle", () => {
		expect(shortestPath(cyclicNodes, cyclicEdges, "x", "w")).toEqual(["x", "y", "z", "w"]);
		expect(shortestPath(cyclicNodes, cyclicEdges, "w", "x")).toBeNull();
	});
});

describe("purity", () => {
	test("inputs are not mutated", () => {
		const before = JSON.stringify({ nodes, edges });
		blastRadius(nodes, edges, "a", "both");
		shortestPath(nodes, edges, "a", "e");
		expect(JSON.stringify({ nodes, edges })).toBe(before);
	});
});
const HOUR = 3_600_000;
const NOW = Date.parse("2026-12-01T00:00:00.000Z");

// Hand-computed fixture: ages at NOW are a=48h b=25h c=1h d=30h e=2h f=49h.
const richNodes: GraphSearchNode[] = [
	{ id: "a", state: "completed", phase: "ship", lastTransitionMs: NOW - 48 * HOUR, loopCount: 0 },
	{ id: "b", state: "ready", phase: "execute", lastTransitionMs: NOW - 25 * HOUR, loopCount: 1 },
	{ id: "c", state: "ready", phase: "execute", lastTransitionMs: NOW - 1 * HOUR, loopCount: 0 },
	{ id: "d", state: "running", phase: "verify", lastTransitionMs: NOW - 30 * HOUR, loopCount: 3 },
	{ id: "e", state: "running", phase: "plan", lastTransitionMs: NOW - 2 * HOUR, loopCount: 4 },
	{ id: "f", state: "backlog", phase: "discuss", lastTransitionMs: NOW - 49 * HOUR, loopCount: 2 },
];

describe("searchNodes", () => {
	test("filtered search matches the hand-computed oracle", () => {
		expect(searchNodes(richNodes, { state: "ready" }, NOW).matches.map((node) => node.id)).toEqual(["b", "c"]);
		expect(searchNodes(richNodes, { phase: "execute" }, NOW).matches.map((node) => node.id)).toEqual(["b", "c"]);
		expect(searchNodes(richNodes, { minAgeMs: 24 * HOUR }, NOW).matches.map((node) => node.id)).toEqual(["a", "b", "d", "f"]);
		expect(searchNodes(richNodes, { minLoopCount: 3 }, NOW).matches.map((node) => node.id)).toEqual(["d", "e"]);
		expect(searchNodes(richNodes, { state: "running", minLoopCount: 3 }, NOW).matches.map((node) => node.id)).toEqual(["d", "e"]);
		expect(searchNodes(richNodes, { state: "running", phase: "verify" }, NOW).matches.map((node) => node.id)).toEqual(["d"]);
		expect(searchNodes(richNodes, { state: "ready", phase: "execute", minAgeMs: 24 * HOUR }, NOW).matches.map((node) => node.id)).toEqual(["b"]);
		expect(searchNodes(richNodes, { maxAgeMs: 2 * HOUR }, NOW).matches.map((node) => node.id)).toEqual(["c", "e"]);
		expect(searchNodes(richNodes, { maxLoopCount: 1 }, NOW).matches.map((node) => node.id)).toEqual(["a", "b", "c"]);
	});

	test("empty result is a labelled empty set with the applied filters echoed", () => {
		const result = searchNodes(richNodes, { state: "completed", phase: "execute" }, NOW);
		expect(result.matches).toEqual([]);
		expect(result.matchCount).toBe(0);
		expect(result.empty).toBe(true);
		expect(result.appliedFilters).toEqual({
			state: "completed",
			phase: "execute",
			minAgeMs: null,
			maxAgeMs: null,
			minLoopCount: null,
			maxLoopCount: null,
		});
	});

	test("a node with unknown age or loop count never satisfies those filters", () => {
		const sparse: GraphSearchNode[] = [{ id: "g", state: "ready", phase: "execute" }];
		expect(searchNodes(sparse, { minAgeMs: 0 }, NOW).empty).toBe(true);
		expect(searchNodes(sparse, { minLoopCount: 0 }, NOW).empty).toBe(true);
		expect(searchNodes(richNodes, { minAgeMs: 0 }, undefined).empty).toBe(true);
	});
});

describe("extractSubgraph", () => {
	test("subgraph extraction returns the induced subgraph only", () => {
		const sub = extractSubgraph(richNodes, edges, ["b", "c", "d"]);
		expect(sub.nodes.map((node) => node.id)).toEqual(["b", "c", "d"]);
		// c -> e drops: e is not in the selection. a -> b drops: a is not in it.
		expect(sub.edges).toEqual([
			{ from: "b", to: "c" },
			{ from: "b", to: "d" },
		]);
		expect(sub.empty).toBe(false);
	});

	test("an unknown id is ignored, never thrown", () => {
		const sub = extractSubgraph(richNodes, edges, ["missing", "a"]);
		expect(sub.nodes.map((node) => node.id)).toEqual(["a"]);
		expect(sub.edges).toEqual([]);
	});

	test("an empty selection is a labelled empty subgraph", () => {
		const sub = extractSubgraph(richNodes, edges, []);
		expect(sub.nodes).toEqual([]);
		expect(sub.edges).toEqual([]);
		expect(sub.empty).toBe(true);
	});
});

