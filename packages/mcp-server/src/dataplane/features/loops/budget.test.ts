import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../service.ts";
import { BUDGET_SET_ACTION, budgetSessionOf } from "../../../loop-budget.ts";
import { BUDGET_CHANGE, BUDGET_HOLD, budgetChangeModule, budgetHoldGate, budgetHoldModule, COVERAGE, coverageModule, currentLimits, spendCoverage } from "./budget.ts";
import { graph, peer, runner, who, world } from "./loops.testkit.ts";

const limits = (maxTokens: number) => ({ maxTokens, maxCostUsd: null, maxWallS: null });

function budgetWorld() {
	let append: (tokens: number, surface: string) => void = () => {};
	const substrate = {
		loopBudgetSetReply: (async (caller, input) => {
			append(input.max_tokens as number, caller.surface as string);
			return { status: 200, body: { ok: true } };
		}) as Substrate["loopBudgetSetReply"],
	};
	const w = world([budgetChangeModule, budgetHoldModule, coverageModule], { substrate });
	w.graphs.set("g1", graph("g1", [{ node_id: "n1" }, { node_id: "n2", state: "unstarted" }]));
	append = (tokens, surface) => {
		w.append({ graph_id: "g1", session_id: budgetSessionOf("g1"), payload: { action: BUDGET_SET_ACTION, scope: "loop", max_tokens: tokens, max_cost_usd: null, max_wall_s: null } }, surface as never);
	};
	return { w, setBudget: (tokens: number) => append(tokens, "claude-code") };
}

const change = (to: number) => ({ graphId: "g1", scope: "loop", from: limits(100), to: limits(to), reason: "more room" });

describe("CF-LOOPS-03", () => {
	test("Given a budget of 100 tokens, when its own setter requests 1000 and tries to approve, then the approval is refused and the limit stays 100.", async () => {
		const { w, setBudget } = budgetWorld();
		setBudget(100);
		const made = await w.harness.create(runner, BUDGET_CHANGE, change(1000));
		if (!made.ok) throw new Error(made.error);
		expect(await w.harness.act(runner, BUDGET_CHANGE, made.record.key, "approve")).toMatchObject({ ok: false, code: "dataplane.forbidden" });
		expect(await currentLimits(await w.server(), "g1", "loop")).toEqual(limits(100));
	});

	test("Given two approved loosenings from the same starting limits, when both apply, then the second finds the limits changed and does not overwrite the first.", async () => {
		const { w, setBudget } = budgetWorld();
		setBudget(100);
		const first = await w.harness.create(runner, BUDGET_CHANGE, change(1000));
		const second = await w.harness.create(runner, BUDGET_CHANGE, change(5000));
		if (!first.ok || !second.ok) throw new Error("not requested");
		await Promise.all([w.harness.act(peer, BUDGET_CHANGE, first.record.key, "approve"), w.harness.act(peer, BUDGET_CHANGE, second.record.key, "approve")]);
		await w.harness.sweep();
		const applied = (await currentLimits(await w.server(), "g1", "loop")).maxTokens;
		const states = (await w.harness.features.list(BUDGET_CHANGE)).map((record) => record.state);
		const requested: (number | null)[] = [1000, 5000];
		expect(requested).toContain(applied);
		expect(states.filter((state) => state === "applied")).toHaveLength(1);
	});
});

const spend = (w: ReturnType<typeof budgetWorld>["w"], nodeId: string, tokens: number) => w.append({ graph_id: "g1", node_id: nodeId, payload: { node_id: nodeId, usage: { input_tokens: tokens, output_tokens: 0 } } });
const claim = (surface: string, sessionId: string) => ({ graphId: "g1", nodeId: "n2", surface: who(surface).surface, sessionId });

describe("CF-LOOPS-04", () => {
	test("Given an exceeded loop budget under enforce, when another surface claims the next node, then the claim is refused before the lease is taken.", async () => {
		const { w, setBudget } = budgetWorld();
		setBudget(100);
		w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING");
		spend(w, "n1", 500);
		const verdict = await budgetHoldGate(await w.server(), claim("cursor", "s2"), "enforce");
		expect(verdict.refusal?.reason).toBe("loop-budget-held");
		expect(w.graphs.get("g1")?.nodes[1]?.claimed_by).toBeNull();
	});

	test("Given one waiver and two concurrent claims, when both run, then exactly one consumes the waiver.", async () => {
		const { w, setBudget } = budgetWorld();
		setBudget(100);
		spend(w, "n1", 500);
		const context = await w.server();
		await budgetHoldGate(context, claim("cursor", "s1"), "enforce");
		const held = (await w.harness.features.list<{ nodeId: string }>(BUDGET_HOLD)).find((record) => record.data.nodeId === "n2");
		if (held === undefined) throw new Error("no hold");
		expect((await w.harness.act(peer, BUDGET_HOLD, held.key, "waive", { reason: "one more" })).ok).toBe(true);
		const verdicts = await Promise.all([budgetHoldGate(context, claim("cursor", "s1"), "enforce"), budgetHoldGate(context, claim("codex", "s2"), "enforce")]);
		expect(verdicts.filter((verdict) => verdict.refusal === undefined)).toHaveLength(1);
	});
});

describe("CF-LOOPS-05", () => {
	test("Given ten executions and no usage payload, when the budget is read, then spend is flagged insufficient rather than a clean ok.", async () => {
		const { w } = budgetWorld();
		for (let seq = 1; seq <= 10; seq += 1) w.transition("g1", "n1", seq, "PHASE_PLANNED", "PHASE_EXECUTING");
		const coverage = await spendCoverage(await w.server(), "g1");
		expect(coverage.state).toBe("insufficient");
		expect(coverage.measurement?.executions).toBe(10);
	});

	test("Given usage arriving while the sweep measures, when the next sweep runs, then the share is recomputed and nothing is counted twice.", async () => {
		const { w } = budgetWorld();
		await w.harness.observe(w.transition("g1", "n1", 1, "PHASE_PLANNED", "PHASE_EXECUTING"));
		await w.harness.sweep();
		expect((await w.harness.features.get(COVERAGE, "g1"))?.state).toBe("insufficient");
		w.advance(1);
		spend(w, "n1", 5);
		spend(w, "n1", 5);
		await w.harness.sweep();
		const record = await w.harness.features.get<{ executions: number; executionsWithUsage: number }>(COVERAGE, "g1");
		expect(record?.state).toBe("sufficient");
		expect(record?.data).toMatchObject({ executions: 1, executionsWithUsage: 1 });
	});
});
