import { describe, expect, test } from "bun:test";
import type { CrewPhaseFacts, EventFacts, LiveSessions, NodeFacts } from "./sources.ts";
import { gone, ok, run } from "./testkit.ts";

const graphs = () => ok([{ graph_id: "g1", repo: "o/r" }]);
const health = (cost_usd: number) => () => ok({ convergence: "progressing", cost_usd, tokens: 100, idle_ms: 5_000 });

const phase = (node_id: string, over: Partial<CrewPhaseFacts> = {}): CrewPhaseFacts => ({
	node_id, loop: "l1", phase: node_id.slice(node_id.indexOf("/") + 1), state: "unstarted", holder: null, requires: [], eligible: null, seams: [], ...over,
});

const session = (session_id: string, over: Partial<LiveSessions["entries"][number]> = {}): LiveSessions["entries"][number] => ({
	session_id, surface: "omp", repo: "o/r", worktree_path: `/w/${session_id}`, graph_id: null, node_id: null, held: false, files: ["a.ts"], ...over,
});

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

describe("batch 2 insights", () => {
	test("the heatmap folds handoffs and acknowledgements per surface pair", async () => {
		const packet = (handoff_id: string, ts: string) => ({ handoff_id, from: "omp", to: "codex", ts });
		const sources = {
			graphs,
			handoffs: () => ok([packet("h1", "2026-03-01T11:00:00.000Z"), packet("h2", "2026-03-01T11:00:00.000Z"), packet("h3", "2026-03-01T11:59:00.000Z")]),
			handoffAcks: () => ok([{ handoff_id: "h1", ts: "2026-03-01T11:00:10.000Z" }, { handoff_id: "h2", ts: "2026-03-01T11:00:30.000Z" }]),
		};
		const result = await answer("handoff-latency-heatmap", sources);
		expect(result.rows).toEqual([{ from: "omp", to: "codex", handoffs: 3, acked: 2, unacked: 1, unknown: 0, median_latency_s: 20, max_latency_s: 30, oldest_waiting_s: 60 }]);
		const blind = await answer("handoff-latency-heatmap", { ...sources, handoffAcks: () => gone("ledger-unavailable") });
		expect(blind.state).toBe("partial");
		expect(blind.rows[0]).toMatchObject({ unacked: 0, unknown: 3 });
	});

	test("lapsed and silent leases carry their loop's spend; live ones are left out", async () => {
		const held = (node_id: string, lease_expires_at: string, lease_heartbeat_at: string): NodeFacts => ({ node_id, state: "started", claimed_by: "omp", claim_session: "s1", claimed_at: "2026-03-01T10:00:00.000Z", lease_expires_at, lease_heartbeat_at });
		const nodes = () =>
			ok({
				nodes: [
					held("lapsed", "2026-03-01T11:59:00.000Z", "2026-03-01T11:58:00.000Z"),
					held("silent", "2026-03-01T13:00:00.000Z", "2026-03-01T11:00:00.000Z"),
					held("live", "2026-03-01T13:00:00.000Z", "2026-03-01T11:59:00.000Z"),
				],
				edges: [],
			});
		const result = await answer("stale-lease-cost", { graphs, graphNodes: nodes, loopHealth: health(7) });
		expect(result.rows.map((row) => [row["node_id"], row["lapsed_s"], row["heartbeat_age_s"], row["loop_cost_usd"]])).toEqual([["silent", null, 3600, 7], ["lapsed", 60, 120, 7]]);
		const uncosted = await answer("stale-lease-cost", { graphs, graphNodes: nodes });
		expect(uncosted.state).toBe("partial");
		expect(uncosted.rows[0]?.["loop_cost_usd"]).toBeNull();
	});

	test("drift and dead letters join on the session", async () => {
		const finding = (session_id: string) => ({ kind: "lease.expired", severity: "warn", detail: "", graph_id: null, node_id: null, surface: "omp", session_id });
		const letter = (session_id: string, dead_at: string, last_reason: string) => ({ cause: "rejected", attempts: 3, last_reason, dead_at, session_id });
		const sources = {
			drift: () => ok({ findings: [finding("s1"), finding("s2")], surfaces: [] }),
			deadLetters: () => ok([letter("s1", "2026-03-01T01:00:00.000Z", "old"), letter("s1", "2026-03-01T02:00:00.000Z", "new"), letter("s9", "2026-03-01T02:00:00.000Z", "x")]),
		};
		const result = await answer("drift-dead-letter-link", sources, { repo: "o/r" });
		expect(result.rows).toEqual([{ session_id: "s1", surface: "omp", findings: 1, drift_kinds: "lease.expired", severity: "warn", dead_letters: 2, causes: "rejected", max_attempts: 3, last_reason: "new", last_dead_at: "2026-03-01T02:00:00.000Z" }]);
		const unnamed = await answer("drift-dead-letter-link", sources);
		expect([unnamed.state, unnamed.reason]).toEqual(["unavailable", "args: repo-required"]);
	});

	test("a phase is a routing gap only when every eligible surface is absent", async () => {
		const sources = {
			graphs,
			crew: () => ok([phase("l1/plan", { requires: ["browser"], eligible: ["cursor"] }), phase("l1/execute", { requires: ["shell"], eligible: ["cursor", "omp"] }), phase("l1/verify")]),
			presence: () => ok([{ surface: "omp" }]),
		};
		const result = await answer("presence-routing-gaps", sources);
		expect(result.rows.map((row) => [row["node_id"], row["eligible"]])).toEqual([["l1/plan", "cursor"]]);
		const blind = await answer("presence-routing-gaps", { ...sources, presence: () => gone("presence.disabled") });
		expect([blind.state, blind.rows]).toEqual(["unavailable", []]);
	});

	test("the bottleneck is the unfinished phase others are seamed behind", async () => {
		const behind = [{ from_node: "l1/plan", upstream_state: "started", status: "no-packet" }];
		const result = await answer("crew-bottleneck", {
			graphs,
			crew: () => ok([phase("l1/plan", { state: "started", holder: "muse" }), phase("l1/execute", { seams: behind }), phase("l1/docs", { seams: behind })]),
		});
		expect(result.rows).toEqual([{ graph_id: "g1", node_id: "l1/plan", loop: "l1", phase: "plan", state: "started", holder: "muse", waiting: 2, waiting_nodes: "l1/execute, l1/docs", requires: "", eligible: null }]);
		const off = await answer("crew-bottleneck", { graphs, crew: () => gone("crew-loops-disabled") });
		expect([off.state, off.reason]).toEqual(["unavailable", "crew: crew-loops-disabled"]);
	});

	test("the critical path is the longest chain of unlanded members", async () => {
		const member = (graph_id: string, waiting_on: string[], landed = false) => ({ graph_id, landed, ready: [], blocked: [], waiting_on });
		const sources = {
			programme: () => ok({ members: [member("side", []), member("c", ["b"]), member("b", ["a"]), member("a", ["done"]), member("done", [], true)], hidden: 0 }),
			loopHealth: health(2),
		};
		const result = await answer("programme-critical-path", sources, { graph_id: "p1" });
		expect(result.rows.map((row) => [row["graph_id"], row["path_step"], row["chain_length"], row["cost_usd"]])).toEqual([["a", 1, 1, 2], ["b", 2, 2, 2], ["c", 3, 3, 2], ["side", null, 1, 2]]);
		const hidden = await answer("programme-critical-path", { ...sources, programme: () => ok({ members: [], hidden: 2 }) }, { graph_id: "p1" });
		expect([hidden.state, hidden.reason]).toEqual(["partial", "programme: 2-members-hidden"]);
		const unnamed = await answer("programme-critical-path", sources);
		expect(unnamed.reason).toBe("args: graph_id-required");
	});

	test("a cross-repo operation names the repository it is stuck in", async () => {
		const result = await answer("cross-repo-fanout-ledger", {
			crossRepoOperations: () => ok([{ key: "k1", status: "open", created_at: "2026-03-01T11:00:00.000Z", updated_at: "2026-03-01T11:30:00.000Z", steps: [{ repo: "o/a", state: "applied", detail: null }, { repo: "o/b", state: "failed", detail: "conflict" }] }]),
		});
		expect(result.rows).toEqual([{ key: "k1", status: "open", repos: 2, applied: 1, pending: 0, failed: 1, compensated: 0, stuck_repo: "o/b", stuck_detail: "conflict", created_at: "2026-03-01T11:00:00.000Z", age_s: 3600, duration_s: null }]);
		const off = await answer("cross-repo-fanout-ledger", { crossRepoOperations: () => gone("index-not-configured") });
		expect(off.state).toBe("unavailable");
	});

	test("two sessions on one file forecast a conflict, with their worktrees' state", async () => {
		const tree = (path: string, branch: string, behind: number) => ({ path, repo: "o/r", host: "h", branch, dirty: true, ahead: 0, behind, last_commit_at: null });
		const sources = {
			liveSessions: () => ok({ entries: [session("s1"), session("s2", { repo: null, surface: "codex" }), session("s3", { files: ["b.ts"] })], conflicts: [] }),
			worktrees: () => ok([tree("/w/s1", "one", 1), tree("/w/s2", "two", 4)]),
		};
		const result = await answer("worktree-conflict-forecast", sources);
		expect(result.rows).toEqual([{ repo: "o/r", file: "a.ts", overlap: "cross-worktree", sessions: "s1, s2", surfaces: "codex, omp", worktrees: "/w/s1, /w/s2", branches: "one, two", dirty_worktrees: 2, max_behind: 4 }]);
		const blind = await answer("worktree-conflict-forecast", { liveSessions: () => ok({ entries: [session("s1", { worktree_path: "/w/x" }), session("s2", { worktree_path: "/w/x" })], conflicts: [] }), worktrees: () => gone("registry-off") });
		expect(blind.state).toBe("partial");
		expect(blind.rows[0]).toMatchObject({ overlap: "same-worktree", branches: null, dirty_worktrees: null });
		const half = await answer("worktree-conflict-forecast", { liveSessions: () => ok({ entries: [session("s1", { worktree_path: "/w/x" }), session("s2", { repo: null, worktree_path: "/w/x" })], conflicts: [] }), worktrees: () => gone("registry-off") });
		expect(half.rows[0]).toMatchObject({ repo: "o/r", overlap: "same-worktree", sessions: "s1, s2" });
	});

	test("fleet utilisation joins sessions, presence and events per surface", async () => {
		const event: EventFacts = { ts: "2026-03-01T11:00:00.000Z", surface: "omp", kind: "note", session_id: "s1", graph_id: null, node_id: null, repo: "o/r", summary: "", action: null, outcome: null, tool: null, duration_ms: null, recall5: null };
		const sources = {
			liveSessions: () => ok({ entries: [session("s1", { held: true })], conflicts: [] }),
			presence: () => ok([{ surface: "codex" }]),
			events: () => ok([event]),
		};
		const result = await answer("fleet-utilisation", sources);
		expect(result.rows).toEqual([
			{ surface: "omp", live_sessions: 1, holding_lease: 1, present: false, events_24h: 1, active_sessions_24h: 1, last_event_at: "2026-03-01T11:00:00.000Z" },
			{ surface: "codex", live_sessions: 0, holding_lease: 0, present: true, events_24h: 0, active_sessions_24h: 0, last_event_at: null },
		]);
		const scoped = await answer("fleet-utilisation", { ...sources, events: () => gone("all-repos-not-granted") });
		expect([scoped.state, scoped.reason]).toEqual(["partial", "events: all-repos-not-granted"]);
		expect(scoped.rows[0]?.["events_24h"]).toBeNull();
	});
});
