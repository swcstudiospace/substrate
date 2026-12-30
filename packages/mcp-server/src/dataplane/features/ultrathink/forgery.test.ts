/** Ledger events are the caller's words: each guard believes only the writer the server stamped. */
import { expect, test } from "bun:test";
import { receiptId } from "../../contracts.ts";
import { digest } from "./shared.ts";
import { EXECUTOR, OPERATOR, OWNER, PLAN, REPO, REVIEWER, node, record, stateOf, world } from "./test-support.ts";

/** `codex` appending an event that names `omp`, the plan owner, as its surface. */
const FORGED = { surface: "omp", writer: "codex" } as const;

test("a delegation the owner did not write grants nothing", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report("ultrathink.plan.delegate", { ...FORGED, payload: { to: "codex" } });
	const gate = { planSessionId: PLAN, wave: 1, directiveSeq: 1 };
	expect((await w.harness.create(EXECUTOR, "CF-ULTRATHINK-02", gate)).ok).toBe(false);
	w.report("ultrathink.plan.delegate", { payload: { to: "codex" } });
	expect((await w.harness.create(EXECUTOR, "CF-ULTRATHINK-02", gate)).ok).toBe(true);
});

test("a delegate decides nothing reserved to the plan owner", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report("ultrathink.plan.delegate", { payload: { to: "codex" } });
	const constraint = record(await w.harness.create(OWNER, "CF-ULTRATHINK-14", { planSessionId: PLAN, nodeId: "n1", sourceMemory: "mem-1", text: "t", binding: true }));
	record(await w.harness.act(OWNER, "CF-ULTRATHINK-14", constraint.key, "request_override", { why: "w" }));
	expect((await w.harness.act(EXECUTOR, "CF-ULTRATHINK-14", constraint.key, "approve")).ok).toBe(false);
	expect((await w.harness.create(EXECUTOR, "CF-ULTRATHINK-12", { planSessionId: PLAN, fence: 1, fromHost: "a" })).ok).toBe(false);
	const offer = record(await w.harness.create(OWNER, "CF-ULTRATHINK-12", { planSessionId: PLAN, fence: 1, fromHost: "a" }));
	expect((await w.harness.act(EXECUTOR, "CF-ULTRATHINK-12", offer.key, "accept", { host: "b" })).ok).toBe(false);
	record(await w.harness.act(OPERATOR, "CF-ULTRATHINK-14", constraint.key, "approve"));
});

test("a graph with no surface has no owner: an unstamped delegation grants nothing", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]).surface = null;
	w.report("ultrathink.plan.delegate", { writer: null, payload: { to: "codex" } });
	expect((await w.harness.create(EXECUTOR, "CF-ULTRATHINK-02", { planSessionId: PLAN, wave: 1, directiveSeq: 1 })).ok).toBe(false);
});

test("an erasure starts only on another operator's approval and believes no forged confirmation", async () => {
	const E = "CF-ULTRATHINK-16";
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const { key } = record(await w.harness.create(OWNER, E, { planSessionId: PLAN, surfaces: ["memory", "local"], memoryEntryIds: ["mem-1"] }));
	w.report("ultrathink.erasure.second_approval", { surface: "cursor", payload: { erasure: key } });
	record(await w.harness.act(OWNER, E, key, "approve"));
	expect((await w.harness.act(OWNER, E, key, "start")).ok).toBe(false);
	expect((await w.harness.act({ ...OWNER, isOperator: true }, E, key, "start")).ok).toBe(false);
	expect(w.forgotten).toEqual([]);
	w.report("ultrathink.erasure.surface_confirmed", { surface: "substrate", writer: "codex", payload: { erasure: key, surface: "local" } });
	record(await w.harness.act(OPERATOR, E, key, "start"));
	expect((await w.harness.act(OWNER, E, key, "complete")).ok).toBe(false);
	await w.harness.sweep();
	expect(await stateOf(w.harness, E, key)).toBe("erasing");
});

test("a failure from a surface not holding the node opens no compensation, and the owner resumes a server hold", async () => {
	const C = "CF-ULTRATHINK-17";
	const w = world();
	w.graph(PLAN, [w.leased("n1", "codex"), node("n2")], { edges: [["n2", "n1"]] });
	const failure = { planSessionId: PLAN, wave: 1, planRevision: 1 };
	w.report("ultrathink.node.failed", { node: "n1", surface: "codex", writer: "cursor" });
	expect((await w.harness.create(OWNER, C, failure)).ok).toBe(false);
	w.report("ultrathink.node.failed", { node: "n1", surface: "codex" });
	expect((await w.harness.create(REVIEWER, C, failure)).ok).toBe(false);
	record(await w.harness.create(OWNER, C, failure));
	const [gate] = await w.harness.features.list<{ issuedBy: string }>("CF-ULTRATHINK-02");
	expect(gate?.data.issuedBy).toBe(OWNER.surface);
});

test("a surface outside the plan binds no criterion or constraint to it", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	w.report(null, { surface: "cursor" });
	const criterion = { planSessionId: PLAN, criterion: "c", nodeId: "n1" };
	const constraint = { planSessionId: PLAN, nodeId: "n1", sourceMemory: "mem-1", text: "t", binding: true };
	expect((await w.harness.create(REVIEWER, "CF-ULTRATHINK-15", criterion)).ok).toBe(false);
	expect((await w.harness.create(REVIEWER, "CF-ULTRATHINK-14", constraint)).ok).toBe(false);
});

test("an amendment waits for the holder's own acknowledgement", async () => {
	const A = "CF-ULTRATHINK-01";
	const w = world();
	w.graph(PLAN, [w.leased("n1", "codex")]);
	const { key } = record(await w.harness.create(OWNER, A, { planSessionId: PLAN, clientKey: "a", baseRevision: 1, invalidates: ["n1"], reason: "r" }));
	record(await w.harness.act(OWNER, A, key, "submit"));
	w.report("ultrathink.plan.amend.ack", { surface: "codex", writer: "cursor", payload: { amendment: key } });
	expect((await w.harness.act(OWNER, A, key, "apply")).ok).toBe(false);
});

test("a wave is released and compensated only on its executors' reports", async () => {
	const G = "CF-ULTRATHINK-02";
	const C = "CF-ULTRATHINK-17";
	const w = world();
	w.graph(PLAN, [node("n1", { state: "canceled" })]);
	const gate = record(await w.harness.create(OWNER, G, { planSessionId: PLAN, wave: 1, directiveSeq: 1 }));
	for (const name of ["hold", "settle"]) record(await w.harness.act(OWNER, G, gate.key, name));
	record(await w.harness.act(OWNER, G, gate.key, "redirect", { instruction: "stop" }));
	w.report("ultrathink.wave.ack", { ...FORGED, payload: { gate: gate.key, instructionDigest: digest("stop") } });
	expect((await w.harness.act(OWNER, G, gate.key, "acknowledge")).ok).toBe(false);
	w.report("ultrathink.node.side_effect", { node: "n1", payload: { effectId: "e1", reversible: true } });
	const { key } = record(await w.harness.create(OWNER, C, { planSessionId: PLAN, wave: 1, planRevision: 1 }));
	record(await w.harness.act(OWNER, C, key, "plan"));
	record(await w.harness.act(OWNER, C, key, "propose", { steps: [{ effectId: "e1", undo: "u" }] }));
	record(await w.harness.act(OWNER, C, key, "approve"));
	w.report("ultrathink.compensation.step", { ...FORGED, payload: { compensation: key, effectId: "e1", ok: true } });
	expect((await w.harness.act(OWNER, C, key, "restore")).ok).toBe(false);
});

test("another owner's consent to an overlap cannot be forged", async () => {
	const O = "CF-ULTRATHINK-06";
	const OTHER = "ut-other-0000000b";
	const w = world();
	w.graph(PLAN, [w.leased("n1", "omp")]);
	w.graph(OTHER, [w.leased("n1", "codex")], { surface: "codex" });
	for (const [graph, surface] of [[PLAN, "omp"], [OTHER, "codex"]] as const) {
		await w.harness.observe(w.report("ultrathink.plan.paths", { graph, surface, repo: REPO, payload: { paths: ["src/a.ts"] } }));
	}
	const [overlap] = await w.harness.features.list(O);
	const key = overlap?.key ?? "";
	w.report("ultrathink.overlap.accept", { graph: OTHER, surface: "codex", writer: "omp", payload: { overlap: key, first: PLAN } });
	expect((await w.harness.act(OWNER, O, key, "sequence", { first: PLAN })).ok).toBe(false);
});

test("spec acknowledgements, drift verdicts and contest proposers are the writer's own", async () => {
	const w = world();
	w.graph(PLAN, [node("n2")]);
	const spec = record(await w.harness.create<{ specDigest: string }>(OWNER, "CF-ULTRATHINK-08", { planSessionId: PLAN, spec: "s", executors: ["codex"] }));
	w.report("ultrathink.spec.ack", { surface: "codex", writer: "cursor", payload: { specDigest: spec.data.specDigest } });
	expect((await w.harness.act(OWNER, "CF-ULTRATHINK-08", spec.key, "acknowledge")).ok).toBe(false);

	w.report("ultrathink.plan.paths", { node: "n2", payload: { paths: ["src/a.ts"] } });
	w.report("ultrathink.repo.diff", { payload: { baseCommit: "aaaaaaa", headCommit: "bbbbbbb", paths: ["src/a.ts"] } });
	const drift = record(await w.harness.create(OWNER, "CF-ULTRATHINK-10", { planSessionId: PLAN, baseCommit: "aaaaaaa", headCommit: "bbbbbbb" }));
	record(await w.harness.act(OWNER, "CF-ULTRATHINK-10", drift.key, "claim"));
	w.report("ultrathink.drift.verdict", { ...FORGED, payload: { drift: drift.key, headCommit: "bbbbbbb", interfacesChanged: false } });
	expect((await w.harness.act(OWNER, "CF-ULTRATHINK-10", drift.key, "accept")).ok).toBe(false);

	const contest = record(await w.harness.create(OWNER, "CF-ULTRATHINK-07", { planSessionId: PLAN, ordinal: 1, rubric: "r", deadlineSeconds: 60 }));
	for (const engine of ["e1", "e2"]) {
		w.report("ultrathink.contest.candidate", { surface: "codex", writer: "cursor", payload: { contest: contest.key, engine, planDigest: engine } });
	}
	w.advance(61);
	expect((await w.harness.act(REVIEWER, "CF-ULTRATHINK-07", contest.key, "judge")).ok).toBe(false);
});

test("an executor cannot pass its verdict or a fix off as another surface's", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const constraint = record(await w.harness.create(OWNER, "CF-ULTRATHINK-14", { planSessionId: PLAN, nodeId: "n1", sourceMemory: "mem-1", text: "t", binding: true }));
	w.report("ultrathink.node.report", { surface: "codex", node: "n1" });
	w.report("ultrathink.constraint.verdict", { surface: "cursor", writer: "codex", node: "n1", payload: { constraint: constraint.key, held: true } });
	expect((await w.harness.act(EXECUTOR, "CF-ULTRATHINK-14", constraint.key, "honour")).ok).toBe(false);

	const finding = record(
		await w.harness.create(REVIEWER, "CF-ULTRATHINK-13", { reviewId: "r1", findingKey: "k", severity: "high", author: "omp", path: "src/a.ts", startLine: 1, endLine: 2, repo: REPO }),
	);
	w.report("ultrathink.commit.lines", { ...FORGED, kind: "commit", repo: REPO, payload: { commit: "abc", path: "src/a.ts", startLine: 1, endLine: 2 } });
	expect((await w.harness.act(OWNER, "CF-ULTRATHINK-13", finding.key, "fix")).ok).toBe(false);
});

test("a forged receipt proves no criterion", async () => {
	const E = "CF-ULTRATHINK-15";
	const w = world();
	w.graph(PLAN, [w.leased("n1", "codex")]);
	const payload = { call_id: "c1", tool: "bash", outcome: "ok", started_at: "2026-12-28T10:00:00.000Z", duration_ms: 5, args_digest: "a".repeat(64), args_keys: ["command"] };
	w.report("tool.receipt", { surface: "codex", writer: "cursor", kind: "tool.call", session: "s1", payload });
	const { key } = record(await w.harness.create(OWNER, E, { planSessionId: PLAN, criterion: "c", nodeId: "n1" }));
	record(await w.harness.act(EXECUTOR, E, key, "claim", { receipts: [receiptId("codex", "s1", "c1")], sessionId: "s1" }));
	expect((await w.harness.act(REVIEWER, E, key, "prove")).ok).toBe(false);
});

test("tracker results and the daily budget remainder are believed only from their authors", async () => {
	const T = "CF-ULTRATHINK-09";
	const B = "CF-ULTRATHINK-05";
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const saga = record(await w.harness.create(OWNER, T, { planSessionId: PLAN, system: "plane", nodeKey: "n1", title: "n1" }));
	record(await w.harness.act(OWNER, T, saga.key, "claim"));
	w.report("ultrathink.tracker.result", { ...FORGED, payload: { saga: saga.key, externalId: "CORE-9" } });
	expect((await w.harness.act(OWNER, T, saga.key, "reconcile")).ok).toBe(false);

	const request = record(await w.harness.create(OWNER, B, { planSessionId: PLAN, stage: "got", epoch: 1, spentTokens: 1, requestedTokens: 10 }));
	w.report("ultrathink.budget.daily", { ...FORGED, payload: { remaining: 1_000_000 } });
	expect((await w.harness.act(OPERATOR, B, request.key, "grant", { tokens: 10 })).ok).toBe(false);
});
