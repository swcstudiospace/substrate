import { expect, test } from "bun:test";
import { OWNER, PLAN, REPO, REVIEWER, node, record, stateOf, world } from "./test-support.ts";

const F = "CF-ULTRATHINK-13";
const C = "CF-ULTRATHINK-14";
const finding = (reviewId: string) => ({ reviewId, findingKey: "null-deref", severity: "high", author: "omp", path: "src/a.ts", startLine: 3, endLine: 9, repo: REPO });

test("Given a dispute while a new review runs, When the same finding recurs, Then it joins the dispute instead of reopening.", async () => {
	const w = world();
	const first = record(await w.harness.create(REVIEWER, F, finding("r1")));
	record(await w.harness.act(OWNER, F, first.key, "dispute", { rebuttal: "the value is checked above" }));
	const recurred = await w.harness.create(REVIEWER, F, finding("r2"));
	expect(recurred.ok ? "" : recurred.error).toContain(first.key);
	expect((await w.harness.features.list(F)).map((entry) => entry.state)).toEqual(["disputed"]);
});

test("Given the judge is the author, When it rules, Then the ruling is refused.", async () => {
	const w = world();
	const first = record(await w.harness.create(REVIEWER, F, finding("r1")));
	record(await w.harness.act(OWNER, F, first.key, "dispute", { rebuttal: "the value is checked above" }));
	for (const ruling of ["uphold", "withdraw"]) expect((await w.harness.act(OWNER, F, first.key, ruling)).ok).toBe(false);
	expect(await stateOf(w.harness, F, first.key)).toBe("disputed");
});

const constraint = { planSessionId: PLAN, nodeId: "n1", sourceMemory: "mem-7", text: "never widen the public API", binding: true };

test("Given a binding constraint without approval, When the node reports success while breaching it, Then the node is not closed.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1"), w.leased("n2", "cursor")]);
	const attached = record(await w.harness.create(OWNER, C, constraint));
	w.report("ultrathink.node.report", { surface: "codex", node: "n1", payload: { success: true } });
	const verdict = w.report("ultrathink.constraint.verdict", { surface: "cursor", node: "n1", payload: { constraint: attached.key, held: false } });
	await w.harness.observe(verdict);
	expect(await stateOf(w.harness, C, attached.key)).toBe("violated");
	const closure = await w.harness.query(OWNER, C, "closure", { planSessionId: PLAN, nodeId: "n1" });
	expect(closure.ok && (closure.result as { closable: boolean }).closable).toBe(false);
});

test("a verdict from a surface taking no part in the plan counts for nothing", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const attached = record(await w.harness.create(OWNER, C, constraint));
	for (const held of [true, false]) {
		await w.harness.observe(w.report("ultrathink.constraint.verdict", { surface: "cursor", node: "n1", payload: { constraint: attached.key, held } }));
	}
	expect(await stateOf(w.harness, C, attached.key)).toBe("attached");
});

test("a lease on one node binds no constraint to another", async () => {
	const w = world();
	w.graph(PLAN, [node("n1"), w.leased("n2", "cursor")]);
	expect((await w.harness.create(REVIEWER, C, constraint)).ok).toBe(false);
	expect((await w.harness.create(REVIEWER, C, { ...constraint, nodeId: "n2" })).ok).toBe(true);
});

test("Given the same memory is recalled twice, When attached, Then one constraint exists.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	record(await w.harness.create(OWNER, C, constraint));
	const again = await w.harness.create(OWNER, C, constraint);
	expect(again.ok && again.replayed).toBe(true);
	expect(await w.harness.features.list(C)).toHaveLength(1);
});
