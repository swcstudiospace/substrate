import { describe, expect, test } from "bun:test";
import { type Member, type MemberRow, estateFrontier, foldMembers, type MemberFrontier, memberKey, parseMember, programmeFromEnv } from "./programme-graph.ts";

const member = (programme_id: string, graph_id: string, node_id: string | null = null, role: string | null = null): Member => ({ programme_id, graph_id, node_id, role });
const row = (m: Member, removed = false): MemberRow => ({ surface: "omp", ts: "t", payload: { action: "programme.member", ...m, removed } });
const mf = (m: Member, over: Partial<MemberFrontier> = {}): MemberFrontier => ({ member: m, landed: false, nodes: 2, ready: [], blocked: [], waiting_on: [], ...over });

describe("parseMember", () => {
	test("a membership with an optional phase node and role", () => {
		expect(parseMember({ programme_id: "p1", graph_id: "g1", node_id: "p1/execute", role: "implement", reason: " because " })).toEqual({ ok: true, member: member("p1", "g1", "p1/execute", "implement"), removed: false, reason: "because" });
		expect(parseMember({ programme_id: "p1", graph_id: "g1", remove: true })).toMatchObject({ ok: true, removed: true });
	});
	test("junk is refused", () => {
		for (const bad of [{ graph_id: "g" }, { programme_id: "p" }, { programme_id: "bad id", graph_id: "g" }, { programme_id: "p", graph_id: "g", role: "Has Caps" }, { programme_id: "p", graph_id: "g", role: "ok", remove: "yes" }]) expect(parseMember(bad as never).ok).toBe(false);
	});
});

describe("foldMembers", () => {
	test("only this programme's memberships; declared, retracted, re-declared; duplicates collapse; junk skipped", () => {
		const a = member("p1", "g1", "p1/execute");
		expect(foldMembers([row(a), row(a), row(member("p2", "g2")), row(member("p1", "g2", null, "review")), row(a, true)], "p1")).toEqual([member("p1", "g2", null, "review")]);
		expect(foldMembers([row(a), row(a, true), row(a)], "p1")).toEqual([a]);
		expect(foldMembers([{ surface: "omp", ts: "t", payload: { action: "programme.member", programme_id: "p1", graph_id: "bad id" } }], "p1")).toEqual([]);
		expect(foldMembers([row(member("p1", "g1", "p1/execute", "implement")), row(member("p1", "g1", "p1/execute", "review"))], "p1")).toEqual([member("p1", "g1", "p1/execute", "review")]);
		// F4: the same graph under two phase nodes is one membership; the latest note wins, and retracting under either phase node removes it.
		expect(foldMembers([row(member("p1", "g1", "p1/execute", "implement")), row(member("p1", "g1", "p1/review", "review"))], "p1")).toEqual([member("p1", "g1", "p1/review", "review")]);
		expect(foldMembers([row(member("p1", "g1", "p1/execute")), row(member("p1", "g1", "p1/review"), true)], "p1")).toEqual([]);
		expect(memberKey(a)).toContain("g1");
	});
});

describe("estateFrontier", () => {
	test("ready nodes from every member form one frontier; blocked carry blockers; landed members are named; waiting is carried", () => {
		const rows = [
			mf(member("p", "g1", "p/execute"), { ready: ["g1/plan"], blocked: [{ node: "g1/ship", blockers: ["g1/execute"] }], waiting_on: ["g2"] }),
			mf(member("p", "g2"), { landed: true, nodes: 3 }),
			mf(member("p", "g3"), { ready: ["g3/a", "g3/b"] }),
		];
		const estate = estateFrontier(rows);
		expect(estate.frontier).toEqual([
			{ graph_id: "g1", node_id: "g1/plan", phase_node: "p/execute" },
			{ graph_id: "g3", node_id: "g3/a", phase_node: null },
			{ graph_id: "g3", node_id: "g3/b", phase_node: null },
		]);
		expect(estate.estate_blocked).toEqual([{ graph_id: "g1", node_id: "g1/ship", blockers: ["g1/execute"] }]);
		expect(estate.landed_members).toEqual(["g2"]);
		expect(estate.waiting).toEqual([{ graph_id: "g1", waiting_on: ["g2"] }]);
		expect(estate.counts).toEqual({ members: 3, landed: 1, frontier_nodes: 3, blocked_nodes: 1 });
		expect(estateFrontier([]).counts.members).toBe(0);
		// F4: a graph appearing twice contributes its nodes, landed entry and counts only once.
		const dup = estateFrontier([mf(member("p", "g1", "p/execute"), { ready: ["g1/plan"] }), mf(member("p", "g1", "p/review"), { ready: ["g1/plan"] }), mf(member("p", "g2"), { landed: true })]);
		expect(dup.frontier).toEqual([{ graph_id: "g1", node_id: "g1/plan", phase_node: "p/execute" }]);
		expect(dup.counts).toEqual({ members: 2, landed: 1, frontier_nodes: 1, blocked_nodes: 0 });
	});

	test("only on enables", () => {
		expect(programmeFromEnv(" On ")).toBe(true);
		expect(programmeFromEnv("shadow")).toBe(false);
	});
});
