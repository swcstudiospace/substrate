import { expect, test } from "bun:test";
import { EXECUTOR, OWNER, PLAN, node, record, stateOf, world } from "./test-support.ts";

const A = "CF-ULTRATHINK-01";
const amend = (clientKey: string, baseRevision: number, invalidates: string[] = []) => ({ planSessionId: PLAN, clientKey, baseRevision, invalidates, reason: "requirement changed" });

test("Given two amendments on revision 4, When both apply, Then one becomes revision 5 and the other is superseded.", async () => {
	const w = world();
	w.graph(PLAN, [w.leased("n1", "codex")]);
	w.report("ultrathink.plan.revision", { payload: { revision: 4 } });
	for (const key of ["a", "b"]) {
		const created = record(await w.harness.create(OWNER, A, amend(key, 4, ["n1"])));
		record(await w.harness.act(OWNER, A, created.key, "submit"));
		w.report("ultrathink.plan.amend.ack", { surface: "codex", payload: { amendment: created.key } });
	}
	const applied = record(await w.harness.act<{ revision: number }>(EXECUTOR, A, `${PLAN}|a`, "apply"));
	expect(applied.data.revision).toBe(5);
	expect((await w.harness.act(EXECUTOR, A, `${PLAN}|b`, "apply")).ok).toBe(false);
	expect(await stateOf(w.harness, A, `${PLAN}|b`)).toBe("superseded");
});

test("Given an executor dies before acknowledging, When its lease expires, Then its node is released and the amendment can apply.", async () => {
	const w = world();
	const view = w.graph(PLAN, [w.leased("n1", "codex", 60)]);
	const created = record(await w.harness.create(OWNER, A, amend("a", 1, ["n1"])));
	record(await w.harness.act(OWNER, A, created.key, "submit"));
	expect(await stateOf(w.harness, A, created.key)).toBe("awaiting_ack");
	w.advance(120);
	await w.harness.sweep();
	expect(view.nodes[0]?.claimed_by).toBeNull();
	expect(await stateOf(w.harness, A, created.key)).toBe("applied");
});

test("Given a crash after commit, When the same key is replayed, Then no second revision is created.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, A, amend("a", 1)));
	record(await w.harness.act(OWNER, A, created.key, "submit"));
	const replay = await w.harness.create(OWNER, A, amend("a", 1));
	expect(replay.ok && replay.replayed).toBe(true);
	await w.harness.act(OWNER, A, created.key, "apply");
	await w.harness.sweep();
	expect(w.claims.size).toBe(1);
	const next = record(await w.harness.create(OWNER, A, amend("b", 2)));
	record(await w.harness.act(OWNER, A, next.key, "submit"));
});
