/**
 * Cross-loop dependencies (J9: F28) at the service seam, over a fake ledger and a stub index: declared once, refused when they would close a cycle or name unknown loops, evaluated against the
 * target's node states, repository scope, and the claim gate in shadow and enforce.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
type Nodes = Record<string, string | null>;

function world(mode: string, loops: Record<string, { repo?: string; nodes: Nodes }>, env: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const index = {
		getGraph: async (id: string) => (loops[id] === undefined ? null : { graph_id: id, repo: loops[id]?.repo ?? null, nodes: Object.entries(loops[id]?.nodes ?? {}).map(([node_id, state]) => ({ graph_id: id, node_id, state })), edges: [] }),
		close: async () => {},
	};
	const substrate = new Substrate(loadConfig({ SUBSTRATE_LOOP_DEPENDENCIES: mode, ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger, loops };
}
const LOOPS = { a: { nodes: { "a/plan": null, "a/execute": null } }, b: { nodes: { "b/plan": "completed", "b/execute": "started" } }, c: { nodes: { "c/x": "completed" } } };
// biome-ignore lint/suspicious/noExplicitAny: the claim gate is private; the test drives it directly with a node.
const gate = (substrate: Substrate, node: string, surface = "omp", session = "s1") => (substrate as any).loopDependencyClaimCheck({ graph_id: "a", node_id: node, claimed_by: null, claim_session: null, lease_expires_at: null }, surface, session, surface);

describe("loop_dependency_declare", () => {
	test("off, unauthenticated, malformed, unknown loops and nodes are refused typed", async () => {
		expect((await world("off", LOOPS).substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "b" })).body).toMatchObject({ error: "loop-dependencies.disabled" });
		const { substrate } = world("enforce", LOOPS);
		expect((await substrate.loopDependencyDeclareReply({ surface: null }, { graph_id: "a", on_graph: "b" })).status).toBe(401);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a" })).status).toBe(400);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "nope" })).status).toBe(404);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "b", on_node: "b/missing" })).status).toBe(404);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", node_id: "a/missing", on_graph: "b" })).status).toBe(404);
	});

	test("one note per dependency; a repeat is a no-op; a retraction removes it; retracting what is absent is a no-op", async () => {
		const { substrate, ledger } = world("enforce", LOOPS);
		const input = { graph_id: "a", node_id: "a/execute", on_graph: "b", on_node: "b/execute", reason: "needs the schema" };
		expect((await substrate.loopDependencyDeclareReply(OMP, input)).body).toMatchObject({ deduplicated: false, standing: true });
		expect((await substrate.loopDependencyDeclareReply(OMP, input)).body).toMatchObject({ deduplicated: true });
		expect(ledger.byAction("loop.dependency.declare")).toHaveLength(1);
		expect(ledger.byAction("loop.dependency.declare")[0]).toMatchObject({ surface: "omp", session_id: "loop-dependencies", graph_id: "a" });
		expect((await substrate.loopDependencyDeclareReply(OMP, { ...input, remove: true })).body).toMatchObject({ deduplicated: false, standing: false });
		expect((await substrate.loopDependenciesReply(OMP, { graph_id: "a" })).body).toMatchObject({ held: false, dependencies: [] });
		expect((await substrate.loopDependencyDeclareReply(OMP, { ...input, remove: true })).body).toMatchObject({ deduplicated: true });
	});

	test("a dependency that would close a cycle between loops is refused", async () => {
		const { substrate } = world("enforce", LOOPS);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "a" })).status).toBe(409);
		await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "b" });
		await substrate.loopDependencyDeclareReply(OMP, { graph_id: "b", on_graph: "c" });
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "c", on_graph: "a" })).body).toMatchObject({ error: "loop-dependencies.cycle" });
	});

	test("a ledger error is 503, never a stored dependency", async () => {
		const { substrate, ledger } = world("enforce", LOOPS);
		ledger.failQuery = "ledger down";
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "b" })).status).toBe(503);
	});
});

describe("loop_dependencies and the claim gate", () => {
	async function declared(mode: string, loops = LOOPS) {
		const w = world(mode, loops);
		await w.substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", node_id: "a/execute", on_graph: "b", on_node: "b/execute" });
		await w.substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "c" });
		return w;
	}

	test("the node is held while its target is open; the loop-wide dependency on a finished loop is met; the reply says which", async () => {
		const { substrate } = await declared("enforce");
		expect((await substrate.loopDependenciesReply(OMP, { graph_id: "a", node_id: "a/execute" })).body).toMatchObject({ held: true, dependencies: [{ on_graph: "b", on_node: "b/execute", status: "unmet", target_state: "started" }, { on_graph: "c", status: "met" }], hidden: 0 });
		expect((await substrate.loopDependenciesReply(OMP, { graph_id: "a", node_id: "a/plan" })).body).toMatchObject({ held: false, dependencies: [{ on_graph: "c", status: "met" }] });
	});

	test("enforce refuses a held node's claim with what it waits on; an unrelated node and a renewal by the holder pass", async () => {
		const { substrate } = await declared("enforce");
		expect(await gate(substrate, "a/execute")).toMatchObject({ refusal: { reason: "loop-dependency-held", detail: { waiting_on: [{ on_graph: "b", on_node: "b/execute", status: "unmet" }], hidden: 0 } } });
		expect(await gate(substrate, "a/plan")).toEqual({});
		const live = { graph_id: "a", node_id: "a/execute", claimed_by: "omp", claim_session: "s1", lease_expires_at: new Date(Date.now() + 60_000).toISOString() };
		// biome-ignore lint/suspicious/noExplicitAny: private gate
		expect(await (substrate as any).loopDependencyClaimCheck(live, "omp", "s1", "omp")).toEqual({});
	});

	test("shadow reports what would refuse and refuses nothing; a met dependency releases the node", async () => {
		const shadow = await declared("shadow");
		expect(await gate(shadow.substrate, "a/execute")).toMatchObject({ advisory: { would_refuse: true, reasons: ["loop-dependency-held"] } });
		const open = await declared("enforce", { ...LOOPS, b: { nodes: { "b/plan": "completed", "b/execute": "completed" } } });
		expect(await gate(open.substrate, "a/execute")).toEqual({});
	});

	test("a canceled target is dead (held, to be retracted); a vanished one is unknown; both hold", async () => {
		const dead = await declared("enforce", { ...LOOPS, b: { nodes: { "b/plan": "completed", "b/execute": "canceled" } } });
		expect((await dead.substrate.loopDependenciesReply(OMP, { graph_id: "a", node_id: "a/execute" })).body).toMatchObject({ held: true, dependencies: [{ status: "dead" }, { status: "met" }] });
		delete (dead.loops as Record<string, unknown>)["b"];
		expect((await dead.substrate.loopDependenciesReply(OMP, { graph_id: "a", node_id: "a/execute" })).body).toMatchObject({ held: true, dependencies: [{ status: "unknown" }, { status: "met" }] });
	});

	test("an unreadable dependency chain refuses under enforce and lets the claim through under shadow", async () => {
		const enforce = await declared("enforce");
		enforce.ledger.failQuery = "ledger down";
		expect(await gate(enforce.substrate, "a/execute")).toMatchObject({ refusal: { reason: "loop-dependency-unavailable" } });
		const shadow = await declared("shadow");
		shadow.ledger.failQuery = "ledger down";
		expect(await gate(shadow.substrate, "a/execute")).toEqual({});
	});

	test("under repository scope a dependency on a loop the caller is not granted is counted, not named; the claimant is not told its name either", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const loops = { a: { repo: "owner/a", nodes: { "a/execute": null } }, b: { repo: "owner/b", nodes: { "b/execute": "started" } } };
		const { substrate } = world("enforce", loops, scope);
		expect((await substrate.loopDependencyDeclareReply(OMP, { graph_id: "a", on_graph: "b" })).status).toBe(403);
		await substrate.loopDependencyDeclareReply({ surface: "muse" }, { graph_id: "a", on_graph: "b" });
		const seen = await substrate.loopDependenciesReply(OMP, { graph_id: "a" });
		expect(seen.body).toMatchObject({ held: true, dependencies: [], hidden: 1 });
		expect(JSON.stringify(seen.body)).not.toContain('"b"');
		expect(await gate(substrate, "a/execute")).toMatchObject({ refusal: { detail: { waiting_on: [], hidden: 1 } } });
		expect((await substrate.loopDependenciesReply({ surface: "muse" }, { graph_id: "a" })).body).toMatchObject({ hidden: 0, dependencies: [{ on_graph: "b" }] });
	});
});
