/**
 * The phase subgraph library (J11: F38) at the service seam, over a fake ledger and a stub index: only a converged
 * loop publishes, the newest publish per name is the entry, instantiation rewrites node ids into a fresh registered
 * graph and refuses an existing target, and repository scope hides other repositories' entries.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { connect, FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
type View = { graph_id: string; repo: string | null; nodes: Array<{ node_id: string; state: string | null }>; steps: Array<{ node_id: string; step: number }>; edges: Array<{ from_node: string; to_node: string; kind: string }> };
type Loops = Record<string, View>;

function world(input: Loops, env: Record<string, string> = {}) {
	const loops: Loops = structuredClone(input);
	const registered: Array<Record<string, unknown>> = [];
	const ledger = new FakeLedger();
	const index = {
		getGraph: async (id: string) => loops[id] ?? null,
		registerGraph: async (plan: { graph_id: string; repo?: string | null; branch?: string | null; surface?: string | null; nodes?: Array<{ node_id: string; state?: string | null }>; steps?: Array<{ node_id: string; step: number }>; edges?: Array<{ from_node: string; to_node: string; kind: string }> }) => {
			registered.push(plan as unknown as Record<string, unknown>);
			loops[plan.graph_id] = { graph_id: plan.graph_id, repo: plan.repo ?? null, nodes: (plan.nodes ?? []).map((n) => ({ node_id: n.node_id, state: n.state ?? null })), steps: plan.steps ?? [], edges: plan.edges ?? [] };
			return loops[plan.graph_id];
		},
		close: async () => {},
	};
	const substrate = new Substrate(loadConfig({ SUBSTRATE_SUBGRAPH_LIBRARY: "on", ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger, registered, loops };
}

let seq = 0;
async function transition(substrate: Substrate, graph: string, node: string, from: string, to: string) {
	seq += 1;
	const t = Date.now() - 600_000 + seq * 1000;
	await substrate.emit({ surface: "omp", kind: "note", summary: `${node} ${from} -> ${to}`, session_id: `s-${graph}`, ts: new Date(t).toISOString(), graph_id: graph, payload: { action: "loop.transition", graph_id: graph, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-1", actor: "agent", evidence_refs: [], idempotency_key: `subgraph-key-${seq}`, wall_ts: new Date(t).toISOString(), seq, schema_version: "1" } });
}
async function landed(substrate: Substrate, graph: string, nodes: string[]) {
	for (const node of nodes) {
		await transition(substrate, graph, node, "PHASE_QUEUED", "PHASE_EXECUTING");
		await transition(substrate, graph, node, "PHASE_EXECUTING", "PHASE_IN_REVIEW");
		await transition(substrate, graph, node, "PHASE_IN_REVIEW", "PHASE_MERGED");
	}
}

const UT1: View = {
	graph_id: "ut-1",
	repo: "owner/a",
	nodes: [
		{ node_id: "ut-1/plan", state: "completed" },
		{ node_id: "ut-1/execute", state: "completed" },
	],
	steps: [
		{ node_id: "ut-1/plan", step: 1 },
		{ node_id: "ut-1/execute", step: 2 },
	],
	edges: [{ from_node: "ut-1/execute", to_node: "ut-1/plan", kind: "depends" }],
};

describe("subgraph_publish refusals", () => {
	test("off, unauthenticated, malformed, unknown graph, not converged and oversized are refused typed", async () => {
		expect((await world({ "ut-1": UT1 }, { SUBSTRATE_SUBGRAPH_LIBRARY: "off" }).substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" })).body).toMatchObject({ error: "subgraph.disabled" });
		const { substrate } = world({ "ut-1": UT1, open: { graph_id: "open", repo: "owner/a", nodes: [{ node_id: "open/x", state: "started" }], steps: [], edges: [] } });
		expect((await substrate.subgraphPublishReply({ surface: null }, { graph_id: "ut-1", name: "ship-flow" })).status).toBe(401);
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "Bad Name" })).status).toBe(400);
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "nope", name: "ship-flow" })).status).toBe(404);
		await transition(substrate, "open", "open/x", "PHASE_QUEUED", "PHASE_EXECUTING");
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "open", name: "open-flow" })).body).toMatchObject({ error: "subgraph.not-converged" });
		const huge: View = { graph_id: "huge", repo: "owner/a", nodes: Array.from({ length: 201 }, (_, i) => ({ node_id: `huge/n${i}`, state: null })), steps: [], edges: [] };
		expect((await world({ huge }).substrate.subgraphPublishReply(OMP, { graph_id: "huge", name: "huge-flow" })).status).toBe(400);
	});
});

describe("the library", () => {
	test("publish, list, get; the newest publish per name is the entry", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		await landed(substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow", description: "the proven flow" })).body).toMatchObject({ ok: true, name: "ship-flow", nodes: 2, edges: 1 });
		expect(ledger.byAction("subgraph.publish")).toHaveLength(1);
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ total: 1, hidden: 0, subgraphs: [{ name: "ship-flow", source_graph: "ut-1", repo: "owner/a", node_count: 2, edge_count: 1 }] });
		const got = await substrate.subgraphGetReply(OMP, { name: "ship-flow" });
		expect(((got.body["subgraph"] as { nodes: Array<{ state: string | null }> }).nodes.map((n) => n.state))).toEqual(["completed", "completed"]);
		// A description-only republish is a real metadata update (writes a note); only an identical
		// template+description republish is deduplicated, so it cannot flood the chain.
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow", description: "the proven flow" })).body).toMatchObject({ ok: true, deduplicated: true });
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow", description: "v2" })).body).toMatchObject({ ok: true });
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow", description: "v2" })).body).toMatchObject({ ok: true, deduplicated: true });
		const listed = await substrate.subgraphListReply(OMP, {});
		expect(listed.body).toMatchObject({ total: 1, subgraphs: [{ description: "v2" }] });
		expect(ledger.byAction("subgraph.publish")).toHaveLength(2);
		expect((await substrate.subgraphGetReply(OMP, { name: "nope" })).status).toBe(404);
	});

	test("instantiate registers a fresh graph with rewritten node ids and pending states; an existing target is refused", async () => {
		const { substrate, registered } = world({ "ut-1": UT1 });
		await landed(substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" });
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9", branch: "feat/ship" })).body).toMatchObject({ ok: true, graph_id: "ut-9", nodes: 2, edges: 1 });
		expect(registered[0]).toMatchObject({ graph_id: "ut-9", repo: "owner/a", branch: "feat/ship", nodes: [{ node_id: "ut-9/plan", state: null }, { node_id: "ut-9/execute", state: null }], steps: [{ node_id: "ut-9/plan", step: 1 }, { node_id: "ut-9/execute", step: 2 }], edges: [{ from_node: "ut-9/execute", to_node: "ut-9/plan", kind: "depends" }] });
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9" })).body).toMatchObject({ error: "subgraph.exists" });
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "nope", graph_id: "ut-10" })).status).toBe(404);
	});

	test("under repository scope another repository's entry is hidden, not found and not instantiable", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const utb: View = { graph_id: "ut-b", repo: "owner/b", nodes: [{ node_id: "ut-b/plan", state: "completed" }], steps: [{ node_id: "ut-b/plan", step: 1 }], edges: [] };
		const { substrate } = world({ "ut-b": utb }, scope);
		await landed(substrate, "ut-b", ["ut-b/plan"]);
		await substrate.subgraphPublishReply({ surface: "muse" }, { graph_id: "ut-b", name: "b-flow" });
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ total: 0, hidden: 1 });
		expect((await substrate.subgraphGetReply(OMP, { name: "b-flow" })).status).toBe(404);
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "b-flow", graph_id: "ut-9" })).status).toBe(404);
		expect((await substrate.subgraphGetReply({ surface: "muse" }, { name: "b-flow" })).status).toBe(200);
	});

	test("the newest publish per name wins across repositories; a null-repository graph cannot publish under scope; instantiate checks the source repository too", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const utb: View = { graph_id: "ut-b", repo: "owner/b", nodes: [{ node_id: "ut-b/plan", state: "completed" }], steps: [{ node_id: "ut-b/plan", step: 1 }], edges: [] };
		const utn: View = { graph_id: "ut-n", repo: null, nodes: [{ node_id: "ut-n/plan", state: "completed" }], steps: [{ node_id: "ut-n/plan", step: 1 }], edges: [] };
		const { substrate } = world({ "ut-1": UT1, "ut-b": utb, "ut-n": utn }, scope);
		await landed(substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		await landed(substrate, "ut-b", ["ut-b/plan"]);
		await substrate.subgraphPublishReply({ surface: "muse" }, { graph_id: "ut-1", name: "ship-flow", description: "v1" });
		await substrate.subgraphPublishReply({ surface: "muse" }, { graph_id: "ut-b", name: "ship-flow", description: "v2" });
		expect((await substrate.subgraphListReply({ surface: "muse" }, {})).body).toMatchObject({ total: 2, subgraphs: [{ name: "ship-flow", repo: "owner/a", description: "v1" }, { name: "ship-flow", repo: "owner/b", description: "v2" }] });
		expect((await substrate.subgraphGetReply({ surface: "muse" }, { name: "ship-flow" })).status).toBe(409);
		expect(((await substrate.subgraphGetReply({ surface: "muse" }, { name: "ship-flow", source_repo: "owner/b" })).body["subgraph"] as { repo: string }).repo).toBe("owner/b");
		expect(((await substrate.subgraphGetReply(OMP, { name: "ship-flow" })).body["subgraph"] as { repo: string }).repo).toBe("owner/a");
		expect((await substrate.subgraphPublishReply({ surface: "muse" }, { graph_id: "ut-n", name: "n-flow" })).status).toBe(403);
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9", repo: "owner/a" })).status).toBe(200);
		expect((await substrate.subgraphInstantiateReply({ surface: "muse" }, { name: "ship-flow", graph_id: "ut-10", repo: "owner/a" })).status).toBe(409);
		expect((await substrate.subgraphInstantiateReply({ surface: "muse" }, { name: "ship-flow", source_repo: "owner/a", graph_id: "ut-10", repo: "owner/a" })).status).toBe(200);
	});

	test("publish refuses a template the fold would drop, fails closed when the library is unreadable, and pages past the first page", async () => {
		const bad: View = { graph_id: "ut-bad", repo: "owner/a", nodes: [{ node_id: "ut-bad/plan", state: "completed" }], steps: [{ node_id: "ut-bad/plan", step: 99_999 }], edges: [] };
		const w1 = world({ "ut-bad": bad });
		await landed(w1.substrate, "ut-bad", ["ut-bad/plan"]);
		expect((await w1.substrate.subgraphPublishReply(OMP, { graph_id: "ut-bad", name: "bad-flow" })).status).toBe(400);
		const w2 = world({ "ut-1": UT1 });
		await landed(w2.substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		w2.ledger.failQuery = "down";
		expect((await w2.substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" })).status).toBe(503);
		w2.ledger.failQuery = null;
		const base = Date.parse("2027-01-01T00:00:00.000Z");
		for (let i = 0; i <= 200; i += 1) {
			await w2.substrate.emit({ surface: "omp", kind: "note", summary: `seed ${i}`, session_id: "subgraph-library", ts: new Date(base + i * 1000).toISOString(), payload: { action: "subgraph.publish", name: i === 0 ? "old-flow" : `f-${i}`, source_graph: "ut-1", repo: i === 0 ? "owner/b" : "owner/a", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		}
		const listed = await w2.substrate.subgraphListReply(OMP, { limit: 100 });
		expect((listed.body["subgraphs"] as Array<{ name: string }>).map((s) => s.name)).toContain("old-flow");
	});

	test("repeat-publish flooding past the note window cannot evict another repository's same-name entry", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base2 = Date.parse("2027-06-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base2).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		for (let i = 1; i <= 2005; i += 1) {
			ledger.events.push({ ...template, id: `flood-${i}`, ts: new Date(base2 + i * 1000).toISOString(), payload: { ...template.payload, repo: "owner/a", description: `flood ${i}` } });
		}
		const listed2 = await substrate.subgraphListReply(OMP, {});
		expect((listed2.body["subgraphs"] as Array<{ name: string; repo: string }>).filter((s) => s.name === "ship-flow").map((s) => s.repo).sort()).toEqual(["owner/a", "owner/b"]);
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow" })).status).toBe(409);
	});

	test("2000 distinct entries from 40 repositories cannot push a victim repository's same-name entry out of the window", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base3 = Date.parse("2027-09-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base3).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/victim", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template3 = ledger.byAction("subgraph.publish")[0]!;
		let n = 0;
		for (let r = 0; r < 40; r += 1) for (let i = 0; i < 50; i += 1) { n += 1; ledger.events.push({ ...template3, id: `distinct-${n}`, ts: new Date(base3 + n * 1000).toISOString(), payload: { ...template3.payload, name: `f-${r}-${i}`, repo: `owner/r${r}` } }); }
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow" })).status).toBe(200);
		ledger.events.push({ ...template3, id: "distinct-attacker", ts: new Date(base3 + ++n * 1000).toISOString(), payload: { ...template3.payload, name: "ship-flow", repo: "owner/r0" } });
		const ambiguous = await substrate.subgraphGetReply(OMP, { name: "ship-flow" });
		expect(ambiguous.status).toBe(409);
		expect(ambiguous.body).toMatchObject({ error: "subgraph.ambiguous" });
	});

	test("a null-repository entry is selectable with an explicit null source_repo, and a registerGraph failure is a typed 503", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base4 = Date.parse("2027-11-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed null", session_id: "subgraph-library", ts: new Date(base4).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: null, nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed named", session_id: "subgraph-library", ts: new Date(base4 + 1000).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/a", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		expect(ledger.byAction("subgraph.publish")).toHaveLength(2);
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow" })).status).toBe(409);
		const gotNull = await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: null });
		expect(gotNull.status).toBe(200);
		expect(((gotNull.body["subgraph"] as { repo: string | null }).repo)).toBeNull();
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", source_repo: null, graph_id: "ut-null" })).status).toBe(200);
		const w2 = world({ "ut-1": UT1 });
		await landed(w2.substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		await w2.substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" });
		(w2.substrate.index as unknown as { registerGraph: () => Promise<never> }).registerGraph = async () => { throw new Error("index down"); };
		expect((await w2.substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9" })).body).toMatchObject({ error: "subgraph.unavailable" });
	});

	test("a converged graph's duplicate and self edges are normalised at publish and instantiate, never multiplied", async () => {
		const dup: View = { graph_id: "ut-dup", repo: "owner/a", nodes: [{ node_id: "ut-dup/plan", state: "completed" }, { node_id: "ut-dup/execute", state: "completed" }], steps: [{ node_id: "ut-dup/plan", step: 1 }, { node_id: "ut-dup/execute", step: 2 }], edges: [{ from_node: "ut-dup/execute", to_node: "ut-dup/plan", kind: "depends" }, { from_node: "ut-dup/execute", to_node: "ut-dup/plan", kind: "depends" }, { from_node: "ut-dup/plan", to_node: "ut-dup/plan", kind: "depends" }] };
		const { substrate, registered } = world({ "ut-dup": dup });
		await landed(substrate, "ut-dup", ["ut-dup/plan", "ut-dup/execute"]);
		expect((await substrate.subgraphPublishReply(OMP, { graph_id: "ut-dup", name: "dup-flow" })).body).toMatchObject({ ok: true, nodes: 2, edges: 1 });
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "dup-flow", graph_id: "ut-dup-new" })).body).toMatchObject({ ok: true, edges: 1 });
		expect(registered[0]!.edges).toEqual([{ from_node: "ut-dup-new/execute", to_node: "ut-dup-new/plan", kind: "depends" }]);
	});

	test("a backend returning short cursor pages does not end the scan early", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		await landed(substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" });
		const template = ledger.byAction("subgraph.publish")[0]!;
		const base = Date.parse("2028-06-01T00:00:00.000Z");
		for (let i = 1; i <= 20; i += 1) ledger.events.push({ ...template, id: `newer-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, name: `f-${i}` } });
		const original = ledger.queryEvents.bind(ledger);
		ledger.queryEvents = async (q) => original({ ...q, limit: Math.min(q.limit ?? 50, 3) });
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/a" })).status).toBe(200);
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: false });
	});

	test("alternating republishes past the total scan bound truncate the read instead of extending it without limit", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2028-01-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		for (let i = 1; i <= 10005; i += 1) {
			ledger.events.push({ ...template, id: `alt-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, name: "flood-flow", repo: "owner/a", nodes: [{ node_id: i % 2 === 0 ? "ut-1/plan" : "ut-1/execute", state: "completed" }], steps: [], edges: [] } });
		}
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: true });
		const victim = await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" });
		expect(victim.status).toBe(503);
		expect(victim.body).toMatchObject({ truncated: true });
		expect((await substrate.subgraphGetReply(OMP, { name: "flood-flow", source_repo: "owner/a" })).status).toBe(200);
	});

	test("a read truncated at 10000 distinct keys is flagged, absence-dependent answers fail closed, and MCP admits source_repo null", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2029-01-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		// Seed past the window respecting the fold's 50-per-repo quarantine: 201 repositories x 50 names.
		// (Seeding 10005 names on one repository would be quarantined by foldLibrary, never visible.)
		let seqN = 0;
		for (let r = 0; r <= 200; r += 1) for (let i = 0; i < 50; i += 1) {
			seqN += 1;
			ledger.events.push({ ...template, id: `distinct-${seqN}`, ts: new Date(base + seqN * 1000).toISOString(), payload: { ...template.payload, name: `f-${r}-${i}`, repo: `owner/r${r}` } });
		}
		// An attacker's ship-flow copy newest-first, with the victim's older copy beyond the window:
		// a bare-name get must fail closed (503), never return the attacker's copy as sole entry.
		ledger.events.push({ ...template, id: "distinct-attacker", ts: new Date(base + ++seqN * 1000).toISOString(), payload: { ...template.payload, name: "ship-flow", repo: "owner/r0" } });
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: true });
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow" })).status).toBe(503);
		expect((await substrate.subgraphGetReply(OMP, { name: "f-200-49", source_repo: "owner/r200" })).status).toBe(200);
		const missing = await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" });
		expect(missing.status).toBe(503);
		expect(missing.body).toMatchObject({ truncated: true });
		await landed(substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		const publish = await substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "new-flow" });
		expect(publish.status).toBe(200);
		const w2 = world({ "ut-1": UT1 });
		await w2.substrate.emit({ surface: "omp", kind: "note", summary: "seed null", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: null, nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		await w2.substrate.emit({ surface: "omp", kind: "note", summary: "seed named", session_id: "subgraph-library", ts: new Date(base + 1000).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/a", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const mcp = await connect(w2.substrate, "omp");
		const got = await mcp.call("subgraph_get", { name: "ship-flow", source_repo: null });
		expect(got.isError).toBe(false);
		expect(got.json).toMatchObject({ ok: true, subgraph: { repo: null } });
		const instantiated = await mcp.call("subgraph_instantiate", { name: "ship-flow", source_repo: null, graph_id: "ut-mcp-null" });
		expect(instantiated.isError).toBe(false);
	});

	test("a malformed-note flood fails closed at the malformed allowance with per-surface attribution", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2029-06-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		// Oversized (201 nodes) notes are cheaply rejected but still scanned; 1001 of them trip the allowance.
		for (let i = 1; i <= 1001; i += 1) {
			ledger.events.push({ ...template, id: `malformed-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, name: `bad-${i}`, nodes: Array.from({ length: 201 }, (_, n) => ({ node_id: `ut-1/n${n}`, state: null })) } });
		}
		const listed = await substrate.subgraphListReply(OMP, {});
		expect(listed.body).toMatchObject({ truncated: true, malformed_by_surface: { omp: 1001 } });
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" })).status).toBe(503);
	});

	test("a same-key malformed flood does not shadow the older valid publish", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2029-06-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		for (let i = 1; i <= 1001; i += 1) {
			ledger.events.push({ ...template, id: `same-key-malformed-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, nodes: Array.from({ length: 201 }, (_, n) => ({ node_id: `ut-1/n${n}`, state: null })) } });
		}
		ledger.events.push({ ...template, id: "same-key-bad-step", ts: new Date(base + 1002 * 1000).toISOString(), payload: { ...template.payload, steps: [{ node_id: "ut-1/plan", step: -1 }] } });
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: false, malformed_by_surface: { omp: 1 } });
		const got = await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" });
		expect(got.status).toBe(200);
		expect(got.body).toMatchObject({ ok: true, subgraph: { name: "ship-flow", repo: "owner/b" } });
	});

	test("a null-identity malformed flood counts once and cannot trip the allowance", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2029-06-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		for (let i = 1; i <= 1001; i += 1) {
			ledger.events.push({ ...template, id: `null-malformed-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, name: `Bad Name ${i}` } });
		}
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: false, malformed_by_surface: { omp: 1 } });
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" })).status).toBe(200);
	});

	test("another surface's distinct malformed flood does not fail this caller's read closed, and empty repo/source_repo are invalid (F-70/F-76/F-69)", async () => {
		const { substrate, ledger } = world({ "ut-1": UT1 });
		const base = Date.parse("2029-06-01T00:00:00.000Z");
		await substrate.emit({ surface: "omp", kind: "note", summary: "seed victim", session_id: "subgraph-library", ts: new Date(base).toISOString(), payload: { action: "subgraph.publish", name: "ship-flow", source_graph: "ut-1", repo: "owner/b", nodes: [{ node_id: "ut-1/plan", state: "completed" }], steps: [], edges: [] } });
		const template = ledger.byAction("subgraph.publish")[0]!;
		for (let i = 1; i <= 1001; i += 1) {
			ledger.events.push({ ...template, surface: "muse", id: `other-malformed-${i}`, ts: new Date(base + i * 1000).toISOString(), payload: { ...template.payload, name: `bad-${i}`, nodes: Array.from({ length: 201 }, (_, n) => ({ node_id: `ut-1/n${n}`, state: null })) } });
		}
		expect((await substrate.subgraphListReply(OMP, {})).body).toMatchObject({ truncated: false });
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "owner/b" })).status).toBe(200);
		expect((await substrate.subgraphGetReply(OMP, { name: "ship-flow", source_repo: "" })).status).toBe(400);
		expect((await substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9", repo: "" })).status).toBe(400);
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"] }) };
		const w2 = world({ "ut-1": UT1 }, scope);
		await landed(w2.substrate, "ut-1", ["ut-1/plan", "ut-1/execute"]);
		await w2.substrate.subgraphPublishReply(OMP, { graph_id: "ut-1", name: "ship-flow" });
		expect((await w2.substrate.subgraphInstantiateReply(OMP, { name: "ship-flow", graph_id: "ut-9", repo: null })).status).toBe(404);
	});
});
