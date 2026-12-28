import { describe, expect, test } from "bun:test";
import { HtilBus, InMemoryHtilBusDriver } from "../../../loop-htil-bus.ts";
import type { HtilBusOptions } from "../../../loop-htil-bus.ts";
import type { Substrate } from "../../../service.ts";
import type { EventInput } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { hitlRelay } from "./hitl.ts";
import { agent, clock, ledgerEvent, operator } from "./testkit.ts";

const ID = "CF-SWARM-11";
const asker = agent("omp");
const human = operator("claude-code");
const question = { fingerprint: "fp-1", swarmTaskId: "t1", graphId: "g1", project: "app", header: "Ship it?", question: "May the task merge?", expiresAt: "2027-03-02T10:00:00.000Z" };

function setup() {
	const driver = new InMemoryHtilBusDriver();
	const stored: EventInput[] = [];
	const substrate = {
		index: { htilBus: (options: HtilBusOptions) => new HtilBus(driver, options) } as unknown as Substrate["index"],
		emit: async (event: EventInput) => {
			stored.push(event);
			return { stored: true } as Awaited<ReturnType<Substrate["emit"]>>;
		},
	};
	const config = { htil: { routing: true, escalation: false }, tokens: new Map([["t", "claude-code" as const]]), operatorTokens: new Set(["t"]) };
	const h = testHarness([hitlRelay], { now: clock().now, substrate, config });
	const bus = new HtilBus(driver);
	const late = () => stored.filter((event) => event.payload?.["action"] === "swarm.hitl.late-answer");
	return { h, bus, late };
}

const answered = (questionId: string, answer: string) =>
	ledgerEvent("evt-answer", { payload: { action: "loop.htil.answer", question_id: questionId, answer, answered_by: "claude-code" } });

describe(ID, () => {
	test("Given a gated task, when the operator answers remotely, then the task resumes once.", async () => {
		const { h, bus } = setup();
		await h.create(asker, ID, question);
		const relayed = await h.features.get<{ relay: { questionId: string } }>(ID, "fp-1");
		expect(relayed?.state).toBe("relayed");
		const questionId = relayed?.data.relay.questionId ?? "";
		await bus.answer({ question_id: questionId, answer: "yes", answered_by: "claude-code" });
		await h.observe(answered(questionId, "yes"));
		const first = await h.features.get(ID, "fp-1");
		await h.observe(answered(questionId, "yes"));
		await h.sweep();
		const after = await h.features.get(ID, "fp-1");
		expect(first?.state).toBe("answered");
		expect(after?.version).toBe(first?.version);
	});

	test("Given answers arrive locally and remotely, when both are applied, then the first wins and the second is recorded as late.", async () => {
		const { h, late } = setup();
		await h.create(asker, ID, question);
		await h.query(human, ID, "submit", { key: "fp-1", answer: "yes" });
		const second = await h.query(human, ID, "submit", { key: "fp-1", answer: "no" });
		const record = await h.features.get<{ answer: { answer: string } }>(ID, "fp-1");
		expect(record?.data.answer.answer).toBe("yes");
		expect(second.ok && second.result).toMatchObject({ accepted: false, late: true });
		expect(late().map((event) => event.payload?.["answer"])).toEqual(["no"]);
	});

	test("an agent cannot answer, and a bus answer from a non-operator does not resume the task", async () => {
		const { h, bus } = setup();
		await h.create(asker, ID, question);
		expect((await h.act(asker, ID, "fp-1", "answer", { answer: "yes" })).ok).toBe(false);
		const record = await h.features.get<{ relay: { questionId: string } }>(ID, "fp-1");
		await bus.answer({ question_id: record?.data.relay.questionId ?? "", answer: "yes", answered_by: "omp" });
		await h.sweep();
		expect((await h.features.get(ID, "fp-1"))?.state).toBe("relayed");
	});
});
