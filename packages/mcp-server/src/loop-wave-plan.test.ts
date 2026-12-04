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
import { estimateErrorMs, estimateNodeCost, planWaves, predictedMakespan, type DurationHistory, type WaveEdge, type WaveNode } from "./loop-wave-plan.ts";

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

describe("wave cost estimation on recorded durations (S6 6.2)", () => {
	const history: DurationHistory = {
		plan: { count: 4, p50Ms: 100, p95Ms: 160 },
		impl: { count: 3, p50Ms: 200, p95Ms: 260 },
		verify: { count: 2, p50Ms: 50, p95Ms: 80 },
	};
	const phased: WaveNode[] = [
		{ id: "a", phase: "plan" },
		{ id: "b", phase: "impl" },
		{ id: "c", phase: "impl" },
		{ id: "d", phase: "verify" },
	];
	const graphEdges = edges(["a", "b"], ["a", "c"], ["b", "d"], ["c", "d"]);

	test("with recorded history the makespan is present and slower nodes dominate their wave", () => {
		const node = estimateNodeCost({ id: "b", phase: "impl" }, history);
		expect(node).toEqual({ nodeId: "b", phase: "impl", costMs: 200, provisional: false, label: "recorded (n=3)", reason: null, sampleCount: 3 });

		const result = predictedMakespan(phased, graphEdges, history);
		expect(result.provisional).toBe(false);
		expect(result.reason).toBeNull();
		expect(result.waves).toEqual([
			{ waveIndex: 0, nodeIds: ["a"], predictedMs: 100, provisional: false, label: "recorded (n=4)", reason: null, errorMs: null },
			{ waveIndex: 1, nodeIds: ["b", "c"], predictedMs: 200, provisional: false, label: "recorded (n=6)", reason: null, errorMs: null },
			{ waveIndex: 2, nodeIds: ["d"], predictedMs: 50, provisional: false, label: "recorded (n=2)", reason: null, errorMs: null },
		]);
		expect(result.predictedMakespanMs).toBe(350);
		expect(result.label).toBe("recorded");
	});

	test("with recorded history the per-wave error is predicted minus actual for the board", () => {
		const result = predictedMakespan(phased, graphEdges, history, { actualByWave: [120, 180, 60], nowMs: 1000 });
		expect(result.actualMakespanMs).toBe(360);
		expect(result.errorMs).toBe(-10);
		expect(result.waves[0]?.errorMs).toBe(-20);
		expect(result.waves[1]?.errorMs).toBe(20);
		expect(result.waves[2]?.errorMs).toBe(-10);
		expect(result.predictedCompletionMs).toBe(1350);
		expect(estimateErrorMs(200, 180)).toBe(20);
		expect(estimateErrorMs(100, null)).toBeNull();
		expect(estimateErrorMs(null, null)).toBeNull();
	});

	test("without history the estimate is labelled provisional with a reason, never zero", () => {
		const node = estimateNodeCost({ id: "b", phase: "impl" }, null);
		expect(node.costMs).toBeNull();
		expect(node.costMs).not.toBe(0);
		expect(node.provisional).toBe(true);
		expect(node.label).toContain("provisional");
		expect(node.reason).toContain("cold history");

		const result = predictedMakespan(phased, graphEdges);
		expect(result.provisional).toBe(true);
		expect(result.predictedMakespanMs).toBeNull();
		expect(result.predictedMakespanMs).not.toBe(0);
		expect(result.label).toContain("provisional");
		expect(result.reason).toContain("cold history");
		expect(result.waves.every((wave) => wave.provisional && wave.predictedMs === null && wave.label.includes("provisional") && wave.reason !== null)).toBe(true);
		expect(estimateErrorMs(result.predictedMakespanMs, 100)).toBeNull();
	});

	test("history that has no entry for a phase is provisional for that phase only", () => {
		const missing = estimateNodeCost({ id: "z", phase: "unknown-phase" }, history);
		expect(missing.provisional).toBe(true);
		expect(missing.costMs).toBeNull();
		expect(missing.reason).toContain("unknown-phase");

		const result = predictedMakespan(phased, graphEdges, { plan: { count: 4, p50Ms: 100, p95Ms: 160 }, verify: { count: 2, p50Ms: 50, p95Ms: 80 } });
		expect(result.provisional).toBe(true);
		expect(result.predictedMakespanMs).toBeNull();
		expect(result.waves[0]?.provisional).toBe(false);
		expect(result.waves[1]?.provisional).toBe(true);
	});
});
