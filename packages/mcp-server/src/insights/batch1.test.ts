import { describe, expect, test } from "bun:test";
import { INSIGHTS } from "./registry.ts";
import { node, ok, run } from "./testkit.ts";
import type { Pattern } from "../failure-modes.ts";
import type { Observation } from "../diff-risk.ts";
import type { PrecedentRow } from "../gate-precedent.ts";

const graphs = () => ok([{ graph_id: "g1", repo: "o/r" }]);
const health = (convergence: string, cost_usd: number, idle_ms: number | null = 0) => () => ok({ convergence, cost_usd, tokens: 100, idle_ms });

const pattern = (over: Partial<Pattern>): Pattern => ({
	pattern: "p1", cls: "gate-fail", normalised: "migration lock timeout on <path>", exemplar: "", count: 4, loops: 2,
	first_seen: "2026-01-01T00:00:00.000Z", last_seen: "2026-02-01T00:00:00.000Z", phases: {}, tools: {}, remedies: [], ...over,
});

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

describe("batch 1 insights", () => {
	test("the ten ids are registered once each", () => {
		expect(new Set(INSIGHTS.map((insight) => insight.id)).size).toBe(INSIGHTS.length);
		expect(INSIGHTS.length).toBeGreaterThanOrEqual(10);
	});

	test("loop cost per verdict divides spend by the loop's re-reviews", async () => {
		const result = await answer("loop-cost-per-verdict", {
			graphs,
			loopHealth: health("converged", 6),
			loopBudget: () => ok("warn"),
			verdicts: () => ok([node({ node_kind: "finding", ref: "f1", graph_id: "g1" }), node({ node_kind: "rereview", ref: "r1", graph_id: "g1" }), node({ node_kind: "rereview", ref: "r2", graph_id: "g1" })]),
		});
		expect(result.state).toBe("ok");
		expect(result.rows).toEqual([{ graph_id: "g1", convergence: "converged", cost_usd: 6, tokens: 100, findings: 1, verdicts: 2, cost_per_verdict: 3, budget: "warn" }]);
	});

	test("a risky shape echoes the failure recorded at the same gate", async () => {
		const seen = (ref: string, outcome: "pass" | "fail"): Observation => ({ ref, gate: "ci", repo: "o/r", outcome, key: "s|1|migration", coarse_key: "s|migration", size: "s", at: "2026-02-01T00:00:00.000Z" });
		const result = await answer("risky-diff-failure-echo", {
			diffRisk: () => ok([seen("a", "fail"), seen("b", "pass")]),
			failures: () => ok([pattern({ tools: { ci: 3 }, remedies: ["split the migration"] })]),
		});
		expect(result.rows).toEqual([{ shape: "s|1|migration", gate: "ci", runs: 2, failures: 1, fail_rate: 0.5, echo_class: "gate-fail", echo_pattern: "migration lock timeout on <path>", echo_count: 3, remedy: "split the migration" }]);
	});

	test("a twice unanimous ruling is settled and carries the SLO verdict", async () => {
		const ruled = (question_id: string): PrecedentRow => ({ question_id, fingerprint: "fp", header: "Merge", question: "Squash?", options: [], answer: "squash", answered_by: "op", answered_at: `2026-02-0${question_id}T00:00:00.000Z`, project: "p", graph_id: "g1", severity: "normal" });
		const result = await answer("gate-precedent-slo-burn", {
			precedents: () => ok([ruled("1"), ruled("2")]),
			sloBurn: () => ok({ state: "derived", spent: 0.5, ratePerHour: 0, currentRate: 0.02, hoursToExhaustion: 12, verdict: "burning" }),
		});
		expect(result.rows).toEqual([{ header: "Merge", question: "Squash?", rulings: 2, agreement: 1, top_answer: "squash", latest_at: "2026-02-02T00:00:00.000Z", settled: true, slo: "burning", hours_to_exhaustion: 12 }]);
	});

	test("handoff latency separates acknowledged packets from waiting ones", async () => {
		const result = await answer("handoff-latency", {
			graphs,
			handoffs: () => ok([
				{ handoff_id: "h1", from: "omp", to: "cursor", ts: "2026-03-01T11:00:00.000Z" },
				{ handoff_id: "h2", from: "omp", to: "codex", ts: "2026-03-01T11:59:00.000Z" },
			]),
			handoffAcks: () => ok([{ handoff_id: "h1", ts: "2026-03-01T11:00:30.000Z" }]),
			presence: () => ok([{ surface: "codex" }]),
		});
		expect(result.rows).toEqual([
			{ graph_id: "g1", handoff_id: "h2", from: "omp", to: "codex", sent_at: "2026-03-01T11:59:00.000Z", latency_s: null, waiting_s: 60, receiver_present: true },
			{ graph_id: "g1", handoff_id: "h1", from: "omp", to: "cursor", sent_at: "2026-03-01T11:00:00.000Z", latency_s: 30, waiting_s: null, receiver_present: false },
		]);
	});

	test("steering effectiveness counts the node events after a message", async () => {
		const result = await answer("steering-effectiveness", {
			steeringMessages: () => ok(["d1"]),
			steeringTrail: () => ok({ to_surface: "cursor", to_session: "s2", queued_at: "2026-03-01T10:00:00.000Z", receipts: [{ kind: "delivered", at: "2026-03-01T10:00:05.000Z" }, { kind: "applied", at: "2026-03-01T10:01:00.000Z" }] }),
			sessionNodeEvents: () => ok([{ ts: "2026-03-01T10:00:20.000Z", node: "g1/a" }, { ts: "2026-03-01T10:02:00.000Z", node: "g1/a" }]),
		});
		expect(result.rows).toEqual([{ directive_id: "d1", to_surface: "cursor", to_session: "s2", queued_at: "2026-03-01T10:00:00.000Z", outcome: "applied", delivery_s: 5, node_events_after: 2, nodes_after: 1, first_event_after_s: 20 }]);
	});

	test("similar court cases recur and match a known failure", async () => {
		const found = (case_id: string, question: string) => ({ case_id, status: "open", question, ruling: null });
		const result = await answer("court-case-recurrence", {
			courtCases: () => ok([found("c1", "migration lock timeout duration"), found("c2", "what is the migration lock timeout"), found("c3", "which colour is the button")]),
			failures: () => ok([pattern({})]),
		});
		expect(result.rows.map((row) => [row["case_id"], row["similar_cases"], row["failure_count"]])).toEqual([["c1", 1, 4], ["c2", 1, 4], ["c3", 0, null]]);
	});

	test("a stalled loop with a blocking question is named", async () => {
		const result = await answer("htil-backlog-stall", {
			openQuestions: () => ok([
				{ graph_id: "g1", severity: "normal", blocking: true, asked_at: "2026-03-01T11:00:00.000Z" },
				{ graph_id: "g1", severity: "critical", blocking: false, asked_at: "2026-03-01T11:30:00.000Z" },
			]),
			loopHealth: health("stalled", 1, 90_000),
		});
		expect(result.rows).toEqual([{ graph_id: "g1", open_questions: 2, blocking: 1, oldest_age_s: 3600, severity: "critical", convergence: "stalled", idle_s: 90, stalled_on_question: true }]);
	});

	test("the verdict trail joins a finding to its fix, review and memory chain", async () => {
		const result = await answer("verdict-explain-trail", {
			verdicts: () => ok([
				node({ node_kind: "finding", ref: "f1", severity: "high", status: "reopened", summary: "race" }),
				node({ node_kind: "fix", ref: "x1", targets: ["f1"] }),
				node({ node_kind: "rereview", ref: "r1", targets: ["f1"], outcome: "unresolved" }),
				node({ node_kind: "finding", ref: "f2", status: "verified" }),
			]),
			memoryTrail: () => ok({ id: "m1", hops: 3, dangling: 0 }),
		});
		expect(result.rows).toEqual([{ finding: "f1", severity: "high", status: "reopened", graph_id: null, pr_url: null, summary: "race", fixes: "x1", reviews: "r1 unresolved", memory_id: "m1", memory_hops: 3, memory_gaps: 0 }]);
	});

	test("a lesson no skill covers is a candidate", async () => {
		const result = await answer("lesson-skill-candidates", {
			lessons: () => ok([
				{ subject: "teachable:retry-budget", text: "bound the retries", scope: "global" },
				{ subject: "teachable:lease-fencing", text: "fence before writing", scope: "global" },
			]),
			skills: () => ok([{ name: "lease-fencing", proposed_by: "omp" }]),
		});
		expect(result.rows.map((row) => [row["subject"], row["candidate"], row["covered_by"]])).toEqual([["teachable:retry-budget", true, null], ["teachable:lease-fencing", false, "lease-fencing"]]);
	});

	test("skill ROI counts only fixes a borrower made after the grant", async () => {
		const result = await answer("skill-roi", {
			skills: () => ok([{ name: "lease-fencing", proposed_by: "omp" }]),
			skillLends: () => ok([{ owner: "omp", skill: "lease-fencing", borrower: "cursor", granted_at: "2026-02-01T00:00:00.000Z" }]),
			verdicts: () => ok([
				node({ node_kind: "fix", ref: "old", by: "cursor", targets: ["f0"], at: "2026-01-01T00:00:00.000Z" }),
				node({ node_kind: "fix", ref: "x1", by: "cursor", targets: ["f1"] }),
				node({ node_kind: "rereview", ref: "r1", targets: ["f1"], outcome: "resolved" }),
			]),
		});
		expect(result.rows).toEqual([{ skill: "lease-fencing", owner: "omp", borrowers: "cursor", fixes: 1, verified: 1, reopened: 0, verified_rate: 1 }]);
	});
});
