import { expect, test } from "bun:test";
import { OPERATOR, OWNER, PLAN, REVIEWER, node, record, stateOf, world } from "./test-support.ts";

const P = "CF-ULTRATHINK-07";
const N = "CF-ULTRATHINK-11";
const contest = { planSessionId: PLAN, ordinal: 1, rubric: "smallest correct plan", deadlineSeconds: 60 };

test("Given an engine submits twice, When both arrive, Then one candidate is stored for that engine.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, P, contest));
	for (const [engine, planDigest] of [["e1", "d1"], ["e1", "d2"], ["e2", "d3"]]) {
		w.advance(1);
		w.report("ultrathink.contest.candidate", { surface: "codex", payload: { contest: created.key, engine, planDigest } });
	}
	w.advance(61);
	const judging = record(await w.harness.act<{ candidates: { engine: string; planDigest: string }[] }>(REVIEWER, P, created.key, "judge"));
	expect(judging.data.candidates.map((candidate) => [candidate.engine, candidate.planDigest])).toEqual([["e1", "d1"], ["e2", "d3"]]);
});

test("Given the judge is also a proposer, When it scores, Then the score is refused.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1")]);
	const created = record(await w.harness.create(OWNER, P, contest));
	w.report("ultrathink.contest.candidate", { surface: "codex", payload: { contest: created.key, engine: "e1", planDigest: "d1" } });
	w.report("ultrathink.contest.candidate", { surface: "cursor", payload: { contest: created.key, engine: "e2", planDigest: "d2" } });
	w.advance(61);
	expect((await w.harness.act(REVIEWER, P, created.key, "judge")).ok).toBe(false);
	record(await w.harness.act(OPERATOR, P, created.key, "judge"));
	const scores = [{ engine: "e1", score: 1 }, { engine: "e2", score: 9 }];
	expect((await w.harness.act(REVIEWER, P, created.key, "select", { scores })).ok).toBe(false);
	expect(await stateOf(w.harness, P, created.key)).toBe("judging");
});

const prediction = { planSessionId: PLAN, nodeId: "n1", planRevision: 1, predictedSteps: 3, predictedRisk: 0.2 };

test("Given an executor scores its own node, When submitted, Then it is refused.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1", { state: "completed" })]);
	w.report(null, { surface: "codex", node: "n1" });
	const created = record(await w.harness.create(OWNER, N, prediction));
	record(await w.harness.act(OWNER, N, created.key, "observe"));
	const own = await w.harness.act({ surface: "codex", isOperator: false, isServer: false }, N, created.key, "label", { verdict: "accurate" });
	expect(own.ok ? null : own.code).toBe("dataplane.refused");
});

test("Given duplicate terminal events, When recorded, Then one observation exists.", async () => {
	const w = world();
	w.graph(PLAN, [node("n1", { state: "completed" })]);
	record(await w.harness.create(OWNER, N, prediction));
	const terminal = w.report(null, { surface: "codex", node: "n1" });
	await w.harness.observe(terminal);
	await w.harness.observe(terminal);
	expect((await w.harness.features.list(N)).map((entry) => entry.state)).toEqual(["observed"]);
	expect(w.harness.emitted.filter((event) => JSON.stringify(event).includes("ultrathink.calibration.observed"))).toHaveLength(1);
});
