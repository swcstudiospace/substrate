import { expect, test } from "bun:test";
import { EXECUTOR, OPERATOR, OWNER, PLAN, node, record, stateOf, world } from "./test-support.ts";

const G = "CF-ULTRATHINK-02";
const C = "CF-ULTRATHINK-17";

async function held(w: ReturnType<typeof world>, wave: number, directiveSeq: number): Promise<string> {
	const gate = record(await w.harness.create(OWNER, G, { planSessionId: PLAN, wave, directiveSeq }));
	record(await w.harness.act(OWNER, G, gate.key, "hold"));
	record(await w.harness.act(OWNER, G, gate.key, "settle"));
	return gate.key;
}

async function dispatchable(w: ReturnType<typeof world>, nodeId: string): Promise<boolean> {
	const outcome = await w.harness.query(OWNER, G, "dispatch", { planSessionId: PLAN, nodeId });
	if (!outcome.ok) throw new Error(outcome.error);
	return (outcome.result as { allowed: boolean }).allowed;
}

test("Given a hold on wave 2 while wave 1 runs, When wave 1 completes, Then no wave 2 node is dispatched.", async () => {
	const w = world();
	const view = w.graph(PLAN, [w.leased("n1", "codex"), node("n2")], { edges: [["n2", "n1"]] });
	await held(w, 2, 1);
	const [first] = view.nodes;
	if (first !== undefined) Object.assign(first, { state: "completed", claimed_by: null, lease_expires_at: null });
	expect(await dispatchable(w, "n2")).toBe(false);
	expect(await dispatchable(w, "n1")).toBe(true);
});

test("Given a stale resume with a lower sequence, When it arrives after a newer hold, Then the gate stays held.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const older = await held(w, 1, 5);
	await held(w, 1, 7);
	expect((await w.harness.act(OWNER, G, older, "resume", { directiveSeq: 3 })).ok).toBe(false);
	expect(await stateOf(w.harness, G, older)).toBe("held");
	expect(await dispatchable(w, "n1")).toBe(false);
});

test("a resume releases no newer hold of another issuer, and no hold lands below a released sequence", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report("ultrathink.plan.delegate", { payload: { to: "codex" } });
	const mine = await held(w, 1, 1);
	const theirs = record(await w.harness.create(EXECUTOR, G, { planSessionId: PLAN, wave: 1, directiveSeq: 2 }));
	for (const name of ["hold", "settle"]) record(await w.harness.act(EXECUTOR, G, theirs.key, name));
	expect((await w.harness.act(OWNER, G, mine, "resume", { directiveSeq: 9 })).ok).toBe(false);
	record(await w.harness.act(OPERATOR, G, mine, "resume", { directiveSeq: 9 }));
	const late = record(await w.harness.create(OWNER, G, { planSessionId: PLAN, wave: 1, directiveSeq: 5 }));
	expect((await w.harness.act(OWNER, G, late.key, "hold")).ok).toBe(false);
});

for (const decision of ["keep", "restore"] as const) {
	test(`a compensation decided by ${decision} releases its own hold and no other`, async () => {
		const w = world();
		w.graph(PLAN, [node("n1", { state: "canceled" }), node("n2")], { edges: [["n2", "n1"]] });
		const manual = await held(w, 2, 1);
		const { key } = record(await w.harness.create(OWNER, C, { planSessionId: PLAN, wave: 1, planRevision: 1 }));
		record(await w.harness.act(OWNER, C, key, "plan"));
		record(await w.harness.act(OWNER, C, key, "propose", { steps: [] }));
		if (decision === "keep") record(await w.harness.act(OWNER, C, key, "keep"));
		else for (const name of ["approve", "restore"]) record(await w.harness.act(OWNER, C, key, name));
		const gates = await w.harness.features.list(G);
		expect(Object.fromEntries(gates.map((gate) => [gate.key, gate.state]))).toEqual({ [manual]: "held", [`${PLAN}|2|2`]: "released" });
		expect(await dispatchable(w, "n2")).toBe(false);
		record(await w.harness.act(OWNER, G, manual, "resume", { directiveSeq: 3 }));
		expect(await dispatchable(w, "n2")).toBe(true);
	});
}

test("Given a crash after the second compensating step, When resumed, Then steps one and two are not repeated.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1", { state: "completed" }), node("n2", { state: "canceled" })]);
	for (const effectId of ["e1", "e2", "e3"]) w.report("ultrathink.node.side_effect", { node: "n1", payload: { effectId, reversible: true } });
	const created = record(await w.harness.create(OWNER, C, { planSessionId: PLAN, wave: 1, planRevision: 1 }));
	record(await w.harness.act(OWNER, C, created.key, "plan"));
	record(await w.harness.act(OWNER, C, created.key, "propose", { steps: ["e1", "e2", "e3"].map((effectId) => ({ effectId, undo: `undo ${effectId}` })), irreversible: [] }));
	record(await w.harness.act(OWNER, C, created.key, "approve"));
	for (const effectId of ["e1", "e2"]) w.report("ultrathink.compensation.step", { payload: { compensation: created.key, effectId, ok: true } });
	const remaining = await w.harness.query(OWNER, C, "remaining", { key: created.key });
	expect(remaining.ok && (remaining.result as { steps: { effectId: string }[] }).steps.map((step) => step.effectId)).toEqual(["e3"]);
	expect((await w.harness.act(OWNER, C, created.key, "restore")).ok).toBe(false);
});

test("Given a sibling is still running, When a failure is detected, Then compensation waits for it.", async () => {
	const w = world();
	const view = w.graph(PLAN, [w.leased("n1", "codex"), node("n2", { state: "canceled" })]);
	const created = record(await w.harness.create(OWNER, C, { planSessionId: PLAN, wave: 1, planRevision: 1 }));
	await w.harness.sweep();
	expect(await stateOf(w.harness, C, created.key)).toBe("detected");
	const [sibling] = view.nodes;
	if (sibling !== undefined) Object.assign(sibling, { state: "completed", claimed_by: null, lease_expires_at: null });
	await w.harness.sweep();
	expect(await stateOf(w.harness, C, created.key)).toBe("planning");
});
