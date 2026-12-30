import { expect, test } from "bun:test";
import type { ExpiredData } from "./questions.ts";
import { claude, codex, node, operator, stateOf, world } from "./testkit.ts";

const D = "CF-GOVERNANCE-05";
const E = "CF-GOVERNANCE-06";
const asker = (graph: string, id: string) => ({ project: "p", graph_id: graph, node_id: "n1", question_id: id, asked_at: new Date(0).toISOString() });
const delivered = (w: ReturnType<typeof world>) => w.ledger.filter((event) => event.payload["delivery"] !== undefined);

test("Given three graphs asked one shape, when it is answered, then each graph gets one delivery carrying the answer.", async () => {
	const w = world();
	await w.ask({ question_id: "q1", askers: [asker("g1", "q1"), asker("g2", "q2"), asker("g3", "q3")] });
	await w.answer("q1", "yes", "codex");
	await w.harness.sweep();
	await w.harness.sweep();
	expect(delivered(w).map((event) => `${event.graph_id}:${String(event.payload["answer"])}`).sort()).toEqual(["g1:yes", "g2:yes", "g3:yes"]);
});

test("Given the answer row was saved but its event emit failed, when swept, then the delivery is emitted without answering again.", async () => {
	const w = world();
	await w.ask({ question_id: "q1" });
	await w.answer("q1", "yes", "codex");
	const before = await w.bus.getQuestion("q1");
	w.faults.emit = true;
	await w.harness.sweep();
	expect(await stateOf(w, D, "q1|g1|q1")).toBe("owed");
	w.faults.emit = false;
	await w.harness.sweep();
	expect(await stateOf(w, D, "q1|g1|q1")).toBe("delivered");
	expect(delivered(w)).toHaveLength(1);
	expect(await w.bus.getQuestion("q1")).toEqual(before);
});

test("a delivery record carries the asking graph's repository", async () => {
	const w = world();
	w.setGraph("g1", [node("g1", "n1")], { repo: "acme/app" });
	await w.ask({ question_id: "q1" });
	await w.answer("q1", "yes", "codex");
	await w.harness.sweep();
	expect((await w.harness.features.get(D, "q1|g1|q1"))?.repo).toBe("acme/app");
});

test("Given an asker attaches while the answer is being written, then it receives a delivery or a refusal, never silence.", async () => {
	const w = world();
	await w.ask({ question_id: "q1" });
	await w.answer("q1", "yes", "codex");
	await w.harness.sweep();
	const row = await w.bus.getQuestion("q1");
	if (row !== null) await w.bus.updateQuestion({ ...row, askers: [...row.askers, asker("g2", "q2")] });
	await w.harness.sweep();
	expect(await stateOf(w, D, "q1|g2|q2")).toBe("delivered");
});

async function expiredQuestion(defaultAnswer: string | null = null) {
	const w = world();
	w.setGraph("g1", [node("g1", "n1", { claimed_by: codex.surface })]);
	w.setGraph("g2", [node("g2", "n1", { claimed_by: claude.surface })]);
	await w.ask({ question_id: "q1", status: "expired", expired_at: w.now().toISOString(), default_answer: defaultAnswer, askers: [asker("g1", "q1"), asker("g2", "q2")] });
	await w.harness.sweep();
	return w;
}

test("Given a blocking question expires, when swept, then one orphaned record lists every asker.", async () => {
	const w = await expiredQuestion();
	await w.harness.sweep();
	const records = await w.harness.features.list<ExpiredData>(E);
	expect(records).toHaveLength(1);
	expect(records[0]?.state).toBe("orphaned");
	expect(records[0]?.data.askers).toHaveLength(2);
});

test("Given two askers claim at once, then one holds it and the other is refused.", async () => {
	const w = await expiredQuestion();
	const results = await Promise.all([w.harness.act(codex, E, "q1", "claim", {}), w.harness.act(claude, E, "q1", "claim", {})]);
	expect(results.filter((result) => result.ok)).toHaveLength(1);
});

test("Given the question has no default, when an operator tries to accept the default, then it is refused.", async () => {
	const w = await expiredQuestion();
	await w.harness.act(operator, E, "q1", "claim", {});
	expect(await w.harness.act(operator, E, "q1", "default", { reason: "go" })).toMatchObject({ ok: false, code: "dataplane.refused" });
});
