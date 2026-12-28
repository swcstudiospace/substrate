import { expect, test } from "bun:test";
import { OPERATOR, OWNER, PLAN, node, record, stateOf, world } from "./test-support.ts";

const P = "CF-ULTRATHINK-04";
const C = "CF-ULTRATHINK-05";
const item = { planSessionId: PLAN, stage: "uplift", attempt: 1 };

test("Given a claimant whose lease expired, When it submits late with the old fence, Then the answer is refused.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, P, item));
	record(await w.harness.act(OWNER, P, created.key, "claim", { leaseSeconds: 10 }));
	w.advance(20);
	const late = await w.harness.act(OWNER, P, created.key, "answer", { fence: 1, answer: "done" });
	expect(late.ok ? null : late.code).toBe("dataplane.refused");
});

test("Given a retried submit of an accepted answer, When it arrives, Then the same receipt is returned.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, P, item));
	record(await w.harness.act(OWNER, P, created.key, "claim", { leaseSeconds: 60 }));
	const first = record(await w.harness.act<{ receipt: string }>(OWNER, P, created.key, "answer", { fence: 1, answer: "done" }));
	const retried = await w.harness.act<{ receipt: string }>(OWNER, P, created.key, "answer", { fence: 1, answer: "done" });
	expect(retried.ok && retried.replayed).toBe(true);
	expect(record(retried).data.receipt).toBe(first.data.receipt);
});

const ceiling = { planSessionId: PLAN, stage: "got", epoch: 1, spentTokens: 80_000, requestedTokens: 20_000, deadlineSeconds: 600 };

async function granted(w: ReturnType<typeof world>, key: string): Promise<number> {
	const outcome = await w.harness.query(OWNER, C, "grant", { key });
	if (!outcome.ok) throw new Error(outcome.error);
	return (outcome.result as { tokens: number }).tokens;
}

test("Given a grant of 20k tokens, When the stage resumes twice after a crash, Then the grant is applied once.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report("ultrathink.budget.daily", { payload: { remaining: 50_000 } });
	const created = record(await w.harness.create(OWNER, C, ceiling));
	record(await w.harness.act(OPERATOR, C, created.key, "grant", { tokens: 20_000 }));
	expect(await granted(w, created.key)).toBe(20_000);
	w.report("ultrathink.stage.usage", { payload: { request: created.key } });
	record(await w.harness.act(OWNER, C, created.key, "consume"));
	const again = await w.harness.act(OWNER, C, created.key, "consume");
	expect(again.ok && again.replayed).toBe(true);
	expect(await granted(w, created.key)).toBe(20_000);
	expect(await w.harness.features.list(C)).toHaveLength(1);
});

test("grants of different plans draw on one daily remainder", async () => {
	const w = world();
	const other = "ut-other-0000000b";
	w.graph(PLAN, [node("n1")]);
	w.graph(other, [node("n1")]);
	for (const graph of [PLAN, other]) w.report("ultrathink.budget.daily", { graph, payload: { remaining: 30_000 } });
	const first = record(await w.harness.create(OWNER, C, ceiling));
	const second = record(await w.harness.create(OWNER, C, { ...ceiling, planSessionId: other }));
	const grants = await Promise.all([first, second].map(({ key }) => w.harness.act(OPERATOR, C, key, "grant", { tokens: 20_000 })));
	expect(grants.filter((grant) => grant.ok)).toHaveLength(1);
});

test("Given no answer by the deadline, When the request expires, Then nothing further is spent.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report("ultrathink.budget.daily", { payload: { remaining: 50_000 } });
	const created = record(await w.harness.create(OWNER, C, ceiling));
	w.advance(601);
	await w.harness.sweep();
	expect(await stateOf(w.harness, C, created.key)).toBe("expired");
	expect((await w.harness.act(OPERATOR, C, created.key, "grant", { tokens: 100 })).ok).toBe(false);
	expect(await granted(w, created.key)).toBe(0);
});
