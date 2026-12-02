/**
 * `searchGraphGated`: the graph search wiring behind
 * `SUBSTRATE_LOOP_GRAPHSEARCH` (default off).
 *
 * Proved here: with the flag off the search is never called and the
 * answer is `{ searched: false }`; with the flag on a blast radius
 * delegates to `blastRadius` and a shortest path to `shortestPath`,
 * each answering `{ searched: true, result }`; and a search that
 * throws fails open as `{ searched: false, error }` with the error's
 * class name only, never its message.
 */
import { describe, expect, test } from "bun:test";
import { blastRadius, shortestPath, type GraphSearchEdge, type GraphSearchNode } from "./loop-graph-search.ts";
import {
	isLoopGraphSearchEnabled,
	searchGraphGated,
	type GraphSearchFunctions,
	type GraphSearchQuery,
} from "./loop-graph-search-wire.ts";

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

const on = { SUBSTRATE_LOOP_GRAPHSEARCH: "on" };
const blast: GraphSearchQuery = { kind: "blastRadius", root: "a", direction: "downstream" };
const path: GraphSearchQuery = { kind: "shortestPath", from: "a", to: "e" };

interface CountingSearch {
	calls: string[];
	search: GraphSearchFunctions;
}

/** The real search functions, counting every call by name. */
function countingSearch(): CountingSearch {
	const calls: string[] = [];
	return {
		calls,
		search: {
			blastRadius: (n, e, root, direction) => {
				calls.push("blastRadius");
				return blastRadius(n, e, root, direction);
			},
			shortestPath: (n, e, from, to) => {
				calls.push("shortestPath");
				return shortestPath(n, e, from, to);
			},
		},
	};
}

describe("searchGraphGated flag off", () => {
	test("flag off never calls the search and answers searched false", () => {
		const h = countingSearch();
		expect(searchGraphGated(nodes, edges, blast, { env: {}, search: h.search })).toEqual({ searched: false });
		expect(searchGraphGated(nodes, edges, path, { env: { SUBSTRATE_LOOP_GRAPHSEARCH: "off" }, search: h.search })).toEqual({
			searched: false,
		});
		expect(h.calls).toEqual([]);
	});
});

describe("searchGraphGated flag on", () => {
	test("blastRadius delegates and returns the sorted reachable set", () => {
		const h = countingSearch();
		const result = searchGraphGated(nodes, edges, blast, { env: on, search: h.search });
		expect(result).toEqual({ searched: true, result: ["a", "b", "c", "d", "e"] });
		expect(h.calls).toEqual(["blastRadius"]);
	});

	test("shortestPath delegates and returns the path, or null when there is none", () => {
		const h = countingSearch();
		expect(searchGraphGated(nodes, edges, path, { env: on, search: h.search })).toEqual({
			searched: true,
			result: ["a", "b", "c", "e"],
		});
		expect(searchGraphGated(nodes, edges, { kind: "shortestPath", from: "e", to: "a" }, { env: on, search: h.search })).toEqual({
			searched: true,
			result: null,
		});
		expect(h.calls).toEqual(["shortestPath", "shortestPath"]);
	});

	test("the default search is the real loop-graph-search implementation", () => {
		expect(searchGraphGated(nodes, edges, blast, { env: on })).toEqual({ searched: true, result: ["a", "b", "c", "d", "e"] });
		expect(searchGraphGated(nodes, edges, path, { env: on })).toEqual({ searched: true, result: ["a", "b", "c", "e"] });
	});
});

describe("searchGraphGated fail-open", () => {
	test("a throwing search answers searched false with the error name only", () => {
		const search: GraphSearchFunctions = {
			blastRadius: () => {
				throw new TypeError("secret payload");
			},
			shortestPath: () => {
				throw new TypeError("secret payload");
			},
		};
		expect(searchGraphGated(nodes, edges, blast, { env: on, search })).toEqual({ searched: false, error: "TypeError" });
		expect(searchGraphGated(nodes, edges, path, { env: on, search })).toEqual({ searched: false, error: "TypeError" });
	});

	test("a non-Error throw is reported as UnknownError, never propagated", () => {
		const search: GraphSearchFunctions = {
			blastRadius: () => {
				throw "boom";
			},
			shortestPath: () => {
				throw "boom";
			},
		};
		expect(searchGraphGated(nodes, edges, blast, { env: on, search })).toEqual({ searched: false, error: "UnknownError" });
	});
});

describe("isLoopGraphSearchEnabled", () => {
	test("only an explicit on value enables graph search, matching config.ts toggleOn", () => {
		expect(isLoopGraphSearchEnabled({})).toBe(false);
		expect(isLoopGraphSearchEnabled({ SUBSTRATE_LOOP_GRAPHSEARCH: "off" })).toBe(false);
		expect(isLoopGraphSearchEnabled({ SUBSTRATE_LOOP_GRAPHSEARCH: "bogus" })).toBe(false);
		for (const value of ["on", "ON", " on ", "1", "true", "TRUE", "yes", "Yes"]) {
			expect(isLoopGraphSearchEnabled({ SUBSTRATE_LOOP_GRAPHSEARCH: value }), value).toBe(true);
		}
	});
});
