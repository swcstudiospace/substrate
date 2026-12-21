/**
 * Graph-native programme memory (J10: F27) at the service seam, over a fake ledger and a stub index: memberships
 * declared once and retracted, the estate frontier across member loops, a member held by a cross-loop dependency on
 * another member, repository scope, and the typed refusals.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { PROGRAMME_MEMBERS_MAX } from "./programme-graph.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp" } as const;
type Edge = { from_node: string; to_node: string; kind: string };
type Loops = Record<string, { repo?: string; nodes: Record<string, string | null>; edges?: Edge[] }>;

function world(input: Loops, env: Record<string, string> = {}) {
	const loops = structuredClone(input);
	const ledger = new FakeLedger();
	const index = {
		getGraph: async (id: string) =>
			loops[id] === undefined
				? null
				: { graph_id: id, repo: loops[id]?.repo ?? null, nodes: Object.entries(loops[id]?.nodes ?? {}).map(([node_id, state]) => ({ graph_id: id, node_id, state })), edges: loops[id]?.edges ?? [], steps: [] },
		close: async () => {},
	};
	const substrate = new Substrate(loadConfig({ SUBSTRATE_PROGRAMME_GRAPH: "on", ...env }), { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger, loops };
}

const LOOPS: Loops = {
	p1: { repo: "owner/a", nodes: { "p1/execute": null, "p1/review": null }, edges: [{ from_node: "p1/review", to_node: "p1/execute", kind: "depends" }] },
	g1: { repo: "owner/a", nodes: { "g1/plan": "completed", "g1/execute": "started", "g1/ship": null }, edges: [{ from_node: "g1/execute", to_node: "g1/plan", kind: "depends" }, { from_node: "g1/ship", to_node: "g1/execute", kind: "depends" }] },
	g2: { repo: "owner/a", nodes: { "g2/plan": "completed", "g2/execute": "completed" } },
	g3: { repo: "owner/a", nodes: { "g3/a": null } },
	gb: { repo: "owner/b", nodes: { "gb/x": null } },
};

describe("programme_member", () => {
	test("off, unauthenticated, malformed, unknown graphs and a phase node that is not the programme's are refused typed", async () => {
		expect((await world(LOOPS, { SUBSTRATE_PROGRAMME_GRAPH: "off" }).substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" })).body).toMatchObject({ error: "programme-graph.disabled" });
		const { substrate } = world(LOOPS);
		expect((await substrate.programmeMemberReply({ surface: null }, { programme_id: "p1", graph_id: "g1" })).status).toBe(401);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1" })).status).toBe(400);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "nope" })).status).toBe(404);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "nope", graph_id: "g1" })).status).toBe(404);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "g1/plan" })).status).toBe(404);
	});

	test("one note per membership; a repeat is a no-op; retraction removes it", async () => {
		const { substrate, ledger } = world(LOOPS);
		const input = { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "implement" };
		expect((await substrate.programmeMemberReply(OMP, input)).body).toMatchObject({ deduplicated: false, standing: true });
		expect((await substrate.programmeMemberReply(OMP, input)).body).toMatchObject({ deduplicated: true });
		expect(ledger.byAction("programme.member")).toHaveLength(1);
		expect(ledger.byAction("programme.member")[0]).toMatchObject({ surface: "omp", session_id: "programme-members:p1", graph_id: "p1" });
		expect((await substrate.programmeMemberReply(OMP, { ...input, remove: true })).body).toMatchObject({ deduplicated: false, standing: false });
		expect((await substrate.programmeFrontierReply(OMP, { programme_id: "p1" })).body).toMatchObject({ counts: { members: 0 } });
	});

	test("a ledger error is 503, never a stored membership", async () => {
		const { substrate, ledger } = world(LOOPS);
		ledger.failQuery = "ledger down";
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" })).status).toBe(503);
	});

	test("re-declaring with a different role replaces it; a vanished loop or phase node can still be retracted", async () => {
		const { substrate, loops } = world(LOOPS);
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "implement" });
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "review" })).body).toMatchObject({ deduplicated: false, standing: true });
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/review", role: "review" })).body).toMatchObject({ deduplicated: false, standing: true });
		const frontier = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect((frontier.body["members"] as Array<{ role: string | null }>)[0]?.role).toBe("review");
		delete loops["p1"]?.nodes["p1/execute"];
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", remove: true })).body).toMatchObject({ deduplicated: false, standing: false });
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g3" });
		delete loops["g3"];
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g3", remove: true })).body).toMatchObject({ deduplicated: false, standing: false });
		expect((await substrate.programmeFrontierReply(OMP, { programme_id: "p1" })).body).toMatchObject({ members: [], missing: [] });
	});

	test("F2/F-10/F-12: retraction naming a vanished programme is allowed; an ungranted member is refused exactly as a declaration, vanished programme or not", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate, loops } = world(LOOPS, scope);
		await substrate.programmeMemberReply({ surface: "muse" }, { programme_id: "p1", graph_id: "gb" });
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "gb", remove: true })).status).toBe(403);
		expect((await substrate.programmeFrontierReply(OMP, { programme_id: "p1" })).body).toMatchObject({ hidden: 1 });
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" });
		await substrate.programmeMemberReply({ surface: "muse" }, { programme_id: "p1", graph_id: "gb" });
		delete loops["p1"];
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "gb", remove: true })).status).toBe(403);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", remove: true })).body).toMatchObject({ deduplicated: false, standing: false });
	});

	test("F4: the same loop declared under two phase nodes is one member, counted once with its ready nodes once", async () => {
		const { substrate } = world(LOOPS);
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "implement" });
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/review", role: "review" });
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body).toMatchObject({ counts: { members: 1, frontier_nodes: 1 }, frontier: [{ graph_id: "g1", node_id: "g1/execute", phase_node: "p1/review" }], landed_members: [] });
		expect(reply.body["members"]).toHaveLength(1);
	});
});

describe("programme_frontier", () => {
	async function declared(env: Record<string, string> = {}) {
		const w = world(LOOPS, env);
		await w.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "implement" });
		await w.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g2" });
		await w.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g3" });
		return w;
	}

	test("the estate frontier: ready across loops, blocked with blockers, landed members named", async () => {
		const { substrate } = await declared();
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body).toMatchObject({
			programme_id: "p1",
			frontier: [
				{ graph_id: "g1", node_id: "g1/execute", phase_node: "p1/execute" },
				{ graph_id: "g3", node_id: "g3/a", phase_node: null },
			],
			estate_blocked: [{ graph_id: "g1", node_id: "g1/ship", blockers: ["g1/execute"] }],
			landed_members: ["g2"],
			counts: { members: 3, landed: 1, frontier_nodes: 2, blocked_nodes: 1 },
			hidden: 0,
			missing: [],
		});
		const members = reply.body["members"] as Array<{ graph_id: string; role: string | null; landed: boolean }>;
		expect(members.map((m) => [m.graph_id, m.role, m.landed])).toEqual([
			["g1", "implement", false],
			["g2", null, true],
			["g3", null, false],
		]);
	});

	test("a member whose loop vanished is missing; an unknown programme is 404", async () => {
		const { substrate, loops } = await declared();
		delete loops["g3"];
		expect((await substrate.programmeFrontierReply(OMP, { programme_id: "p1" })).body).toMatchObject({ missing: ["g3"] });
		expect((await substrate.programmeFrontierReply(OMP, { programme_id: "nope" })).status).toBe(404);
		expect((await substrate.programmeFrontierReply(OMP, {})).status).toBe(400);
	});

	test("with cross-loop dependencies on, a member held by another member is named", async () => {
		const { substrate } = await declared({ SUBSTRATE_LOOP_DEPENDENCIES: "enforce" });
		await substrate.loopDependencyDeclareReply(OMP, { graph_id: "g1", on_graph: "g3", on_node: "g3/a" });
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body["waiting"]).toEqual([{ graph_id: "g1", waiting_on: ["g3"] }]);
	});

	test("under repository scope a member of an ungranted repository is counted, not named", async () => {
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate } = world(LOOPS, scope);
		expect((await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "gb" })).status).toBe(403);
		await substrate.programmeMemberReply({ surface: "muse" }, { programme_id: "p1", graph_id: "gb" });
		const seen = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(seen.body).toMatchObject({ hidden: 1, members: [] });
		expect(JSON.stringify(seen.body)).not.toContain("gb");
	});

	test("a landed member is never also waiting, and granted members past 100 hidden ones are still evaluated", async () => {
		const landedWorld = await declared({ SUBSTRATE_LOOP_DEPENDENCIES: "enforce" });
		await landedWorld.substrate.loopDependencyDeclareReply(OMP, { graph_id: "g2", on_graph: "g3", on_node: "g3/a" });
		const landedReply = await landedWorld.substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(landedReply.body).toMatchObject({ landed_members: ["g2"], waiting: [] });
		const many: Loops = { p1: { repo: "owner/a", nodes: { "p1/execute": null } }, g1: LOOPS.g1 as NonNullable<Loops[string]> };
		for (let i = 0; i <= PROGRAMME_MEMBERS_MAX; i += 1) many[`gb${i}`] = { repo: "owner/b", nodes: { [`gb${i}/x`]: null } };
		const scope = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ omp: ["owner/a"], muse: ["owner/a", "owner/b"] }) };
		const { substrate } = world(many, scope);
		for (let i = 0; i <= PROGRAMME_MEMBERS_MAX; i += 1) await substrate.programmeMemberReply({ surface: "muse" }, { programme_id: "p1", graph_id: `gb${i}` });
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" });
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body).toMatchObject({ hidden: PROGRAMME_MEMBERS_MAX + 1, truncated_members: false });
		expect((reply.body["members"] as Array<{ graph_id: string }>).map((m) => m.graph_id)).toEqual(["g1"]);
	});

	test("F3: waiting_on never names a member whose loop vanished (target state unknown)", async () => {
		const { substrate, loops } = await declared({ SUBSTRATE_LOOP_DEPENDENCIES: "enforce" });
		await substrate.loopDependencyDeclareReply(OMP, { graph_id: "g1", on_graph: "g3", on_node: "g3/a" });
		delete loops["g3"];
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body).toMatchObject({ waiting: [], missing: ["g3"] });
		const g1 = (reply.body["members"] as Array<{ graph_id: string; waiting_on: string[] }>).find((m) => m.graph_id === "g1");
		expect(g1?.waiting_on).toEqual([]);
	});

	test("F1: another programme's churn beyond the window cannot drop this programme's memberships; a full own window is window_full", async () => {
		const many: Loops = { ...structuredClone(LOOPS), p2: { repo: "owner/a", nodes: { "p2/execute": null } } };
		for (let i = 0; i <= 500; i += 1) many[`x${i}`] = { repo: "owner/a", nodes: { [`x${i}/a`]: null } };
		const { substrate } = world(many);
		await substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" });
		for (let i = 0; i <= 500; i += 1) await substrate.programmeMemberReply(OMP, { programme_id: "p2", graph_id: `x${i}` });
		const reply = await substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(reply.body).toMatchObject({ window_full: false, counts: { members: 1 } });
		expect((reply.body["members"] as Array<{ graph_id: string }>).map((m) => m.graph_id)).toEqual(["g1"]);
		const own = world(LOOPS);
		for (let i = 0; i < 251; i += 1) {
			await own.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g3" });
			await own.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g3", remove: true });
		}
		const full = await own.substrate.programmeFrontierReply(OMP, { programme_id: "p1" });
		expect(full.status).toBe(503);
		expect(full.body).toMatchObject({ error: "programme-graph.too-large", window_full: true });
		expect(full.body).not.toHaveProperty("members");
		expect((await own.substrate.programmeMemberReply(OMP, { programme_id: "p1", graph_id: "g1" })).status).toBe(503);
	});
});
