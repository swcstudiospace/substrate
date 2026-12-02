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
