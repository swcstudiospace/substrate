/**
 * `loop-wave-plan`: DAG wave planner.
 *
 * Proved here: a diamond layers into `[a], [b, c], [d]`; a chain puts one
 * node per wave; a node waits for its latest predecessor, not just any;
 * a cycle (and a self-loop) returns one named cycle instead of waves;
 * empty input plans to no waves; duplicate edges and edges naming unknown
 * nodes are harmless; and the same graph plans identically whatever order
 * its nodes and edges arrive in.
 */
import { describe, expect, test } from "bun:test";
import { planWaves, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";

function nodes(...ids: string[]): WaveNode[] {
	return ids.map((id) => ({ id }));
}

function edges(...pairs: Array<[string, string]>): WaveEdge[] {
	return pairs.map(([from, to]) => ({ from, to }));
}

describe("planWaves", () => {
	test("diamond layers into three waves", () => {
		const result = planWaves(nodes("a", "b", "c", "d"), edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]));

		expect(result).toEqual({ ok: true, waves: [["a"], ["b", "c"], ["d"]] });
	});

	test("chain puts one node per wave", () => {
		const result = planWaves(nodes("a", "b", "c", "d"), edges(["a", "b"], ["b", "c"], ["c", "d"]));

		expect(result).toEqual({ ok: true, waves: [["a"], ["b"], ["c"], ["d"]] });
	});

	test("a node lands in the earliest wave after its latest predecessor", () => {
		// c depends on both a (wave 0) and b (wave 1), so it must wait for b.
		const result = planWaves(nodes("a", "b", "c"), edges(["a", "b"], ["a", "c"], ["b", "c"]));

		expect(result).toEqual({ ok: true, waves: [["a"], ["b"], ["c"]] });
	});

	test("independent sources share wave 0, sorted", () => {
		const result = planWaves(nodes("z", "m", "a"), []);

		expect(result).toEqual({ ok: true, waves: [["a", "m", "z"]] });
	});

	test("empty input plans to no waves", () => {
		expect(planWaves([], [])).toEqual({ ok: true, waves: [] });
	});

	test("a cycle returns one named cycle, closed at the first node", () => {
		const result = planWaves(nodes("a", "b", "c"), edges(["a", "b"], ["b", "c"], ["c", "a"]));

		expect(result).toEqual({ ok: false, cycle: ["a", "b", "c", "a"] });
	});

	test("a self-loop is a cycle", () => {
		const result = planWaves(nodes("a"), edges(["a", "a"]));

		expect(result).toEqual({ ok: false, cycle: ["a", "a"] });
	});

	test("a cycle reachable past acyclic nodes names only the cycle", () => {
		const result = planWaves(nodes("root", "a", "b"), edges(["root", "a"], ["a", "b"], ["b", "a"]));

		expect(result).toEqual({ ok: false, cycle: ["a", "b", "a"] });
	});

	test("duplicate edges are harmless", () => {
		const result = planWaves(
			nodes("a", "b", "c"),
			edges(["a", "b"], ["a", "b"], ["b", "c"], ["a", "b"], ["b", "c"]),
		);

		expect(result).toEqual({ ok: true, waves: [["a"], ["b"], ["c"]] });
	});

	test("duplicate node ids collapse to one node", () => {
		const result = planWaves(nodes("a", "a", "b"), edges(["a", "b"]));

		expect(result).toEqual({ ok: true, waves: [["a"], ["b"]] });
	});

	test("edges naming unknown nodes are ignored", () => {
		const result = planWaves(
			nodes("a", "b"),
			edges(["ghost", "a"], ["a", "b"], ["b", "phantom"], ["nowhere", "ghost"]),
		);

		expect(result).toEqual({ ok: true, waves: [["a"], ["b"]] });
	});

	test("unknown nodes alone plan to no waves", () => {
		expect(planWaves([], edges(["a", "b"]))).toEqual({ ok: true, waves: [] });
	});

	test("planning is deterministic whatever order nodes and edges arrive in", () => {
		const forward = planWaves(
			nodes("a", "b", "c", "d", "e"),
			edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"], ["d", "e"]),
		);
		const shuffled = planWaves(
			nodes("e", "d", "c", "b", "a"),
			edges(["c", "d"], ["d", "e"], ["b", "d"], ["a", "c"], ["a", "b"]),
		);

		expect(shuffled).toEqual(forward);
		expect(forward).toEqual({ ok: true, waves: [["a"], ["b", "c"], ["d"], ["e"]] });
	});

	test("the named cycle is deterministic whatever order the cycle arrives in", () => {
		const forward = planWaves(nodes("a", "b", "c"), edges(["a", "b"], ["b", "c"], ["c", "a"]));
		const shuffled = planWaves(nodes("c", "b", "a"), edges(["c", "a"], ["b", "c"], ["a", "b"]));

		expect(shuffled).toEqual(forward);
	});

	test("inputs are not mutated", () => {
		const nodeList = nodes("b", "a", "c");
		const edgeList = edges(["a", "c"], ["a", "b"]);
		const nodeSnapshot = nodeList.map((node) => ({ ...node }));
		const edgeSnapshot = edgeList.map((edge) => ({ ...edge }));

		planWaves(nodeList, edgeList);

		expect(nodeList).toEqual(nodeSnapshot);
		expect(edgeList).toEqual(edgeSnapshot);
	});
});
