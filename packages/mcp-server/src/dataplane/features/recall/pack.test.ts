import { describe, expect, test } from "bun:test";
import { packForBrief, packModule, PACK } from "./pack.ts";
import { rig, server } from "./testkit.ts";

function setup() {
	const state = { failuresDown: false, similar: [{ graph_id: "g0", node_id: "api-plan", state: "completed" }] };
	const rigged = rig([packModule], {
		phaseEntryReply: async () => ({ status: 200, body: { similar: state.similar } }),
		insightLessons: async () => ({ ok: true, data: [] }),
		insightFailures: async () => (state.failuresDown ? { ok: false, reason: "down" } : { ok: true, data: [{ pattern: "p-timeout", exemplar: "the migration timed out", phases: { plan: 2 } }] }),
		getGraph: async () => ({ nodes: [{ node_id: "db-plan", claimed_by: "claude-code" }] }),
	});
	return { ...rigged, state };
}

const request = { graphId: "g1", nodeId: "db-plan", phase: "plan" as const, surface: "claude-code" as const };
const refs = (items: readonly { ref: string }[] = []) => items.map((item) => item.ref);

describe("CF-RECALL-08", () => {
	test("Given a completed node with a similar title and a recorded failure, when a new node is briefed for planning, then both appear with their refs.", async () => {
		const { context, h } = setup();
		const pack = await packForBrief(context, request);
		expect(refs(pack?.items)).toEqual(["g0/api-plan", "p-timeout"]);
		expect((await h.features.list(PACK, { state: "delivered" })).length).toBe(1);
	});

	test("Given the failure source is down, when building, then the pack names it rather than reporting zero failures.", async () => {
		const { context, state } = setup();
		state.failuresDown = true;
		expect((await packForBrief(context, request))?.unreadable).toEqual(["failure-pattern"]);
	});

	test("Given a completion lands while assembling, when the sweep runs, then the pack is rebuilt.", async () => {
		const { h, state } = setup();
		const made = await h.create(server, PACK, request);
		if (!made.ok) throw new Error(made.error);
		state.similar.push({ graph_id: "g2", node_id: "ui-plan", state: "completed" });
		await h.sweep();
		const record = await h.features.get<{ items: { ref: string }[] }>(PACK, made.record.key);
		expect(record?.state).toBe("ready");
		expect(refs(record?.data.items)).toContain("g2/ui-plan");
	});
});
