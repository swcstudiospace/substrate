/**
 * Memory-conditioned phase entry (J8: F31) at the service seam, over a fake ledger and a stub index: similar phases
 * recalled by node id and by step name, worked and failed split, median node spend, the failure pre-flight section,
 * repository scope, and the typed refusals.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { PHASE_ENTRY_SCAN, PHASE_ENTRY_WINDOW_MS } from "./phase-entry.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
type Nodes = Record<string, string | null>;
/** `candidateRepo` is what recentGraphs reports; `repo` is what getGraph reports (they may disagree, F-1). `updatedMs` defaults to insertion order, newest first. */
type Loops = Record<string, { repo?: string; candidateRepo?: string; updatedMs?: number; nodes: Nodes }>;

function world(loops: Loops, env: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const base = Date.now();
	const updated = (id: string, idx: number) => loops[id]?.updatedMs ?? base - idx * 1000;
	const recentCalls: Array<{ sinceMs: number; limit: number }> = [];
	const index = {
		getGraph: async (id: string) => (loops[id] === undefined ? null : { graph_id: id, repo: loops[id]?.repo ?? null, nodes: Object.entries(loops[id]?.nodes ?? {}).map(([node_id, state]) => ({ graph_id: id, node_id, state })), edges: [], steps: [] }),
		recentGraphs: async (sinceMs: number, limit: number) => {
			recentCalls.push({ sinceMs, limit });
			return Object.keys(loops)
				.map((id, idx) => ({ id, idx, at: updated(id, idx) }))
				.filter((row) => row.at >= sinceMs)
				.sort((a, b) => b.at - a.at || a.idx - b.idx)
				.slice(0, limit)
				.map((row) => ({ graph_id: row.id, repo: loops[row.id]?.candidateRepo ?? loops[row.id]?.repo ?? null }));
		},
		close: async () => {},
	};
	const substrate = new Substrate(loadConfig({ SUBSTRATE_PHASE_ENTRY: "on", SUBSTRATE_FAILURE_MODES: "on", ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger, recentCalls };
}

let seedSeq = 0;

/** One transition onto the node plus one usage note, so the loop-health fold attributes spend to it. */
async function seedSpend(substrate: Substrate, graph: string, node: string, cost_usd: number, tokens: number) {
	const t = Date.now() - 60_000;
	await substrate.emit({ surface: "omp", kind: "note", summary: `${node} executing`, session_id: `s-${graph}`, ts: new Date(t).toISOString(), graph_id: graph, payload: { action: "loop.transition", graph_id: graph, node_id: node, phase: "execute", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `phase-entry-key-${++seedSeq}`, wall_ts: new Date(t).toISOString(), seq: 1, schema_version: "1" } });
	await substrate.emit({ surface: "omp", kind: "note", summary: "model call", session_id: `s-${graph}`, ts: new Date(t + 1000).toISOString(), graph_id: graph, payload: { usage: { input_tokens: tokens, output_tokens: 0, cost_usd }, node_id: node } });
}

const LOOPS: Loops = {
	t1: { repo: "owner/a", nodes: { "t1/plan": "completed", "t1/execute": null } },
	b1: { repo: "owner/a", nodes: { "b1/execute": "completed" } },
	b2: { repo: "owner/a", nodes: { "x/execute": "canceled" } },
	b3: { repo: "owner/b", nodes: { "b3/execute": "completed" } },
	b4: { repo: "owner/a", nodes: { "b4/plan": "completed" } },
};

describe("phase_entry refusals", () => {
	test("off, unauthenticated, malformed, unknown graph and unknown node are refused typed", async () => {
		expect((await world(LOOPS, { SUBSTRATE_PHASE_ENTRY: "off" }).substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).body).toMatchObject({ error: "phase-entry.disabled" });
		const { substrate } = world(LOOPS);
		expect((await substrate.phaseEntryReply({ surface: null }, { graph_id: "t1", node_id: "t1/execute" })).status).toBe(401);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1" })).status).toBe(400);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "has space" })).status).toBe(400);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "nope", node_id: "nope/execute" })).status).toBe(404);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/missing" })).status).toBe(404);
	});
});

describe("phase_entry", () => {
	test("the brief recalls the same node and the same step name in earlier loops of the same repository: worked, failed and median cost", async () => {
		const { substrate } = world(LOOPS);
		await seedSpend(substrate, "b1", "b1/execute", 0.3, 300);
		await seedSpend(substrate, "b2", "x/execute", 0.1, 100);
		const reply = await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		expect(reply.status).toBe(200);
		const body = reply.body;
		expect(body).toMatchObject({ graph_id: "t1", node_id: "t1/execute", node_state: null, scanned: 3 });
		const similar = body["similar"] as Array<{ graph_id: string; via: string; state: string | null; cost_usd: number | null }>;
		expect(similar.map((row) => [row.graph_id, row.via, row.state, row.cost_usd])).toEqual([
			["b1", "same-step", "completed", 0.3],
			["b2", "same-step", "canceled", 0.1],
		]);
		expect((body["worked"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["b1"]);
		expect((body["failed"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["b2"]);
		expect(body["cost"]).toMatchObject({ samples: 2, median_usd: 0.2, mean_usd: 0.2, tokens_median: 200 });
	});

	test("a target with no repository and scoping off recalls candidates of any repository, and a known-repo target recalls a no-repository candidate", async () => {
		const loops: Loops = { t1: { nodes: { "t1/execute": null } }, c1: { nodes: { "c1/execute": "completed" } }, c2: { repo: "owner/a", nodes: { "c2/execute": "completed" } } };
		const { substrate } = world(loops);
		const reply = await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		expect(reply.status).toBe(200);
		expect((reply.body["similar"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["c1", "c2"]);
		const known = world({ t1: { repo: "owner/a", nodes: { "t1/execute": null } }, c1: { nodes: { "c1/execute": "completed" } } });
		expect(((await known.substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).body["similar"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["c1"]);
	});

	test("under scope a target with no resolvable repository is refused, and unresolved candidates are counted, not silently zero", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world({ t1: { nodes: { "t1/execute": null } } }, scope);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).status).toBe(403);
		const granted = world({ t1: { repo: "owner/a", nodes: { "t1/execute": null } }, c1: { nodes: { "c1/execute": "completed" } }, c2: { repo: "owner/a", nodes: { "c2/execute": "completed" } } }, scope);
		const reply = await granted.substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		expect(reply.status).toBe(200);
		expect(reply.body["unresolved_repo_skipped"]).toBe(1);
		expect((reply.body["similar"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["c2"]);
	});

	test("limit bounds the recall; a loop of another repository is not recalled", async () => {
		const { substrate } = world(LOOPS);
		const one = await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute", limit: 1 });
		expect(one.body["similar"]).toHaveLength(1);
		expect(JSON.stringify(one.body)).not.toContain("b3");
	});

	test("the failure section is the pre-flight for the step name, and absent when the library is off", async () => {
		const { substrate } = world(LOOPS);
		for (const [graph, node] of [["b1", "b1/execute"], ["b2", "x/execute"], ["b4", "b4/plan"]] as const) {
			const recorded = await substrate.failureRecordReply(OMP, { class: "stall", message: "the runner stopped answering pings", phase: "execute", graph_id: graph, node_id: node, remedy: "raise the heartbeat" });
			expect(recorded.status).toBe(200);
		}
		const reply = await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		const failures = reply.body["failures"] as { hits: Array<{ count: number; remedies: string[] }> } | null;
		expect(failures?.hits[0]?.count).toBe(3);
		expect(failures?.hits[0]?.remedies).toContain("raise the heartbeat");
		const off = world(LOOPS, { SUBSTRATE_FAILURE_MODES: "off" });
		expect((await off.substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).body["failures"]).toBeNull();
	});

	test("under repository scope a target outside the grant is refused; a granted caller recalls only its own repository", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const loops: Loops = { t1: { repo: "owner/b", nodes: { "t1/execute": null } }, b1: { repo: "owner/b", nodes: { "b1/execute": "completed" } }, b3: { repo: "owner/a", nodes: { "b3/execute": "completed" } } };
		const { substrate } = world(loops, scope);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).status).toBe(403);
		const muse = await substrate.phaseEntryReply({ surface: "muse" }, { graph_id: "t1", node_id: "t1/execute" });
		expect((muse.body["similar"] as Array<{ graph_id: string }>).map((row) => row.graph_id)).toEqual(["b1"]);
	});

	test("same-repository and reported repo use view.repo, not candidate.repo; scanned excludes other/ungranted repos", async () => {
		const loops: Loops = {
			t1: { repo: "owner/a", nodes: { "t1/execute": null } },
			keep: { repo: "owner/a", candidateRepo: "owner/b", nodes: { "keep/execute": "completed" } },
			drop: { repo: "owner/b", candidateRepo: "owner/a", nodes: { "drop/execute": "completed" } },
			other: { repo: "owner/b", nodes: { "other/execute": "completed" } },
		};
		const reply = await world(loops).substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		const similar = reply.body["similar"] as Array<{ graph_id: string; repo: string | null }>;
		expect(similar.map((r) => [r.graph_id, r.repo])).toEqual([["keep", "owner/a"]]);
		expect(reply.body["scanned"]).toBe(1);
	});

	test("recentGraphs is called with the 180-day window and scan cap; ordering is newest-first and old graphs are excluded", async () => {
		const now = Date.now();
		const loops: Loops = {
			t1: { repo: "owner/a", updatedMs: now, nodes: { "t1/execute": null } },
			oldest: { repo: "owner/a", updatedMs: now - 1000, nodes: { "oldest/execute": "completed" } },
			newest: { repo: "owner/a", updatedMs: now - 10, nodes: { "newest/execute": "completed" } },
			stale: { repo: "owner/a", updatedMs: now - PHASE_ENTRY_WINDOW_MS - 1000, nodes: { "stale/execute": "completed" } },
		};
		const { substrate, recentCalls } = world(loops);
		const before = Date.now();
		const reply = await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" });
		expect((reply.body["similar"] as Array<{ graph_id: string }>).map((r) => r.graph_id)).toEqual(["newest", "oldest"]);
		expect(recentCalls).toHaveLength(1);
		expect(recentCalls[0]?.limit).toBe(PHASE_ENTRY_SCAN);
		expect(recentCalls[0]?.sinceMs).toBeGreaterThanOrEqual(before - PHASE_ENTRY_WINDOW_MS);
		expect(recentCalls[0]?.sinceMs).toBeLessThanOrEqual(Date.now() - PHASE_ENTRY_WINDOW_MS);
	});

	test("a target graph outside the caller's grant is refused", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world({ t1: { repo: "owner/b", nodes: { "t1/execute": null } } }, scope);
		expect((await substrate.phaseEntryReply(OMP, { graph_id: "t1", node_id: "t1/execute" })).status).toBe(403);
	});
});
