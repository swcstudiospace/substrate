/**
 * The loop budget governor (J2: F35) at the service seam, over a fake ledger: budgets set, replaced and cleared on the loop's own chain, spend read from the J1 fold, the state and the
 * burn forecast, the halt advice written once, and refusals typed.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
const MUSE = { surface: "muse" } as const;
const T0 = Math.floor((Date.now() - 600_000) / 1000) * 1000;
let key = 0;
const transition = (graph: string, node: string, seq: number, from: string, to: string) => {
	key += 1;
	return { surface: "omp" as const, kind: "note" as const, summary: `${node} ${from} -> ${to}`, session_id: `s-${graph}`, ts: new Date(T0 + seq * 1000).toISOString(), payload: { action: "loop.transition", graph_id: graph, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `budget-key-${key}`, wall_ts: new Date(T0 + seq * 1000).toISOString(), seq, schema_version: "1" } };
};

function world(env: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_LOOP_BUDGET: "on", ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const spend = (substrate: Substrate, graph: string, node: string, tokens: number, cost: number) => substrate.emit({ surface: "omp", kind: "note", summary: "model call", session_id: `s-${graph}`, graph_id: graph, payload: { usage: { input_tokens: tokens, output_tokens: 0, cost_usd: cost }, node_id: node } });
const GRAPH = "ut-budget-g1";

async function running(substrate: Substrate) {
	await substrate.emit(transition(GRAPH, "p1", 1, "PHASE_QUEUED", "PHASE_EXECUTING"));
	await substrate.emit(transition(GRAPH, "p2", 2, "PHASE_QUEUED", "PHASE_EXECUTING"));
	await spend(substrate, GRAPH, "p1", 600, 3);
	await spend(substrate, GRAPH, "p2", 300, 1);
}

describe("refusals", () => {
	test("off, unauthenticated, missing graph and a malformed budget are typed", async () => {
		expect((await world({ SUBSTRATE_LOOP_BUDGET: "off" }).substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ error: "loop-budget.disabled" });
		const { substrate } = world();
		expect((await substrate.loopBudgetSetReply({ surface: null }, { graph_id: GRAPH, max_tokens: 1 })).status).toBe(401);
		expect((await substrate.loopBudgetSetReply(OMP, { max_tokens: 1 })).status).toBe(400);
		expect((await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ error: "loop-budget.invalid" });
		expect((await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_tokens: -5 })).status).toBe(400);
	});

	test("a graph of a repository outside the caller's grant is refused for set and read", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world(scope);
		expect((await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_tokens: 5 })).status).toBe(403);
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).status).toBe(403);
	});
});

describe("loop_budget_set and loop_budget", () => {
	test("no budget set is none, not ok", async () => {
		const { substrate } = world();
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ budgets: [], state: "none", halt_at: null });
	});

	test("under budget is ok with the burn forecast; spend is the J1 fold of the ledger", async () => {
		const { substrate } = world();
		await running(substrate);
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_tokens: 10_000, max_cost_usd: 100 });
		const reply = await substrate.loopBudgetReply(OMP, { graph_id: GRAPH });
		expect(reply.status).toBe(200);
		expect(reply.body).toMatchObject({ state: "ok", halt_at: null });
		const [budget] = reply.body["budgets"] as Array<{ scope: string; tokens: { spent: number; used: number; remaining: number }; cost_usd: { spent: number }; set_by: string }>;
		expect(budget).toMatchObject({ scope: "loop", set_by: "omp", tokens: { spent: 900, used: 0.09, remaining: 9100 }, cost_usd: { spent: 4 } });
	});

	test("80 % is warn; 100 % is exceeded with halt_at next-seam and the binding limit named", async () => {
		const { substrate } = world();
		await running(substrate);
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_tokens: 1100 });
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ state: "warn", halt_at: null });
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_tokens: 900 });
		const over = await substrate.loopBudgetReply(OMP, { graph_id: GRAPH });
		expect(over.body).toMatchObject({ state: "exceeded", halt_at: "next-seam" });
		expect((over.body["budgets"] as Array<{ binding: string }>)[0]?.binding).toBe("tokens");
	});

	test("a phase budget judges that phase's spend alone; replacing and clearing take effect; the latest setter is named", async () => {
		const { substrate } = world();
		await running(substrate);
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, node_id: "p1", max_tokens: 500 });
		await substrate.loopBudgetSetReply(MUSE, { graph_id: GRAPH, node_id: "p2", max_tokens: 500 });
		const reply = await substrate.loopBudgetReply(OMP, { graph_id: GRAPH });
		const byScope = Object.fromEntries((reply.body["budgets"] as Array<{ scope: string; state: string; set_by: string }>).map((b) => [b.scope, b]));
		expect(byScope["phase:p1"]).toMatchObject({ state: "exceeded", set_by: "omp" });
		expect(byScope["phase:p2"]).toMatchObject({ state: "ok", set_by: "muse" });
		expect(reply.body).toMatchObject({ state: "exceeded" });
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH, node_id: "p2" })).body).toMatchObject({ state: "ok" });
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, node_id: "p1", clear: true });
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ state: "ok" });
	});

	test("a phase budget on a node the loop has not run is reported unknown, never a made-up zero verdict", async () => {
		const { substrate } = world();
		await running(substrate);
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, node_id: "ghost", max_tokens: 5 });
		expect(((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body["budgets"] as Array<{ known: boolean }>)[0]).toMatchObject({ known: false });
	});

	test("advise writes one halt advice per loop, scope and limit and no second", async () => {
		const { substrate, ledger } = world();
		await running(substrate);
		await substrate.loopBudgetSetReply(OMP, { graph_id: GRAPH, max_cost_usd: 2 });
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).body).toMatchObject({ advice: [] });
		const first = await substrate.loopBudgetReply(OMP, { graph_id: GRAPH, advise: true });
		const second = await substrate.loopBudgetReply(OMP, { graph_id: GRAPH, advise: true });
		expect([first.body["advice"], second.body["advice"]]).toEqual([["recorded"], ["existing"]]);
		const [note] = ledger.byAction("loop.halt.advised");
		expect(note).toMatchObject({ surface: "substrate" });
		expect(note?.payload).toMatchObject({ convergence: "over-budget", scope: "loop", binding: "cost_usd", signature: `${GRAPH}|over-budget|loop|cost_usd` });
	});

	test("a ledger error is 503, never a healthy verdict", async () => {
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await substrate.loopBudgetReply(OMP, { graph_id: GRAPH })).status).toBe(503);
	});
});
