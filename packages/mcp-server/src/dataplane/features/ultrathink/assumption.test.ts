import { expect, test } from "bun:test";
import { OPERATOR, OWNER, PLAN, node, record, stateOf, world } from "./test-support.ts";

const A = "CF-ULTRATHINK-03";
const F = "CF-ULTRATHINK-18";
const assumption = { planSessionId: PLAN, questionId: "q1", defaultAnswer: "postgres", dependents: ["n1"] };

test("Given an assumed default with a finished dependent node, When the owner answers differently, Then an amendment naming that node is scheduled.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1", { state: "completed" })]);
	const created = record(await w.harness.create(OWNER, A, assumption));
	record(await w.harness.act(OWNER, A, created.key, "contradict", { answer: "sqlite" }));
	expect(await stateOf(w.harness, A, created.key)).toBe("rework_scheduled");
	const amendments = await w.harness.features.list<{ invalidatedNodes: string[] }>("CF-ULTRATHINK-01");
	expect(amendments.map((amendment) => amendment.data.invalidatedNodes)).toEqual([["n1"]]);
	// The completed node does not stop it: the owner's own answer is the override.
	expect(amendments.map((amendment) => amendment.state)).toEqual(["applied"]);
	await w.harness.sweep();
	expect(await stateOf(w.harness, A, created.key)).toBe("closed");
});

test("concurrent follow-ups take distinct sequence numbers", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const queued = await Promise.all(["m1", "m2", "m3"].map((id) => w.harness.create<{ seq: number }>(OWNER, F, followUp(id))));
	expect(queued.map((outcome) => record(outcome).data.seq).sort()).toEqual([1, 2, 3]);
});

test("Given two answers from two surfaces, When both arrive, Then the first committed one is kept and the second is reported late.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, A, assumption));
	record(await w.harness.act(OWNER, A, created.key, "confirm", { answer: "postgres" }));
	const late = await w.harness.act(OPERATOR, A, created.key, "contradict", { answer: "sqlite" });
	expect(late.ok ? null : late.code).toBe("dataplane.wrong-state");
	expect((await w.harness.features.get<{ answer: string }>(A, created.key))?.data.answer).toBe("postgres");
});

const followUp = (hostMessageId: string) => ({ planSessionId: PLAN, hostMessageId, hostSessionId: "s1", prompt: `also ${hostMessageId}` });

test("Given two follow-ups in one stage, When folded, Then they apply in sequence order.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const first = record(await w.harness.create(OWNER, F, followUp("m1")));
	const second = record(await w.harness.create(OWNER, F, followUp("m2")));
	w.advance(1);
	w.report("ultrathink.stage.boundary");
	for (const key of [first.key, second.key]) record(await w.harness.act(OWNER, F, key, "classify", { effect: "amend", hostSessionId: "s1" }));
	expect((await w.harness.act(OWNER, F, second.key, "fold")).ok).toBe(false);
	record(await w.harness.act(OWNER, F, first.key, "fold"));
	record(await w.harness.act(OWNER, F, second.key, "fold"));
});

test("Given a redelivered hook call, When queued, Then one record exists.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	record(await w.harness.create(OWNER, F, followUp("m1")));
	const again = await w.harness.create(OWNER, F, followUp("m1"));
	expect(again.ok && again.replayed).toBe(true);
	expect(await w.harness.features.list(F)).toHaveLength(1);
});
