import { expect, test } from "bun:test";
import { EXECUTOR, OWNER, PLAN, node, record, stateOf, world } from "./test-support.ts";

const S = "CF-ULTRATHINK-08";
const D = "CF-ULTRATHINK-10";
const spec = (text: string) => ({ planSessionId: PLAN, spec: text, executors: ["codex"] });

test("Given an executor finishes against revision 2 after revision 3, When it reports, Then the result is marked stale.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	record(await w.harness.create(OWNER, S, spec("<spec>one</spec>")));
	const second = record(await w.harness.create<{ specDigest: string }>(OWNER, S, spec("<spec>two</spec>")));
	const third = record(await w.harness.create(OWNER, S, spec("<spec>three</spec>")));
	const report = w.report("ultrathink.spec.report", { surface: "codex", payload: { specDigest: second.data.specDigest } });
	await w.harness.observe(report);
	expect(await stateOf(w.harness, S, third.key)).toBe("stale");
	const check = await w.harness.query(EXECUTOR, S, "check", { planSessionId: PLAN, specDigest: second.data.specDigest });
	expect(check.ok && (check.result as { status: string }).status).toBe("stale");
});

test("Given the same spec bytes are republished, When stored, Then no new revision appears.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	record(await w.harness.create(OWNER, S, spec("<spec/>")));
	const again = await w.harness.create(OWNER, S, spec("<spec/>"));
	expect(again.ok && again.replayed).toBe(true);
	expect(await w.harness.features.list(S)).toHaveLength(1);
});

const BASE = "aaaaaaa";
const HEAD = "bbbbbbb";
const NEXT = "ccccccc";

function renamed(w: ReturnType<typeof world>, headCommit: string): void {
	w.report("ultrathink.repo.diff", { payload: { baseCommit: BASE, headCommit, paths: ["src/new.ts"], renamedFrom: ["src/old.ts"] } });
}

async function blocked(w: ReturnType<typeof world>): Promise<boolean> {
	const outcome = await w.harness.query(EXECUTOR, D, "node", { planSessionId: PLAN, nodeId: "n2", headCommit: HEAD });
	if (!outcome.ok) throw new Error(outcome.error);
	return (outcome.result as { blocked: boolean }).blocked;
}

test("Given a rename of a cited file, When the plan resumes, Then dependent nodes are blocked until revalidated.", async () => {
	const w = world();
	w.graph(PLAN, [node("n2")]);
	w.report("ultrathink.plan.paths", { node: "n2", payload: { paths: ["src/old.ts"] } });
	renamed(w, HEAD);
	const created = record(await w.harness.create(OWNER, D, { planSessionId: PLAN, baseCommit: BASE, headCommit: HEAD }));
	expect(await blocked(w)).toBe(true);
	record(await w.harness.act(OWNER, D, created.key, "claim"));
	expect(await blocked(w)).toBe(true);
	w.report("ultrathink.drift.verdict", { payload: { drift: created.key, headCommit: HEAD, interfacesChanged: false } });
	record(await w.harness.act(OWNER, D, created.key, "accept"));
	expect(await blocked(w)).toBe(false);
});

async function invalidated(w: ReturnType<typeof world>): Promise<void> {
	w.report("ultrathink.plan.paths", { node: "n2", payload: { paths: ["src/old.ts"] } });
	renamed(w, HEAD);
	const { key } = record(await w.harness.create(OWNER, D, { planSessionId: PLAN, baseCommit: BASE, headCommit: HEAD }));
	record(await w.harness.act(OWNER, D, key, "claim"));
	w.report("ultrathink.drift.verdict", { payload: { drift: key, headCommit: HEAD, interfacesChanged: true } });
	record(await w.harness.act(OWNER, D, key, "invalidate"));
}

test("an invalidated node is unblocked once its rework amendment applies", async () => {
	const w = world();
	w.graph(PLAN, [w.leased("n2", "codex")]);
	await invalidated(w);
	expect(await blocked(w)).toBe(true);
	const [amendment] = await w.harness.features.list("CF-ULTRATHINK-01");
	await w.harness.observe(w.report("ultrathink.plan.amend.ack", { surface: "codex", payload: { amendment: amendment?.key } }));
	expect(await blocked(w)).toBe(false);
});

test("a drift amendment over completed work waits for the owner's override, not a delegate's", async () => {
	const w = world();
	w.graph(PLAN, [node("n2", { state: "completed" })]);
	w.report("ultrathink.plan.delegate", { payload: { to: "codex" } });
	await invalidated(w);
	const [amendment] = await w.harness.features.list("CF-ULTRATHINK-01");
	const key = amendment?.key ?? "";
	expect(amendment?.state).toBe("proposed");
	expect((await w.harness.act(EXECUTOR, "CF-ULTRATHINK-01", key, "override")).ok).toBe(false);
	record(await w.harness.act(OWNER, "CF-ULTRATHINK-01", key, "override"));
	expect(await stateOf(w.harness, "CF-ULTRATHINK-01", key)).toBe("applied");
	expect(await blocked(w)).toBe(false);
});

test("Given HEAD moves again during revalidation, When the verdict lands, Then it applies only to the commit it checked.", async () => {
	const w = world();
	w.graph(PLAN, [node("n2")]);
	w.report("ultrathink.plan.paths", { node: "n2", payload: { paths: ["src/old.ts"] } });
	renamed(w, HEAD);
	const first = record(await w.harness.create(OWNER, D, { planSessionId: PLAN, baseCommit: BASE, headCommit: HEAD }));
	record(await w.harness.act(OWNER, D, first.key, "claim"));
	renamed(w, NEXT);
	const second = record(await w.harness.create(OWNER, D, { planSessionId: PLAN, baseCommit: BASE, headCommit: NEXT }));
	record(await w.harness.act(OWNER, D, second.key, "claim"));
	w.report("ultrathink.drift.verdict", { payload: { drift: first.key, headCommit: HEAD, interfacesChanged: false } });
	record(await w.harness.act(OWNER, D, first.key, "accept"));
	expect((await w.harness.act(OWNER, D, second.key, "accept")).ok).toBe(false);
	expect(await stateOf(w.harness, D, second.key)).toBe("revalidating");
});
