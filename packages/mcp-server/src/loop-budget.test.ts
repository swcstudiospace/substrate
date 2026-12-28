import { describe, expect, test } from "bun:test";
import { budgetHaltSignature, evaluateBudget, foldBudgets, loopBudgetFromEnv, parseBudgetInput, type BudgetRecord, type BudgetRow } from "./loop-budget.ts";

const rec = (limits: Partial<BudgetRecord["limits"]>, scope: BudgetRecord["scope"] = "loop"): BudgetRecord => ({ scope, limits: { maxTokens: null, maxCostUsd: null, maxWallS: null, ...limits }, set_by: "omp", set_at: "2026-12-20T00:00:00.000Z" });
const set = (surface: string, payload: Record<string, unknown>, atS = 0): BudgetRow => ({ surface, ts: new Date(Date.UTC(2026, 11, 20, 0, 0, atS)).toISOString(), payload: { action: "loop.budget.set", ...payload } });

describe("parseBudgetInput", () => {
	test("a loop budget and a phase budget; at least one positive limit", () => {
		expect(parseBudgetInput({ max_tokens: 1000, max_cost_usd: 2.5 })).toEqual({ ok: true, scope: "loop", limits: { maxTokens: 1000, maxCostUsd: 2.5, maxWallS: null }, clear: false });
		expect(parseBudgetInput({ node_id: "p1", max_wall_s: 600 })).toMatchObject({ ok: true, scope: "phase:p1" });
		expect(parseBudgetInput({}).ok).toBe(false);
		expect(parseBudgetInput({ clear: true })).toMatchObject({ ok: true, clear: true });
	});

	test("junk is refused with a reason: non-positive, fractional tokens, oversized, a bad node id, clear with limits", () => {
		for (const bad of [{ max_tokens: 0 }, { max_tokens: 1.5 }, { max_tokens: -1 }, { max_cost_usd: "5" }, { max_wall_s: 1e12 }, { node_id: "bad id!", max_tokens: 1 }, { clear: true, max_tokens: 1 }]) expect(parseBudgetInput(bad as never).ok).toBe(false);
	});
});

describe("foldBudgets", () => {
	test("the latest note for a scope wins; scopes are independent; a clear removes", () => {
		const budgets = foldBudgets([set("omp", { scope: "loop", max_tokens: 100 }, 0), set("muse", { scope: "loop", max_tokens: 200 }, 1), set("omp", { scope: "phase:p1", max_cost_usd: 1 }, 2), set("omp", { scope: "phase:p1", clear: true }, 3)]);
		expect([...budgets.keys()]).toEqual(["loop"]);
		expect(budgets.get("loop")).toMatchObject({ limits: { maxTokens: 200 }, set_by: "muse" });
	});

	test("a note with an unreadable scope, no limits or another action is skipped", () => {
		expect(foldBudgets([set("omp", { scope: "nonsense", max_tokens: 1 }), set("omp", { scope: "loop" }), { surface: "omp", ts: "t", payload: { action: "other", scope: "loop", max_tokens: 1 } }]).size).toBe(0);
	});
});

describe("evaluateBudget", () => {
	test("ok below 80 %, warn from 80 %, exceeded from 100 %: the worst limit decides and names itself", () => {
		const budget = rec({ maxTokens: 1000, maxCostUsd: 10 });
		expect(evaluateBudget(budget, { tokens: 500, costUsd: 1, wallS: 10, activeS: 10 })).toMatchObject({ state: "ok", halt_at: null, binding: "tokens" });
		expect(evaluateBudget(budget, { tokens: 100, costUsd: 8, wallS: 10, activeS: 10 })).toMatchObject({ state: "warn", binding: "cost_usd" });
		const over = evaluateBudget(budget, { tokens: 1000, costUsd: 1, wallS: 10, activeS: 10 });
		expect(over).toMatchObject({ state: "exceeded", halt_at: "next-seam", binding: "tokens" });
		expect(over.tokens).toMatchObject({ used: 1, remaining: 0, eta_s: 0 });
	});

	test("the burn forecast: spend per active second and the seconds to the limit; none before anything was spent", () => {
		const status = evaluateBudget(rec({ maxTokens: 1000 }), { tokens: 200, costUsd: 0, wallS: 100, activeS: 100 });
		expect(status.tokens).toMatchObject({ burn_per_s: 2, remaining: 800, eta_s: 400 });
		expect(evaluateBudget(rec({ maxTokens: 1000 }), { tokens: 0, costUsd: 0, wallS: 100, activeS: 100 }).tokens).toMatchObject({ burn_per_s: null, eta_s: null });
		expect(evaluateBudget(rec({ maxTokens: 1000 }), { tokens: 5, costUsd: 0, wallS: 0, activeS: 0 }).tokens?.burn_per_s).toBeNull();
	});

	test("a wall limit counts elapsed seconds and burns one per second", () => {
		const status = evaluateBudget(rec({ maxWallS: 600 }), { tokens: 0, costUsd: 0, wallS: 540, activeS: 10 });
		expect(status).toMatchObject({ state: "warn", binding: "wall_s" });
		expect(status.wall_s).toMatchObject({ used: 0.9, burn_per_s: 1, eta_s: 60 });
	});

	test("a budget with no limits set on a dimension reports null for it", () => {
		expect(evaluateBudget(rec({ maxCostUsd: 5 }), { tokens: 9, costUsd: 1, wallS: 1, activeS: 1 })).toMatchObject({ tokens: null, wall_s: null });
	});
});

describe("settings and signatures", () => {
	test("on for 1, true, yes or on, else off; the halt signature names the loop, scope and limit", () => {
		expect(loopBudgetFromEnv(" ON ")).toBe(true);
		expect(loopBudgetFromEnv("true")).toBe(true);
		expect(loopBudgetFromEnv("enabled")).toBe(false);
		expect(budgetHaltSignature("g1", { scope: "phase:p2", binding: "cost_usd" })).toBe("g1|over-budget|phase:p2|cost_usd");
	});
});
