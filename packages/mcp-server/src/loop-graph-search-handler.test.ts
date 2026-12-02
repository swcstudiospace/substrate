/**
 * `graphSearchHandler`: the MCP-facing graph search composition over
 * `searchGraphGated` (`loop-graph-search-handler.ts`).
 *
 * Proved here: with the flag on a blast radius passes its result through
 * `{ ok: true, kind, result }` (direction defaulting to `downstream`)
 * and a shortest path passes through with `result: null` when no path
 * exists; an unknown kind — or a missing query field — answers
 * `{ ok: false }` without ever calling the search; and with the flag
 * off the handler honestly answers `{ ok: false, error }`, naming the
 * flag, again without calling the search.
 */
import { describe, expect, test } from "bun:test";
import { blastRadius, shortestPath, type GraphSearchEdge, type GraphSearchNode } from "./loop-graph-search.ts";
import { graphSearchHandler, type GraphSearchHandlerDeps, type GraphSearchHandlerInput } from "./loop-graph-search-handler.ts";
import type { GraphSearchFunctions } from "./loop-graph-search-wire.ts";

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

function deps(env: Record<string, string | undefined>, search: GraphSearchFunctions): GraphSearchHandlerDeps {
	return { nodes, edges, env, search };
}

describe("graphSearchHandler flag on", () => {
	test("a blast radius passes its result through, direction defaulting to downstream", () => {
		const h = countingSearch();
		expect(
			graphSearchHandler({ kind: "blastRadius", root: "a", direction: "downstream" }, deps(on, h.search)),
		).toEqual({ ok: true, kind: "blastRadius", result: ["a", "b", "c", "d", "e"] });
		expect(graphSearchHandler({ kind: "blastRadius", root: "a" }, deps(on, h.search))).toEqual({
			ok: true,
			kind: "blastRadius",
			result: ["a", "b", "c", "d", "e"],
		});
		expect(h.calls).toEqual(["blastRadius", "blastRadius"]);
	});

	test("a shortest path passes through, with result null when there is none", () => {
		const h = countingSearch();
		expect(graphSearchHandler({ kind: "shortestPath", from: "a", to: "e" }, deps(on, h.search))).toEqual({
			ok: true,
			kind: "shortestPath",
			result: ["a", "b", "c", "e"],
		});
		expect(graphSearchHandler({ kind: "shortestPath", from: "e", to: "a" }, deps(on, h.search))).toEqual({
			ok: true,
			kind: "shortestPath",
			result: null,
		});
		expect(h.calls).toEqual(["shortestPath", "shortestPath"]);
	});
});

describe("graphSearchHandler input validation", () => {
	test("an unknown kind is refused without calling the search", () => {
		const h = countingSearch();
		const result = graphSearchHandler({ kind: "bogus", root: "a" }, deps(on, h.search));
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("unknown");
		}
		expect(h.calls).toEqual([]);
	});

	test("a missing query field is refused without calling the search", () => {
		const h = countingSearch();
		expect(graphSearchHandler({ kind: "blastRadius" } as GraphSearchHandlerInput, deps(on, h.search)).ok).toBe(false);
		expect(graphSearchHandler({ kind: "shortestPath", from: "a" } as GraphSearchHandlerInput, deps(on, h.search)).ok).toBe(false);
		expect(h.calls).toEqual([]);
	});
});

describe("graphSearchHandler flag off", () => {
	test("the flag off answers ok false with an error naming the flag, without calling the search", () => {
		const h = countingSearch();
		const result = graphSearchHandler({ kind: "blastRadius", root: "a", direction: "downstream" }, deps({}, h.search));
		expect(result).toEqual({ ok: false, error: "graph search is disabled: SUBSTRATE_LOOP_GRAPHSEARCH is off" });
		expect(h.calls).toEqual([]);
	});
});
