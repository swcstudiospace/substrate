import { describe, expect, test } from "bun:test";
import { BATCH6 } from "./batch6.ts";
import type { CrossRepoFacts, EmbeddingPlaneFacts, EventFacts } from "./sources.ts";
import { gone, node, ok, run } from "./testkit.ts";

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

const event = (over: Partial<EventFacts>): EventFacts => ({
	ts: "2026-03-01T10:00:00.000Z", surface: "omp", kind: "tool.call", session_id: "s1", graph_id: null, node_id: null, repo: "o/r", summary: "", action: null, outcome: null, tool: null, duration_ms: null, recall5: null, ...over,
});

const plane = (over: Partial<EmbeddingPlaneFacts>): EmbeddingPlaneFacts => ({ plane: "local", configured: true, state: "up", reason: null, model: "m", dim: 768, served: 9, failures: 1, latency_p95_ms: 40, ...over });

describe("batch 6 insights", () => {
	test("the eight ids", () => {
		expect(BATCH6.map((insight) => insight.id)).toEqual([
			"docs-golden-coverage-map",
			"tool-usage-vs-latency",
			"embedding-standby-parity",
			"cross-repo-compensation-outcomes",
			"steering-outcome-comparison",
			"project-health-card",
			"session-replay-risk-overlay",
			"loop-budget-vs-verdict-failures",
		]);
	});

	test("golden coverage counts questions per intent and plane and marks stale docs on the docs plane", async () => {
		const goldenSet = () => ok([{ query: "q1", intent: "doc", planes: ["lightrag", "anda"] }, { query: "q2", intent: null, planes: ["hindsight"] }]);
		const result = await answer("docs-golden-coverage-map", { goldenSet, docsFreshness: () => ok([{ dataset: "a", newest_ingested_at: "2026-02-01T00:00:00.000Z", age_s: 500, stale: true }]) }, { limit: 50 });
		expect(result.state).toBe("ok");
		expect(result.rows).toHaveLength(21);
		expect(result.rows).toContainEqual({ intent: "doc", plane: "lightrag", questions: 1, covered: true, datasets: 1, stale_datasets: 1, oldest_dataset_age_s: 500 });
		expect(result.rows).toContainEqual({ intent: "unlabelled", plane: "hindsight", questions: 1, covered: true, datasets: null, stale_datasets: null, oldest_dataset_age_s: null });
		expect(result.rows[0]?.["covered"]).toBe(false);
		const partial = await answer("docs-golden-coverage-map", { goldenSet, docsFreshness: () => gone("repo-not-granted") });
		expect(partial.state).toBe("partial");
		expect((await answer("docs-golden-coverage-map")).state).toBe("unavailable");
	});

	test("tool usage is grouped by tool with latency from the timed calls", async () => {
		const result = await answer("tool-usage-vs-latency", {
			events: () => ok([event({ tool: "bash", duration_ms: 10 }), event({ tool: "bash", duration_ms: 30, outcome: "error", surface: "cursor" }), event({ tool: "bash" }), event({ tool: "read" }), event({})]),
		});
		expect(result.rows).toEqual([
			{ tool: "bash", calls: 3, surfaces: "cursor, omp", failed: 1, timed_calls: 2, p50_ms: 10, p95_ms: 30, total_ms: 40 },
			{ tool: "read", calls: 1, surfaces: "omp", failed: 0, timed_calls: 0, p50_ms: null, p95_ms: null, total_ms: null },
		]);
		const cut = await answer("tool-usage-vs-latency", { events: () => Promise.resolve({ ok: true, data: [], partial: "window-full" }) });
		expect(cut.state).toBe("partial");
	});

	test("the standby is compared with the primary", async () => {
		const result = await answer("embedding-standby-parity", { embeddingPlanes: () => ok([plane({}), plane({ plane: "cloud", state: "down", reason: "timeout", dim: 1024, served: 0, failures: 0, latency_p95_ms: null })]) });
		expect(result.rows[1]).toEqual({ plane: "cloud", role: "standby", configured: true, state: "down", reason: "timeout", model: "m", dim: 1024, same_model: true, same_dim: false, served: 0, failures: 0, error_rate: null, latency_p95_ms: null });
		expect(result.rows[0]?.["error_rate"]).toBe(0.1);
		expect((await answer("embedding-standby-parity", { embeddingPlanes: () => gone("off") })).state).toBe("unavailable");
		const refused = await run("embedding-standby-parity", {}, {}, { caller: { surface: "omp", isOperator: false } });
		expect(refused.ok).toBe(false);
	});

	test("only operations that needed compensation are listed, stuck ones first", async () => {
		const operation = (key: string, status: string, states: string[]): CrossRepoFacts => ({
			key, status, created_at: "2026-03-01T10:00:00.000Z", updated_at: "2026-03-01T10:00:09.000Z",
			steps: states.map((state, index) => ({ repo: `o/r${index}`, state, detail: state === "parked" ? "ref-moved" : null })),
		});
		const result = await answer("cross-repo-compensation-outcomes", {
			crossRepoOperations: () => ok([operation("clean", "done", ["applied", "applied"]), operation("undone", "rolled-back", ["compensated", "failed"]), operation("stuck", "needs-attention", ["parked", "failed"])]),
		});
		expect(result.rows.map((row) => row["key"])).toEqual(["stuck", "undone"]);
		expect(result.rows[0]).toMatchObject({ parked: 1, failed: 1, details: "o/r0 ref-moved", duration_s: 9 });
		expect(result.summary).toBe("2 of 3 operations needed compensation: 1 rolled back, 1 need attention.");
		expect((await answer("cross-repo-compensation-outcomes", { crossRepoOperations: () => gone("index-not-configured") })).state).toBe("unavailable");
	});

	test("verdicts after a message are grouped by how the message ended", async () => {
		const sources = {
			steeringMessages: () => ok(["d1", "d2"]),
			steeringTrail: (id: string) => ok({ to_surface: "cursor", to_session: id, queued_at: "2026-03-01T10:00:00.000Z", receipts: id === "d1" ? [{ kind: "applied", at: "2026-03-01T10:01:00.000Z" }] : [] }),
			sessionNodeEvents: (session: string) => ok(session === "d1" ? [{ ts: "2026-03-01T10:02:00.000Z", node: "g1/a" }] : []),
		};
		const result = await answer("steering-outcome-comparison", {
			...sources,
			verdicts: () => ok([
				node({ node_kind: "rereview", ref: "r1", graph_id: "g1", outcome: "resolved", at: "2026-03-01T11:00:00.000Z" }),
				node({ node_kind: "rereview", ref: "r0", graph_id: "g1", outcome: "unresolved", at: "2026-03-01T09:00:00.000Z" }),
			]),
		});
		expect(result.rows).toEqual([
			{ outcome: "applied", messages: 1, with_history: 1, active_after: 1, node_events_after: 1, resolved: 1, unresolved: 0, dismissed: 0, resolved_rate: 1 },
			{ outcome: "queued", messages: 1, with_history: 1, active_after: 0, node_events_after: 0, resolved: 0, unresolved: 0, dismissed: 0, resolved_rate: null },
		]);
		const partial = await answer("steering-outcome-comparison", { ...sources, verdicts: () => gone("verdicts.disabled") });
		expect(partial.state).toBe("partial");
		expect(partial.rows[0]).toMatchObject({ resolved: null, resolved_rate: null });
	});

	test("the health card joins loops, drift, failures and the SLO for one repository", async () => {
		const sources = {
			observatory: () => ok({ loops: 2, by_convergence: { stalled: 1, converged: 1 }, convergence_rate: 0.5, gate_pass_rate: null, cost_usd: 3 }),
			drift: () => ok({ findings: [{ kind: "lease.expired", severity: "warn", detail: "lease on n1 lapsed", graph_id: null, node_id: null, surface: null, session_id: null }], surfaces: [] }),
		};
		const result = await answer("project-health-card", sources, { repo: "o/r" });
		expect(result.state).toBe("partial");
		expect(result.reason).toContain("slo-burn");
		expect(result.rows).toContainEqual({ area: "loops", metric: "loops", value: 2, detail: "stalled 1, converged 1" });
		expect(result.rows).toContainEqual({ area: "drift", metric: "warnings", value: 1, detail: "lease on n1 lapsed" });
		const unnamed = await answer("project-health-card", sources);
		expect(unnamed.state).toBe("unavailable");
		expect(unnamed.reason).toContain("repo-required");
	});

	test("a replay marks events that echo a failure or name a change that failed a gate", async () => {
		const sources = {
			events: () => ok([
				event({ ts: "2026-03-01T10:02:00.000Z", kind: "pr", summary: "opened o/r#7" }),
				event({ ts: "2026-03-01T10:01:00.000Z", tool: "bash", summary: "ran" }),
				event({ ts: "2026-03-01T10:00:00.000Z", summary: "start o/r#70" }),
			]),
			failures: () => ok([{ pattern: "p", cls: "infra" as const, normalised: "shell hangs", exemplar: "", count: 5, loops: 1, first_seen: "2026-01-01T00:00:00.000Z", last_seen: "2026-02-01T00:00:00.000Z", phases: {}, tools: { bash: 2 }, remedies: [] }]),
			diffRisk: () => ok([{ ref: "o/r#7", gate: "ci", repo: "o/r", outcome: "fail" as const, key: "k", coarse_key: "k", size: "s", at: "2026-02-01T00:00:00.000Z" }]),
		};
		const result = await answer("session-replay-risk-overlay", sources, { ref: "s1" });
		expect(result.rows.map((row) => [row["risk"], row["failure_count"], row["failed_gates"]])).toEqual([[false, null, ""], [true, 2, ""], [true, null, "ci o/r#7"]]);
		const cut = await answer("session-replay-risk-overlay", sources, { ref: "s1", limit: 2 });
		expect(cut.state).toBe("partial");
		expect(cut.rows.map((row) => row["risk"])).toEqual([true, true]);
		expect((await answer("session-replay-risk-overlay", sources)).state).toBe("unavailable");
	});

	test("loop budget state sits beside the loop's failed verdicts", async () => {
		const sources = {
			graphs: () => ok([{ graph_id: "g1", repo: "o/r" }, { graph_id: "g2", repo: "o/r" }]),
			verdicts: () => ok([
				node({ node_kind: "finding", ref: "f1", graph_id: "g2", status: "reopened" }),
				node({ node_kind: "rereview", ref: "r1", graph_id: "g2", outcome: "unresolved" }),
				node({ node_kind: "rereview", ref: "r2", graph_id: "g1", outcome: "resolved" }),
			]),
		};
		const result = await answer("loop-budget-vs-verdict-failures", { ...sources, loopBudget: (graphId) => ok(graphId === "g2" ? "exceeded" : "ok") });
		expect(result.rows).toEqual([
			{ graph_id: "g2", repo: "o/r", budget: "exceeded", findings: 1, unsettled: 1, reviews: 1, failed_reviews: 1, failed_rate: 1 },
			{ graph_id: "g1", repo: "o/r", budget: "ok", findings: 0, unsettled: 0, reviews: 1, failed_reviews: 0, failed_rate: 0 },
		]);
		expect(result.summary).toBe("1 of 2 loops are at warn or over budget, holding 1 of 1 failed verdicts.");
		expect((await answer("loop-budget-vs-verdict-failures", { ...sources, loopBudget: () => gone("loop-budget.disabled") })).state).toBe("unavailable");
	});
});
