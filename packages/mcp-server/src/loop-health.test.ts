import { describe, expect, test } from "bun:test";
import { foldLoopHealth, haltSignature, policyFrom, rollupEstate, usageSampleOf, type HealthTransition } from "./loop-health.ts";

const T0 = Date.parse("2026-12-20T00:00:00.000Z");
let seq = 0;
const step = (node: string, from: string, to: string, atS: number): HealthTransition => ({ node_id: node, from_state: from, to_state: to, wall_ts: new Date(T0 + atS * 1000).toISOString(), seq: seq++ });
const reset = () => {
	seq = 0;
};
const landOnce = (node: string, at: number): HealthTransition[] => [
	step(node, "PHASE_QUEUED", "PHASE_EXECUTING", at),
	step(node, "PHASE_EXECUTING", "PHASE_IN_REVIEW", at + 1),
	step(node, "PHASE_IN_REVIEW", "PHASE_MERGED", at + 2),
];

describe("foldLoopHealth", () => {
	test("no transitions is an empty loop with no halt", () => {
		reset();
		expect(foldLoopHealth("g1", [], [], T0)).toMatchObject({ convergence: "empty", halt: { advised: false }, totals: { nodes: 0, gate_pass_rate: null, wall_ms: null, idle_ms: null } });
	});

	test("every node landed is converged, with its pass rate and wall time", () => {
		reset();
		const health = foldLoopHealth("g1", [...landOnce("p1", 0), ...landOnce("p2", 10)], [], T0 + 60_000);
		expect(health.convergence).toBe("converged");
		expect(health.totals).toMatchObject({ nodes: 2, landed: 2, executions: 2, reworks: 0, gate_passes: 2, gate_pass_rate: 1, wall_ms: 12_000, idle_ms: 48_000 });
	});

	test("a node sent back from review is counted as a rework and lowers the gate pass rate", () => {
		reset();
		const transitions = [
			step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0),
			step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 1),
			step("p1", "PHASE_IN_REVIEW", "PHASE_EXECUTING", 2),
			step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 3),
			step("p1", "PHASE_IN_REVIEW", "PHASE_MERGED", 4),
		];
		const health = foldLoopHealth("g1", transitions, [], T0 + 5000);
		expect(health.nodes[0]).toMatchObject({ executions: 2, reworks: 1, landed: true });
		expect(health.totals).toMatchObject({ gate_passes: 1, reworks: 1, gate_pass_rate: 0.5 });
		expect(health.convergence).toBe("converged");
	});

	test("churning: reworks at the limit on a node that has not landed advise a halt naming the node", () => {
		reset();
		const transitions = [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)];
		for (let i = 0; i < 3; i++) transitions.push(step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 1 + i * 2), step("p1", "PHASE_IN_REVIEW", "PHASE_EXECUTING", 2 + i * 2));
		const health = foldLoopHealth("g1", transitions, [], T0 + 100);
		expect(health.convergence).toBe("churning");
		expect(health.halt).toMatchObject({ advised: true, node_id: "p1" });
		expect(health.halt.reason).toContain("sent back from review 3 times (limit 3)");
		expect(foldLoopHealth("g1", transitions, [], T0 + 100, { churnLimit: 4, maxIterations: 9 }).convergence).toBe("progressing");
	});

	test("exhausted outranks churning: more executions than the budget on an unlanded node", () => {
		reset();
		const transitions: HealthTransition[] = [];
		for (let i = 0; i < 6; i++) transitions.push(step("p1", i === 0 ? "PHASE_QUEUED" : "PHASE_IN_REVIEW", "PHASE_EXECUTING", i * 2), step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", i * 2 + 1));
		const health = foldLoopHealth("g1", transitions, [], T0 + 100, { maxIterations: 5, churnLimit: 3 });
		expect(health.convergence).toBe("exhausted");
		expect(health.halt.reason).toContain("executed 6 times against a budget of 5");
		// exactly at the budget is not exhausted.
		expect(foldLoopHealth("g1", transitions, [], T0 + 100, { maxIterations: 6, churnLimit: 99 }).convergence).toBe("progressing");
	});

	test("a landed node is never churning or exhausted, however much it was reworked", () => {
		reset();
		const transitions: HealthTransition[] = [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)];
		for (let i = 0; i < 4; i++) transitions.push(step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 1), step("p1", "PHASE_IN_REVIEW", "PHASE_EXECUTING", 2));
		transitions.push(step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 3), step("p1", "PHASE_IN_REVIEW", "PHASE_MERGED", 4));
		expect(foldLoopHealth("g1", transitions, [], T0 + 10, { maxIterations: 2, churnLimit: 1 }).convergence).toBe("converged");
	});

	test("stalled: unfinished and idle past the limit; exactly at the limit is not stalled; a converged loop is never stalled", () => {
		reset();
		const transitions = [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)];
		expect(foldLoopHealth("g1", transitions, [], T0 + 3600_000).convergence).toBe("progressing");
		const stalled = foldLoopHealth("g1", transitions, [], T0 + 3601_000);
		expect(stalled).toMatchObject({ convergence: "stalled", halt: { advised: true, node_id: "p1" } });
		reset();
		expect(foldLoopHealth("g1", landOnce("p1", 0), [], T0 + 99_999_000).convergence).toBe("converged");
	});

	test("blocks are counted; ordering is by seq, not by array order", () => {
		reset();
		const a = step("p1", "PHASE_QUEUED", "PHASE_BLOCKED", 0);
		const b = step("p1", "PHASE_BLOCKED", "PHASE_EXECUTING", 1);
		const health = foldLoopHealth("g1", [b, a], [], T0 + 10);
		expect(health.nodes[0]).toMatchObject({ blocks: 1, executions: 1, state: "PHASE_EXECUTING" });
	});

	test("spend is totalled per loop, per surface and per node, and an event without usage adds nothing", () => {
		reset();
		const usage = [
			usageSampleOf({ surface: "omp", payload: { usage: { input_tokens: 100, output_tokens: 20, cost_usd: 0.5 }, node_id: "p1" } }),
			usageSampleOf({ surface: "muse", payload: { usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0.25 } } }),
			usageSampleOf({ surface: "omp", payload: { note: "no usage here" } }),
		].filter((sample) => sample !== null);
		expect(usage).toHaveLength(2);
		const health = foldLoopHealth("g1", landOnce("p1", 0), usage, T0 + 5000);
		expect(health.spend).toEqual({ input_tokens: 110, output_tokens: 25, cost_usd: 0.75 });
		expect(health.spend_by_surface["omp"]).toEqual({ input_tokens: 100, output_tokens: 20, cost_usd: 0.5 });
		expect(health.nodes[0]).toMatchObject({ tokens: 120, cost_usd: 0.5 });
	});

	test("policy: junk values fall back to the defaults", () => {
		expect(policyFrom({ maxIterations: 0, churnLimit: Number.NaN, stallS: -5 })).toEqual({ maxIterations: 5, churnLimit: 3, stallS: 3600 });
		expect(policyFrom({ maxIterations: 7.9 })).toMatchObject({ maxIterations: 7 });
	});

	test("the halt signature names the loop, the rule and the node", () => {
		reset();
		const health = foldLoopHealth("g1", [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)], [], T0 + 7200_000);
		expect(haltSignature(health)).toBe("g1|stalled|p1");
	});
});

describe("rollupEstate", () => {
	test("convergence rate counts decided loops only, cost per landed node, pass rate and the attention list", () => {
		reset();
		const ok = foldLoopHealth("ok", landOnce("p1", 0), [{ surface: "omp", nodeId: null, inputTokens: 1, outputTokens: 1, costUsd: 2 }], T0 + 5000);
		const running = foldLoopHealth("running", [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)], [], T0 + 5000);
		const stuck: HealthTransition[] = [step("p1", "PHASE_QUEUED", "PHASE_EXECUTING", 0)];
		for (let i = 0; i < 3; i++) stuck.push(step("p1", "PHASE_EXECUTING", "PHASE_IN_REVIEW", 1), step("p1", "PHASE_IN_REVIEW", "PHASE_EXECUTING", 2));
		const churn = foldLoopHealth("churn", stuck, [{ surface: "omp", nodeId: null, inputTokens: 0, outputTokens: 0, costUsd: 4 }], T0 + 5000);
		const rollup = rollupEstate([ok, running, churn]);
		expect(rollup).toMatchObject({ loops: 3, convergence_rate: 0.5, landed_nodes: 1, cost_per_landed_node: 6, spend: { cost_usd: 6 } });
		expect(rollup.by_convergence).toMatchObject({ converged: 1, progressing: 1, churning: 1 });
		expect(rollup.gate_pass_rate).toBe(0.25);
		expect(rollup.attention).toEqual([{ graph_id: "churn", convergence: "churning", reason: expect.stringContaining("p1"), node_id: "p1" }]);
	});

	test("an estate with nothing decided has no rate, not zero", () => {
		reset();
		expect(rollupEstate([])).toMatchObject({ loops: 0, convergence_rate: null, cost_per_landed_node: null, gate_pass_rate: null, attention: [] });
	});
});

describe("a guest's usage", () => {
	test("is no spend of ours", () => {
		expect(usageSampleOf({ surface: "guest-01", payload: { usage: { input_tokens: 100, cost_usd: 5 } } })).toBeNull();
	});
});
