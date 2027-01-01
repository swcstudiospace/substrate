import { expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import { ASK, HANDOFF, HANDOFF_MODULES } from "./handoff.ts";
import { claude, codex, config, delivered, fakeRooms, GRAPH, message, NOW, omp } from "./testkit.ts";

function graph() {
	const node = { node_id: "n1", claimed_by: "omp" as string | null, claim_session: "s-omp" as string | null, lease_id: "l1" as string | null, lease_expires_at: "2026-12-28T13:00:00.000Z" as string | null, lease_epoch: 3 };
	const substrate = {
		index: { getGraph: async () => ({ graph_id: GRAPH, nodes: [{ ...node }] }) },
		releaseNode: async () => {
			Object.assign(node, { claimed_by: null, claim_session: null, lease_id: null });
			return { released: true };
		},
		claimNode: async (_graph: string, _node: string, surface: string, session: string) => {
			Object.assign(node, { claimed_by: surface, claim_session: session, lease_id: "l2", lease_epoch: node.lease_epoch + 1 });
			return { claimed: true };
		},
	} as unknown as Partial<Substrate>;
	return { node, substrate };
}

const offer = { graph_id: GRAPH, to_surface: "codex", node_ids: ["n1"], lease_epoch: 3, ttl_s: 600 };
const key = `${GRAPH}|omp|3`;

test("Given accept, then node ownership moves in the same transaction as the handoff state.", async () => {
	const { node, substrate } = graph();
	const harness = testHarness(HANDOFF_MODULES, { now: () => NOW, substrate: { ...fakeRooms().substrate, ...substrate }, config: config() });
	await harness.create(omp, HANDOFF, offer);
	const accepted = await harness.act(codex, HANDOFF, key, "accept", { session_id: "s-codex" });
	expect(accepted).toMatchObject({ ok: true, record: { state: "accepted" } });
	expect(node).toMatchObject({ claimed_by: "codex", claim_session: "s-codex" });
});

test("Given the lease epoch advanced after the offer, then accept is refused stale.", async () => {
	const { node, substrate } = graph();
	const harness = testHarness(HANDOFF_MODULES, { now: () => NOW, substrate: { ...fakeRooms().substrate, ...substrate }, config: config() });
	await harness.create(omp, HANDOFF, offer);
	node.lease_epoch = 4;
	const accepted = await harness.act(codex, HANDOFF, key, "accept", { session_id: "s-codex" });
	expect(accepted).toMatchObject({ ok: false });
	expect(accepted.ok ? "" : accepted.error).toContain("stale");
	expect(node.claimed_by).toBe("omp");
});

test("Given the recipient cannot claim the second node, then both stay with the sender and the offer stands.", async () => {
	const nodes = ["n1", "n2"].map((node_id) => ({ node_id, claimed_by: "omp" as string | null, claim_session: "s-omp" as string | null, lease_id: "l1" as string | null, lease_expires_at: "2026-12-28T13:00:00.000Z", lease_epoch: 3 }));
	const at = (nodeId: string) => nodes.find((node) => node.node_id === nodeId);
	const substrate = {
		index: { getGraph: async () => ({ graph_id: GRAPH, nodes: nodes.map((node) => ({ ...node })) }) },
		releaseNode: async (_graph: string, nodeId: string) => {
			Object.assign(at(nodeId) ?? {}, { claimed_by: null, claim_session: null, lease_id: null });
			return { released: true };
		},
		claimNode: async (_graph: string, nodeId: string, surface: string, session: string) => {
			if (nodeId === "n2" && surface === "codex") return { claimed: false };
			Object.assign(at(nodeId) ?? {}, { claimed_by: surface, claim_session: session, lease_id: "l2" });
			return { claimed: true };
		},
	} as unknown as Partial<Substrate>;
	const harness = testHarness(HANDOFF_MODULES, { now: () => NOW, substrate: { ...fakeRooms().substrate, ...substrate }, config: config() });
	await harness.create(omp, HANDOFF, { ...offer, node_ids: ["n1", "n2"] });
	expect((await harness.act(codex, HANDOFF, key, "accept", { session_id: "s-codex" })).ok).toBe(false);
	expect(nodes.map((node) => [node.claimed_by, node.claim_session])).toEqual([["omp", "s-omp"], ["omp", "s-omp"]]);
	expect((await harness.features.get(HANDOFF, key))?.state).toBe("offered");
});

const ask = { graph_id: GRAPH, thread_id: "t-room", message_id: "q1", to: "codex", due_at: "2026-12-28T13:00:00.000Z" };

test("Given an open ask, when the addressee starts a session, then the ask is in its brief.", async () => {
	const harness = testHarness(HANDOFF_MODULES, { now: () => NOW, substrate: fakeRooms().substrate, config: config() });
	await harness.create(omp, ASK, ask);
	expect(await harness.query(codex, ASK, "brief")).toMatchObject({ result: { asks: [{ messageId: "q1", from: "omp", overdue: false }] } });
	expect(await harness.query(claude, ASK, "brief")).toMatchObject({ result: { asks: [] } });
});

test("Given a reply from a third surface, then the ask stays open.", async () => {
	const rooms = fakeRooms({ [GRAPH]: [message("r1", "claude-code", "re q1: done")] });
	const reply = delivered("r1", "claude-code");
	const harness = testHarness(HANDOFF_MODULES, { now: () => NOW, ledger: [reply], substrate: rooms.substrate, config: config() });
	await harness.create(omp, ASK, ask);
	await harness.observe(reply);
	expect((await harness.act(claude, ASK, "t-room|q1", "answer", { reply_message_id: "r1" })).ok).toBe(false);
	expect((await harness.features.get(ASK, "t-room|q1"))?.state).toBe("asked");
});
