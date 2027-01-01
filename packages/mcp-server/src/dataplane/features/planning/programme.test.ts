import { describe, expect, test } from "bun:test";
import { PROGRAMME_ACTION, PROGRAMME_SESSION } from "../../../programme-graph.ts";
import type { NodeState, Surface } from "../../../types.ts";
import { programmeBaselines, programmeGates, programmeHeld, reconcileProgramme } from "./programme.ts";
import { templateInstantiations, templateRevisions } from "./templates.ts";
import { agent, world } from "./testkit.ts";

const GATE = "CF-PLANNING-08";
const BASE = "CF-PLANNING-09";
const drafter = agent("claude-code");
const peer = agent("codex");
const remover = agent("omp");

function programme() {
	const w = world([programmeGates, programmeBaselines]);
	w.setGraph("prog", { nodes: { A: null, B: null }, edges: [["B", "A", "requires"]] });
	const loop = (id: string, state: NodeState) => w.setGraph(id, { nodes: { n1: state } });
	const member = (graphId: string, nodeId: string, writer: Surface = "claude-code", removed = false) => {
		w.advance(1);
		return w.record(PROGRAMME_ACTION, { session_id: PROGRAMME_SESSION, writer, payload: { programme_id: "prog", graph_id: graphId, node_id: nodeId, ...(removed ? { removed: true } : {}) } });
	};
	const context = { deps: { substrate: w.substrate, ledger: async () => [...w.ledger].reverse(), now: w.now }, features: w.h.features, lock: w.h.lock } as unknown as Parameters<typeof programmeHeld>[0];
	const gate = (nodeId: string) => w.h.features.get(GATE, `prog|${nodeId}`);
	return { w, loop, member, context, gate };
}

describe(GATE, () => {
	test("Given programme node B depends on A and A is unfinished, when the frontier is read, then B's member nodes are listed as held, not ready.", async () => {
		const { loop, member, context } = programme();
		loop("ga", "started");
		loop("gb", "unstarted");
		member("ga", "A");
		member("gb", "B");
		const frontier = await programmeHeld(context, "prog", async () => true);
		expect(frontier.held).toEqual([{ graphId: "gb", nodeId: "n1", waitingOn: ["A"] }]);
	});

	test("Given the last node of A's members becomes terminal, then B opens once.", async () => {
		const { w, loop, member, context, gate } = programme();
		loop("ga", "started");
		loop("gb", "unstarted");
		member("ga", "A");
		member("gb", "B");
		await reconcileProgramme(context, "prog");
		expect((await gate("B"))?.state).toBe("blocked");
		loop("ga", "completed");
		await reconcileProgramme(context, "prog");
		await reconcileProgramme(context, "prog");
		expect((await gate("B"))?.state).toBe("open");
		expect(w.h.emitted.filter((event) => event.action === "planning.programme.node_opened" && event.payload?.["key"] === "prog|B").length).toBe(1);
	});

	test("Given a predecessor has no registered member, then B stays blocked and names it.", async () => {
		const { loop, member, context, gate } = programme();
		loop("gb", "unstarted");
		member("gb", "B");
		await reconcileProgramme(context, "prog");
		expect((await gate("B"))?.state).toBe("blocked");
		const frontier = await programmeHeld(context, "prog", async () => true);
		expect(frontier.nodes.find((node) => node.nodeId === "B")?.waitingOn).toEqual(["A"]);
	});
});

describe(BASE, () => {
	async function baselined() {
		const p = programme();
		p.loop("ga", "started");
		p.member("ga", "A");
		const made = await p.w.h.create<{ digest: string }>(drafter, BASE, { programmeId: "prog", revision: 1 });
		if (!made.ok) throw new Error(made.error);
		const approved = await p.w.h.act(peer, BASE, "prog|1", "approve", { digest: made.record.data.digest });
		if (!approved.ok) throw new Error(approved.error);
		const status = async () => {
			const reply = await p.w.h.query(peer, BASE, "status", { programmeId: "prog" });
			return reply.ok ? reply.result : reply.error;
		};
		return { ...p, status };
	}

	test("Given a baselined programme, when an unfinished member is removed, then the programme shows change pending and is not reported landed.", async () => {
		const { w, member, status } = await baselined();
		await w.h.observe(member("ga", "A", "omp", true));
		expect((await w.h.features.get(BASE, "prog|1"))?.state).toBe("change_pending");
		expect(await status()).toMatchObject({ changePending: true, landed: false });
	});

	test("Given the remover approves its own change, then it is refused.", async () => {
		const { w, member } = await baselined();
		await w.h.observe(member("ga", "A", "omp", true));
		const next = await w.h.create<{ digest: string }>(drafter, BASE, { programmeId: "prog", revision: 2 });
		if (!next.ok) throw new Error(next.error);
		expect((await w.h.act(remover, BASE, "prog|2", "approve", { digest: next.record.data.digest })).ok).toBe(false);
		expect((await w.h.act(peer, BASE, "prog|2", "approve", { digest: next.record.data.digest })).ok).toBe(true);
		expect((await w.h.features.get(BASE, "prog|1"))?.state).toBe("superseded");
	});

	test("Given two changes race an approval, when the set no longer matches what was reviewed, then approval is refused.", async () => {
		const { w, loop, member } = await baselined();
		loop("gx", "started");
		member("gx", "B");
		const next = await w.h.create<{ digest: string }>(drafter, BASE, { programmeId: "prog", revision: 2 });
		if (!next.ok) throw new Error(next.error);
		loop("gy", "started");
		member("gy", "B");
		expect(await w.h.act(peer, BASE, "prog|2", "approve", { digest: next.record.data.digest })).toMatchObject({ ok: false, code: "dataplane.refused" });
	});
});

const TEMPLATE = "CF-PLANNING-10";
const LINEAGE = "CF-PLANNING-11";

async function templates() {
	const w = world([templateRevisions, templateInstantiations]);
	const source = (graphId: string, extra = false) => {
		w.setGraph(graphId, { nodes: { [`${graphId}/a`]: "completed", ...(extra ? { [`${graphId}/b`]: "completed" as const } : {}) } });
		for (const [index, node_id] of [`${graphId}/a`, ...(extra ? [`${graphId}/b`] : [])].entries()) {
			w.record("loop.transition", {
				graph_id: graphId,
				node_id,
				payload: { schema_version: "1", correlation_id: "run-1", idempotency_key: `${node_id.replace("/", ":")}:merged`, graph_id: graphId, node_id, phase: "execute", from_state: "PHASE_IN_REVIEW", to_state: "PHASE_MERGED", actor: "claude-code", evidence_refs: [], wall_ts: w.now().toISOString(), seq: index + 1 },
			});
		}
	};
	const publish = async (actor: typeof drafter, graphId: string) => {
		const reply = await w.h.query(actor, TEMPLATE, "digest", { sourceGraph: graphId });
		if (!reply.ok) throw new Error(reply.error);
		const { digest } = reply.result as { digest: string };
		const made = await w.h.create(actor, TEMPLATE, { name: "review", sourceGraph: graphId, repo: null, digest });
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	};
	const state = async (key: string) => (await w.h.features.get(TEMPLATE, key))?.state;
	source("src");
	const key = await publish(drafter, "src");
	const instantiate = (graphId: string, revision?: number) => w.h.create(drafter, LINEAGE, { graphId, name: "review", ...(revision === undefined ? {} : { revision }) });
	return { w, source, publish, state, key, instantiate };
}

describe(TEMPLATE, () => {
	test("Given a template owned by one surface, when another publishes the same name, then the old revision stays active until approved.", async () => {
		const { w, source, publish, state, key } = await templates();
		source("other", true);
		const next = await publish(peer, "other");
		expect([await state(key), await state(next)]).toEqual(["active", "proposed"]);
		expect((await w.h.act(peer, TEMPLATE, next, "activate", {})).ok).toBe(false);
		expect((await w.h.act(drafter, TEMPLATE, next, "activate", {})).ok).toBe(true);
		expect([await state(key), await state(next)]).toEqual(["superseded", "active"]);
	});

	test("Given a withdrawn revision, when instantiate names it, then it is refused.", async () => {
		const { w, key, instantiate } = await templates();
		await w.h.act(drafter, TEMPLATE, key, "withdraw", {});
		expect(await instantiate("loop-1", 1)).toMatchObject({ ok: false, code: "dataplane.refused" });
	});

	test("Given two publishes of identical content race, then one revision exists.", async () => {
		const { w, source, publish } = await templates();
		source("twin", true);
		const [a, b] = await Promise.all([publish(drafter, "twin"), publish(drafter, "twin")]);
		expect(a).toBe(b);
		expect((await w.h.features.list(TEMPLATE)).length).toBe(2);
	});
});

describe(LINEAGE, () => {
	test("Given three loops from one revision, when two land and one fails, then the scorecard reads two landed, one failed.", async () => {
		const { w, instantiate } = await templates();
		for (const [graphId, end] of [["l1", "completed"], ["l2", "completed"], ["l3", "canceled"]] as const) {
			await instantiate(graphId);
			const graph = w.graphs.get(graphId);
			if (graph !== undefined) for (const node of graph.nodes) node.state = end;
		}
		await w.h.sweep();
		const reply = await w.h.query(drafter, LINEAGE, "scorecard", { name: "review", revision: 1 });
		expect(reply.ok && reply.result).toMatchObject({ landed: 2, failed: 1, open: 0 });
	});

	test("Given the service dies between registration and lineage write, when the sweep runs, then one lineage record exists.", async () => {
		const { w, instantiate } = await templates();
		w.state.dieAfterRegister = true;
		expect((await instantiate("lost")).ok).toBe(false);
		await w.h.sweep();
		await w.h.sweep();
		expect((await w.h.features.list(LINEAGE)).map((record) => record.key)).toEqual(["lost"]);
	});

	test("Given a repeated instantiate of an existing graph id, then no second record is made.", async () => {
		const { w, instantiate } = await templates();
		await instantiate("twice");
		const again = await instantiate("twice");
		expect(again.ok && again.replayed).toBe(true);
		expect((await w.h.features.list(LINEAGE)).length).toBe(1);
	});
});
