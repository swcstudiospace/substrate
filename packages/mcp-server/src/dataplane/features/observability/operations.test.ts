import { describe, expect, test } from "bun:test";
import type { GraphView, NodeState } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { COST_MODULES, type CostData } from "./cost.ts";
import { OMP, OPERATOR, at, clock, event } from "./fixtures.testkit.ts";
import { STUCK_MODULES } from "./stuck.ts";

function graph(state: NodeState): GraphView {
	return {
		graph_id: "g1",
		notion_task_page: null,
		repo: null,
		branch: null,
		surface: "omp",
		status: null,
		pr_url: null,
		created: null,
		updated: null,
		nodes: [
			{
				graph_id: "g1",
				node_id: "n1",
				linear_issue_id: null,
				linear_identifier: null,
				notion_page: null,
				state,
				claimed_by: null,
				claimed_at: null,
				claim_session: null,
				lease_id: null,
				lease_expires_at: null,
				lease_heartbeat_at: null,
				lease_epoch: 0,
			},
		],
		steps: [],
		edges: [],
	};
}

describe("stuck actors", () => {
	const actor = { actorId: "g1/n1", machine: "node", state: "started_review", sinceAt: at(-10 * 86_400), graphId: "g1", nodeId: "n1" };
	const KEY = `g1/n1:${actor.sinceAt}`;

	async function alerted() {
		const node: { state: NodeState } = { state: "started_review" };
		const entered = event("entered", { ts: actor.sinceAt, graph_id: "g1", node_id: "n1", payload: { state: "started_review" } });
		const h = testHarness(STUCK_MODULES, { ledger: [entered], now: clock().now, substrate: { getGraph: async () => graph(node.state) } });
		expect((await h.create(OMP, "CF-OBSERVABILITY-09", actor)).ok).toBe(true);
		await h.sweep();
		await h.sweep();
		return { h, node, alerts: () => h.emitted.filter((entry) => JSON.stringify(entry).includes("alert.actor.stuck")) };
	}

	test("Given a node in review far past baseline with no progress, when checked, then one alert is raised.", async () => {
		const { h, alerts } = await alerted();
		expect((await h.features.get("CF-OBSERVABILITY-09", KEY))?.state).toBe("confirmed");
		expect(alerts()).toHaveLength(1);
	});

	test("an entry time the ledger does not show is counted from now, so a claimed one raises no alert", async () => {
		const h = testHarness(STUCK_MODULES, { now: clock().now, substrate: { getGraph: async () => graph("started_review") } });
		const made = await h.create<{ sinceAt: string }>(OMP, "CF-OBSERVABILITY-09", actor);
		expect(made.ok && made.record.data.sinceAt).toBe(at(0));
		await h.sweep();
		await h.sweep();
		expect((await h.features.get("CF-OBSERVABILITY-09", KEY))?.state).toBe("watching");
		expect((await h.create(OMP, "CF-OBSERVABILITY-09", { ...actor, sinceAt: at(-99) })).ok).toBe(false);
	});

	test("an actor outside a graph is watched only in the state the ledger reports for it", async () => {
		const ledger = [event("phase", { ts: at(-100), payload: { actor_id: "phase-1", state: "planning" } }), event("forged", { writer: null, ts: at(-50), payload: { actor_id: "phase-1", state: "review" } })];
		const h = testHarness(STUCK_MODULES, { ledger, now: clock().now });
		const claim = { actorId: "phase-1", machine: "phase", sinceAt: at(-90 * 86_400) };
		expect((await h.create(OMP, "CF-OBSERVABILITY-09", { ...claim, state: "review" })).ok).toBe(false);
		const made = await h.create<{ sinceAt: string }>(OMP, "CF-OBSERVABILITY-09", { ...claim, state: "planning" });
		expect(made.ok && made.record.data.sinceAt).toBe(at(-100));
		expect((await h.create(OMP, "CF-OBSERVABILITY-09", { ...claim, actorId: "nobody", state: "planning" })).ok).toBe(false);
	});

	test("Given it moves as the alert fires, when rechecked, then it is cleared.", async () => {
		const { h, node, alerts } = await alerted();
		node.state = "completed";
		await h.sweep();
		expect((await h.features.get("CF-OBSERVABILITY-09", KEY))?.state).toBe("cleared");
		expect(alerts()).toHaveLength(1);
	});
});

describe("cost per node", () => {
	const substrate = { getGraph: async () => graph("started"), scopedGraphRefusal: async () => null };

	test("Given a node retries three times, when costs are read, then each attempt is separate.", async () => {
		const h = testHarness(COST_MODULES, { now: clock().now, substrate });
		for (const attempt of [1, 2, 3]) {
			await h.observe(event(`u${attempt}`, { graph_id: "g1", node_id: "n1", payload: { attempt, usage: { input_tokens: 10, output_tokens: 5, cost_usd: attempt, model: "m" } } }));
		}
		const lines = await h.features.list<CostData>("CF-OBSERVABILITY-10");
		expect(lines.map((line) => [line.data.attempt, line.data.usd]).sort()).toEqual([[1, 1], [2, 2], [3, 3]]);
		expect(await h.query(OPERATOR, "CF-OBSERVABILITY-10", "costs", { graphId: "g1" })).toMatchObject({ ok: true, result: { totalUsd: 6, unknownLines: 0 } });
	});

	test("a graph's total holds however many lines other graphs have added since", async () => {
		const h = testHarness(COST_MODULES, { now: clock().now, substrate });
		await h.create(OMP, "CF-OBSERVABILITY-10", { reportId: "first", graphId: "g1", nodeId: "n1", model: "m", usd: 2 });
		for (let i = 0; i < 501; i++) await h.create(OMP, "CF-OBSERVABILITY-10", { reportId: `other-${i}`, graphId: "g2", nodeId: "n1", model: "m", usd: 1 });
		expect(await h.query(OPERATOR, "CF-OBSERVABILITY-10", "costs", { graphId: "g1" })).toMatchObject({ ok: true, result: { totalUsd: 2 } });
	});

	test("the surface that reported an observed usage line may read it, another may not", async () => {
		const h = testHarness(COST_MODULES, { now: clock().now, substrate });
		await h.observe(event("u1", { graph_id: "g1", node_id: "n1", payload: { usage: { input_tokens: 10, output_tokens: 5, cost_usd: 1, model: "m" } } }));
		const [line] = await h.features.list<CostData>("CF-OBSERVABILITY-10");
		const replay = { reportId: "u1", graphId: "g1", nodeId: "n1", model: "m", usd: 1 };
		expect(line?.data.reportedBy).toBe("omp");
		expect((await h.create(OMP, "CF-OBSERVABILITY-10", replay)).ok).toBe(true);
		expect((await h.create({ ...OMP, surface: "codex" }, "CF-OBSERVABILITY-10", replay)).ok).toBe(false);
	});

	test("Given a duplicate usage report, when ingested, then it is counted once.", async () => {
		const h = testHarness(COST_MODULES, { now: clock().now, substrate });
		const report = { reportId: "rep-1", graphId: "g1", nodeId: "n1", model: "m", usd: 2 };
		await h.create(OMP, "CF-OBSERVABILITY-10", report);
		expect(await h.create(OMP, "CF-OBSERVABILITY-10", report)).toMatchObject({ ok: true, replayed: true });
		expect(await h.query(OPERATOR, "CF-OBSERVABILITY-10", "costs", { graphId: "g1" })).toMatchObject({ ok: true, result: { totalUsd: 2 } });
	});
});
