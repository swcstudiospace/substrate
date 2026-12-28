import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import type { Substrate } from "../../../service.ts";
import { hitlModules } from "./hitl.ts";
import { claude, codex, ledgerEvent, omp, registry } from "./test-support.ts";

const KEY = "ut-core-00000003|q1";
const ask = { runId: "ut-core-00000003", questionId: "q1", question: "Ship it?", surfaces: ["codex", "claude-code"], approvers: ["codex", "claude-code"] };

function setup() {
	const roomPost: Substrate["roomPost"] = async () => ({ status: 200, body: { ok: true } });
	return testHarness(hitlModules, { substrate: { roomPost, ...registry("omp") } });
}

test("Given answers from two surfaces, When both arrive, Then the first wins and the second is told it was late.", async () => {
	const harness = setup();
	await harness.create(omp, "CF-CORE-03", ask);
	const first = await harness.act(codex, "CF-CORE-03", KEY, "answer", { answer: "yes" });
	const second = await harness.act(claude, "CF-CORE-03", KEY, "answer", { answer: "yes" });
	expect(first.ok).toBe(true);
	expect(second).toMatchObject({ ok: false, code: "dataplane.wrong-state" });
	expect((await harness.features.get("CF-CORE-03", KEY))?.data).toMatchObject({ answeredBy: "codex" });
});

test("Given the host restarts while waiting, When it reconnects, Then the stored answer is delivered once.", async () => {
	const harness = setup();
	await harness.create(omp, "CF-CORE-03", ask);
	await harness.act(codex, "CF-CORE-03", KEY, "answer", { answer: "yes" });
	const delivered = await harness.act(omp, "CF-CORE-03", KEY, "read", { runId: "ut-core-00000003" });
	const again = await harness.act(omp, "CF-CORE-03", KEY, "read", { runId: "ut-core-00000003" });
	expect(delivered.ok && !delivered.replayed && delivered.record.data).toMatchObject({ answer: "yes" });
	expect(again.ok && again.replayed).toBe(true);
});

const answered = (writer: "codex" | "cursor" | null) =>
	ledgerEvent({ surface: "codex", writer, graph_id: "ut-core-00000003", payload: { action: "loop.htil.answer", question_id: "q1", answer: "yes" } });

test("an answer event answers only when the server authenticated a permitted writer", async () => {
	const harness = setup();
	await harness.create(omp, "CF-CORE-03", ask);
	await harness.observe(answered(null));
	await harness.observe(answered("cursor"));
	expect((await harness.features.get("CF-CORE-03", KEY))?.state).toBe("routed");
	await harness.observe(answered("codex"));
	expect(await harness.features.get("CF-CORE-03", KEY)).toMatchObject({ state: "answered", data: { answeredBy: "codex" } });
});

test("only the run owner asks its questions", async () => {
	const harness = setup();
	expect(await harness.create(codex, "CF-CORE-03", ask)).toMatchObject({ ok: false, error: "only the run owner asks its questions" });
	expect((await harness.create(omp, "CF-CORE-03", ask)).ok).toBe(true);
});

test("a question key taken by another surface is a conflict for the asker, not a replay", async () => {
	const roomPost: Substrate["roomPost"] = async () => ({ status: 200, body: { ok: true } });
	// The run has no registrant yet, so whoever asks first holds the key.
	const getGraph: Substrate["getGraph"] = async () => null;
	const harness = testHarness(hitlModules, { substrate: { roomPost, getGraph } });
	await harness.create(codex, "CF-CORE-03", { ...ask, surfaces: ["omp"] });
	expect(await harness.create(omp, "CF-CORE-03", ask)).toMatchObject({ ok: false, code: "dataplane.conflict", error: "another surface holds this key" });
});

test("a subagent's session ending does not withdraw an open question", async () => {
	const harness = setup();
	await harness.create(omp, "CF-CORE-03", ask);
	await harness.observe(ledgerEvent({ session_id: "subagent", graph_id: "ut-core-00000003", kind: "session.end" }));
	expect((await harness.features.get("CF-CORE-03", KEY))?.state).toBe("routed");
});
