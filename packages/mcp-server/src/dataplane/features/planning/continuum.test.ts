import { describe, expect, test } from "bun:test";
import { makeEdge, makeGraph, makeNode } from "../../../graph-model/canonical.ts";
import type { GraphDocument, ModelEdge, ModelNode } from "../../../graph-model/types.ts";
import { HtilBus } from "../../../loop-htil-bus.ts";
import { divergenceCases } from "./divergence.ts";
import { graphDocuments } from "./documents.ts";
import { gateQuestions } from "./gates.ts";
import { agent, operator, world } from "./testkit.ts";

const DIVERGE = "CF-PLANNING-15";
const GATE = "CF-PLANNING-16";
const DOCS = "CF-PLANNING-17";
const human = operator("cursor");
const writer = agent("claude-code");

async function diverged(repairWorks = true) {
	const w = world([divergenceCases]);
	w.setGraph("g", { nodes: { n: "started" } });
	w.state.repairWorks = repairWorks;
	w.state.continuum.set("g", [{ node_id: "n", state: "active", node_seq: 1, ledger: "diverged" }]);
	const sync = () => w.h.observe(w.record("continuum.diverged", { graph_id: "g", writer: "server" }));
	await sync();
	const state = async () => (await w.h.features.get(DIVERGE, "g|n"))?.state;
	const approve = async () => {
		await w.h.act(human, DIVERGE, "g|n", "take");
		return w.h.act(human, DIVERGE, "g|n", "repair", { method: "supplement", note: "append the head" });
	};
	return { w, sync, state, approve };
}

describe(DIVERGE, () => {
	test("Given an extra Databend row, when the node syncs, then one case opens even after restarts.", async () => {
		const { w, sync } = await diverged();
		await sync();
		await w.h.sweep();
		expect((await w.h.features.list(DIVERGE)).length).toBe(1);
		expect(w.h.emitted.filter((event) => event.action === "planning.divergence.opened").length).toBe(1);
	});

	test("Given an approved repair, when the next report agrees, then the case resolves.", async () => {
		const { approve, state } = await diverged();
		await approve();
		expect(await state()).toBe("resolved");
	});

	test("Given the repair fails midway, then the case returns to review with the store unchanged or only appended to.", async () => {
		const { approve, state, w } = await diverged(false);
		await approve();
		expect(await state()).toBe("under_review");
		expect(w.state.repairs).toEqual(["g/n"]);
	});
});

function gated() {
	const w = world([gateQuestions]);
	w.setGraph("g", { nodes: { n: "started" } });
	let seq = 0;
	const transition = (to: string) => {
		seq += 1;
		w.advance(1);
		return w.record("loop.transition", {
			graph_id: "g",
			node_id: "n",
			payload: { idempotency_key: `t-${seq}`, graph_id: "g", node_id: "n", from_state: "executing", to_state: to, actor: "claude-code", wall_ts: w.now().toISOString(), evidence_refs: [], seq },
		});
	};
	const questions = () => w.h.features.list<{ questionId: string }>(GATE);
	const answer = async () => {
		const [record] = await questions();
		await new HtilBus(w.driver).answer({ question_id: record?.data.questionId ?? "", answer: "approve", answered_by: "cursor" });
		await w.h.observe(w.record("loop.htil.answer", { graph_id: "g", node_id: "n", writer: "server" }));
	};
	return { w, transition, questions, answer };
}

describe(GATE, () => {
	test("Given a node enters gated, when observed, then exactly one question naming the node is pending for the operator.", async () => {
		const { w, transition, questions } = gated();
		await w.h.observe(transition("human_needed"));
		expect((await questions()).map((record) => record.state)).toEqual(["asked"]);
		const open = await w.driver.listQuestions();
		expect(open.map((item) => [item.node_id, item.status])).toEqual([["n", "open"]]);
	});

	test("Given the node is replayed, then no duplicate question is raised.", async () => {
		const { w, transition, questions } = gated();
		const event = transition("human_needed");
		await w.h.observe(event);
		await w.h.observe(event);
		await w.h.sweep();
		expect((await questions()).length).toBe(1);
		expect((await w.driver.listQuestions()).length).toBe(1);
	});

	test("Given an answer arrives after the node left the gate, then the record is obsolete and nothing is approved.", async () => {
		const { w, transition, questions, answer } = gated();
		await w.h.observe(transition("human_needed"));
		transition("executing");
		await answer();
		expect((await questions()).map((record) => record.state)).toEqual(["obsolete"]);
	});
});

const root = makeNode({ kind: "root", payload: { goal: "ship" } });
const step = (text: string): ModelNode => makeNode({ kind: "step", payload: { text } });
const link = (src: ModelNode, dst: ModelNode): ModelEdge => makeEdge({ kind: "depends_on", src: src.id, dst: dst.id });
const plan = (nodes: ModelNode[], edges: ModelEdge[], meta?: Record<string, string>): GraphDocument =>
	makeGraph({ graphId: "g", producer: { name: "test", version: "1" }, nodes: [root, ...nodes], edges, ...(meta === undefined ? {} : { meta }) });

function documents() {
	const w = world([graphDocuments]);
	w.setGraph("g", { nodes: { n: "started" } });
	const submit = (document: GraphDocument) => w.h.create<{ errors: { code: string; message: string }[] }>(writer, DOCS, { graphId: "g", document });
	return { w, submit };
}

describe(DOCS, () => {
	test("Given two revisions of a plan, when diffed, then added, removed and changed node ids are returned.", async () => {
		const { w, submit } = documents();
		const kept = step("kept");
		const gone = step("gone");
		const fresh = step("fresh");
		const rated = makeNode({ kind: "step", payload: { text: "kept" }, provenance: { origin: "lightrag" } });
		await submit(plan([kept, gone], []));
		await submit(plan([rated, fresh], []));
		const reply = await w.h.query(writer, DOCS, "diff", { graphId: "g", from: 1, to: 2 });
		expect(reply.ok && reply.result).toMatchObject({ added: [fresh.id], removed: [gone.id], changed: [kept.id] });
	});

	test("Given a document with a dependency cycle, when submitted, then it is invalid and names the cycle.", async () => {
		const { w, submit } = documents();
		const a = step("a");
		const b = step("b");
		const made = await submit(plan([a, b], [link(a, b), link(b, a)]));
		if (!made.ok) throw new Error(made.error);
		const record = await w.h.features.get<{ errors: { code: string; message: string }[] }>(DOCS, made.record.key);
		expect(record?.state).toBe("invalid");
		expect(record?.data.errors.find((error) => error.code === "cycle")?.message).toContain(a.id);
	});

	test("Given two identical documents differing only in meta are submitted at once, then one revision exists.", async () => {
		const { w, submit } = documents();
		await Promise.all([submit(plan([step("a")], [], { run: "1" })), submit(plan([step("a")], [], { run: "2" }))]);
		expect((await w.h.features.list(DOCS)).length).toBe(1);
	});
});
