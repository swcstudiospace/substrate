/**
 * `brief-loop-frontier`: the `## Frontier` section rendered from a loop
 * graph's nodes and edges.
 *
 * Proved here: an exact section text for a small graph; a null or empty
 * graph renders ""; a throwing input renders ""; counts are correct on a
 * diamond graph; the ready cap defaults to 10 and honours `maxReady`.
 */
import { describe, expect, test } from "bun:test";
import { frontierSection } from "./brief-loop-frontier.ts";
import type { FrontierEdgeInput, FrontierNodeInput } from "./brief-loop-frontier.ts";

function node(id: string, state: string | null): FrontierNodeInput {
	return { id, state };
}

function depends(from: string, to: string): FrontierEdgeInput {
	return { from, to, kind: "depends" };
}

/** The diamond a <- b, a <- c, {b, c} <- d, e <- b (from depends on to). */
function diamond(): { nodes: FrontierNodeInput[]; edges: FrontierEdgeInput[] } {
	return {
		nodes: [node("a", "done"), node("b", "running"), node("c", "running"), node("d", "running"), node("e", "shipped")],
		edges: [depends("b", "a"), depends("c", "a"), depends("d", "b"), depends("d", "c"), depends("e", "b")],
	};
}

describe("frontierSection", () => {
	test("renders the exact section text for a small graph", () => {
		const { nodes, edges } = diamond();
		expect(frontierSection(nodes, edges)).toBe("## Frontier\nReady: 2, total: 5, blocked: 1\n- ready: b\n- ready: c\n- blocked: d");
	});

	test("a null or empty graph renders an empty string", () => {
		expect(frontierSection(null, [])).toBe("");
		expect(frontierSection(undefined, [])).toBe("");
		expect(frontierSection([], [])).toBe("");
	});

	test("fails open: a throwing input renders an empty string", () => {
		const throwingNodes = [
			new Proxy(node("a", "done"), {
				get() {
					throw new Error("graph unavailable");
				},
			}),
		];
		expect(frontierSection(throwingNodes, [])).toBe("");
		expect(frontierSection([node("b", "running")], new Proxy([], {
			get() {
				throw new Error("edges unavailable");
			},
		}))).toBe("");
	});

	test("counts are correct on a diamond graph", () => {
		const { nodes, edges } = diamond();
		const section = frontierSection(nodes, edges);
		expect(section.split("\n")[1]).toBe("Ready: 2, total: 5, blocked: 1");
	});

	test("the ready cap defaults to 10 and honours maxReady", () => {
		const nodes = Array.from({ length: 12 }, (_, index) => node(`n${String(index).padStart(2, "0")}`, "running"));
		const capped = frontierSection(nodes, []);
		const cappedLines = capped.split("\n");
		expect(cappedLines[1]).toBe("Ready: 12, total: 12, blocked: 0");
		expect(cappedLines.filter((line) => line.startsWith("- ready:"))).toHaveLength(10);

		const two = frontierSection(nodes, [], { maxReady: 2 });
		expect(two).toBe("## Frontier\nReady: 12, total: 12, blocked: 0\n- ready: n00\n- ready: n01");
	});

	test("a graph with no blocked node renders no blocked line", () => {
		const section = frontierSection([node("a", "done"), node("b", "running")], [depends("b", "a")]);
		expect(section).toBe("## Frontier\nReady: 1, total: 2, blocked: 0\n- ready: b");
	});
});
