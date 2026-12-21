/**
 * Loop health (J1: F10, F25, F40) at the service seam, over a fake ledger and a fake index: a loop's verdict from its transitions and spend, the halt advice written once, a graph too large
 * for one read refused, and the estate rollup honouring repository scope.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { EventQuery, GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

/** FakeLedger plus the keyset `after` read. */
class PagedLedger extends FakeLedger {
	override async queryEvents(query: EventQuery): Promise<Array<Record<string, unknown>>> {
		const { after, ...rest } = query;
		const rows = await super.queryEvents({ ...rest, limit: after === undefined ? query.limit ?? 50 : 100_000 });
		if (after === undefined) return rows;
		const tail = rows.filter((row) => {
			const ts = new Date(Number(row.ts)).toISOString();
			return query.order === "asc" ? ts > after.ts || (ts === after.ts && String(row.id) > after.id) : ts < after.ts || (ts === after.ts && String(row.id) < after.id);
		});
		return tail.slice(0, query.limit ?? 50);
	}
}

const OMP = { surface: "omp" } as const;
let key = 0;
const T0 = Math.floor((Date.now() - 600_000) / 1000) * 1000;
const transition = (graph: string, node: string, seq: number, from: string, to: string, extra: Record<string, unknown> = {}) => {
	key += 1;
	return { surface: "omp" as const, kind: "note" as const, summary: `${node} ${from} -> ${to}`, session_id: `s-${graph}`, ts: new Date(T0 + seq * 1000).toISOString(), payload: { action: "loop.transition", graph_id: graph, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `health-key-${key}`, wall_ts: new Date(T0 + seq * 1000).toISOString(), seq, schema_version: "1", ...extra } };
};

function world(env: Record<string, string> = {}, index: unknown = null) {
	const ledger = new PagedLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_LOOP_HEALTH: "on", ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
test("ui cards ride the reply only when SUBSTRATE_UI_CARDS is on", async () => {
	const plain = world();
	await landed(plain.substrate, "ut-card");
	const off = await plain.substrate.loopHealthReply(OMP, { graph_id: "ut-card" });
	expect(off.body["card"]).toBeUndefined();
	const on = world({ SUBSTRATE_UI_CARDS: "on" });
	await landed(on.substrate, "ut-card");
	const reply = await on.substrate.loopHealthReply(OMP, { graph_id: "ut-card" });
	expect(String(reply.body["card"])).toContain("**Loop health**");
	expect(String(reply.body["card"])).toContain("ut-card");
});

test("a card formatting failure falls back to the plain reply, never a 503", async () => {
	const on = world({ SUBSTRATE_UI_CARDS: "on" });
	// A malformed health shape (no totals) makes loopHealthCard throw; the reply must still succeed without a card.
	const malformed = { graph_id: "ut-card-bad", convergence: "progressing", halt: { advised: false, reason: null, node_id: null }, nodes: [], spend: { input_tokens: 0, output_tokens: 0, cost_usd: 0 }, spend_by_surface: {}, policy: { maxIterations: 5, churnLimit: 3, stallS: 3600 } };
	(on.substrate as unknown as { loopHealthOf: unknown }).loopHealthOf = async () => ({ health: malformed, truncated: false });
	const reply = await on.substrate.loopHealthReply(OMP, { graph_id: "ut-card-bad" });
	expect(reply.status).toBe(200);
	expect(reply.body).toMatchObject({ ok: true, convergence: "progressing" });
	expect(reply.body["card"]).toBeUndefined();
	expect(reply.body["error"]).toBeUndefined();
});

const churn = async (substrate: Substrate, graph: string) => {
	await substrate.emit(transition(graph, "p1", 1, "PHASE_QUEUED", "PHASE_EXECUTING"));
	for (let i = 0; i < 3; i++) {
		await substrate.emit(transition(graph, "p1", 2 + i * 2, "PHASE_EXECUTING", "PHASE_IN_REVIEW"));
		await substrate.emit(transition(graph, "p1", 3 + i * 2, "PHASE_IN_REVIEW", "PHASE_EXECUTING"));
	}
};
const landed = async (substrate: Substrate, graph: string) => {
	await substrate.emit(transition(graph, "p1", 1, "PHASE_QUEUED", "PHASE_EXECUTING"));
	await substrate.emit(transition(graph, "p1", 2, "PHASE_EXECUTING", "PHASE_IN_REVIEW"));
	await substrate.emit(transition(graph, "p1", 3, "PHASE_IN_REVIEW", "PHASE_MERGED"));
};

describe("loop_health", () => {
	test("off, unauthenticated and a missing graph id are refused typed", async () => {
		expect((await world({ SUBSTRATE_LOOP_HEALTH: "off" }).substrate.loopHealthReply(OMP, { graph_id: "g" })).body).toMatchObject({ error: "loop-health.disabled" });
		const { substrate } = world();
		expect((await substrate.loopHealthReply({ surface: null }, { graph_id: "g" })).status).toBe(401);
		expect((await substrate.loopHealthReply(OMP, {})).status).toBe(400);
	});

	test("a loop that landed is converged, with its spend from the events that carried usage", async () => {
		const { substrate } = world();
		await landed(substrate, "ut-health-ok");
		await substrate.emit({ surface: "omp", kind: "note", summary: "model call", session_id: "s-ut-health-ok", graph_id: "ut-health-ok", payload: { usage: { input_tokens: 1000, output_tokens: 200, cost_usd: 0.4 }, node_id: "p1" } });
		const reply = await substrate.loopHealthReply(OMP, { graph_id: "ut-health-ok" });
		expect(reply.status).toBe(200);
		expect(reply.body).toMatchObject({ convergence: "converged", halt: { advised: false }, totals: { nodes: 1, landed: 1, gate_pass_rate: 1 }, spend: { input_tokens: 1000, output_tokens: 200, cost_usd: 0.4 }, advice: null });
		expect((reply.body["nodes"] as Array<{ tokens: number }>)[0]?.tokens).toBe(1200);
	});

	test("a churning loop advises a halt; advise writes one reserved note, once, and never a second for the same rule and node", async () => {
		const { substrate, ledger } = world();
		await churn(substrate, "ut-health-churn");
		const peek = await substrate.loopHealthReply(OMP, { graph_id: "ut-health-churn" });
		expect(peek.body).toMatchObject({ convergence: "churning", halt: { advised: true, node_id: "p1" }, advice: null });
		expect(ledger.byAction("loop.halt.advised")).toHaveLength(0);
		const first = await substrate.loopHealthReply(OMP, { graph_id: "ut-health-churn", advise: true });
		const second = await substrate.loopHealthReply(OMP, { graph_id: "ut-health-churn", advise: true });
		expect([first.body["advice"], second.body["advice"]]).toEqual(["recorded", "existing"]);
		const [note] = ledger.byAction("loop.halt.advised");
		expect(note).toMatchObject({ surface: "substrate", kind: "warning", session_id: "loop-halt:ut-health-churn" });
		expect(note?.payload).toMatchObject({ convergence: "churning", node_id: "p1", signature: "ut-health-churn|churning|p1" });
	});

	test("the policy is overridable per call and by environment", async () => {
		const { substrate } = world();
		await churn(substrate, "ut-health-policy");
		expect((await substrate.loopHealthReply(OMP, { graph_id: "ut-health-policy", churn_limit: 9, max_iterations: 9 })).body).toMatchObject({ convergence: "progressing" });
		const tuned = world({ SUBSTRATE_LOOP_HEALTH_CHURN_LIMIT: "9", SUBSTRATE_LOOP_HEALTH_MAX_ITERATIONS: "9" });
		await churn(tuned.substrate, "ut-health-policy2");
		expect((await tuned.substrate.loopHealthReply(OMP, { graph_id: "ut-health-policy2" })).body).toMatchObject({ convergence: "progressing", policy: { churnLimit: 9, maxIterations: 9 } });
	});

	test("a graph with more events than the bounded read is refused, never judged on a prefix", async () => {
		const { substrate, ledger } = world();
		for (let i = 0; i < 2600; i++) await ledger.insertEvent({ id: `evt_${String(i).padStart(32, "0")}`, ts: new Date(T0 + i).toISOString(), surface: "omp", kind: "note", summary: "x", session_id: "s-big", graph_id: "ut-health-big", payload: {}, prev: null, hash: `h${i}` } as never);
		expect((await substrate.loopHealthReply(OMP, { graph_id: "ut-health-big" })).body).toMatchObject({ error: "loop-health.too-large" });
	});

	test("a ledger error is 503, never a healthy verdict", async () => {
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await substrate.loopHealthReply(OMP, { graph_id: "g" })).status).toBe(503);
	});
});

describe("loop_observatory", () => {
	const fakeIndex = (graphs: Array<{ graph_id: string; repo: string | null }>) => ({ recentGraphs: async () => graphs, getGraph: async (id: string) => graphs.find((g) => g.graph_id === id) ?? null, close: async () => {} });

	test("needs the index; rolls the loops up", async () => {
		expect((await world().substrate.loopObservatoryReply(OMP, {})).body).toMatchObject({ error: "loop-health.unavailable" });
		const { substrate } = world({}, fakeIndex([{ graph_id: "ut-obs-ok", repo: "owner/a" }, { graph_id: "ut-obs-churn", repo: "owner/a" }]));
		await landed(substrate, "ut-obs-ok");
		await churn(substrate, "ut-obs-churn");
		const reply = await substrate.loopObservatoryReply(OMP, {});
		expect(reply.status).toBe(200);
		expect(reply.body).toMatchObject({ loops: 2, convergence_rate: 0.5, by_convergence: { converged: 1, churning: 1 }, skipped: 0 });
		expect(reply.body["attention"]).toEqual([expect.objectContaining({ graph_id: "ut-obs-churn", convergence: "churning" })]);
	});

	test("under repository scope a caller counts only the loops of a repository it is granted", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const { substrate } = world(scope, fakeIndex([{ graph_id: "ut-scope-a", repo: "owner/a" }, { graph_id: "ut-scope-b", repo: "owner/b" }]));
		await landed(substrate, "ut-scope-a");
		await landed(substrate, "ut-scope-b");
		expect((await substrate.loopObservatoryReply(OMP, {})).body).toMatchObject({ loops: 1, out_of_scope: 1 });
		expect((await substrate.loopHealthReply(OMP, { graph_id: "ut-scope-b" })).status).toBe(403);
	});
});
