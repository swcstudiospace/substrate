import { describe, expect, test } from "bun:test";
import type { SpanRecord } from "@substrate/observability";
import type { SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { OMP, at, clock, event, receipt } from "./fixtures.testkit.ts";
import { type RecallData, RECALL_MODULES } from "./recall.ts";
import { turnTraceModule } from "./turns.ts";

describe("turn traces", () => {
	async function exported(ledger: SubstrateEvent[]): Promise<SpanRecord[]> {
		const spans: SpanRecord[] = [];
		const module = turnTraceModule({
			sink: () => async (batch) => {
				spans.push(...batch);
				return { ok: true };
			},
		});
		const h = testHarness([module], { ledger, now: clock().now });
		await h.create(OMP, "CF-OBSERVABILITY-07", { sessionId: "s1", turn: 1 });
		await h.sweep();
		expect((await h.features.get("CF-OBSERVABILITY-07", "s1:1"))?.state).toBe("exported");
		return spans;
	}

	test("Given a turn with recall and three tools, when exported, then all appear under one session trace.", async () => {
		const spans = await exported([
			event("prompt", { kind: "prompt" }),
			event("recall", { ts: at(1), payload: { recall_id: "r1" } }),
			receipt("a", { offset: 2 }),
			receipt("b", { offset: 3 }),
			receipt("c", { offset: 4 }),
			event("end", { kind: "session.end", ts: at(5) }),
		]);
		expect(spans.map((span) => span.name).sort()).toEqual(["recall", "tool", "tool", "tool", "turn 1"]);
		expect(new Set(spans.map((span) => span.traceId)).size).toBe(1);
		expect(spans.every((span) => span.attributes["langfuse.session.id"] === "s1")).toBe(true);
	});

	test("generation spans carry the model, usage and generation type that were reported", async () => {
		const spans = await exported([
			event("prompt", { kind: "prompt" }),
			event("full", { ts: at(1), payload: { usage: { input_tokens: 10, output_tokens: 5, cost_usd: 0.5, model: "m1" } } }),
			event("model-only", { ts: at(2), payload: { model: "m2" } }),
			event("end", { kind: "session.end", ts: at(3) }),
		]);
		const [full, modelOnly] = spans.filter((span) => span.name === "generation").map((span) => span.attributes);
		expect(full).toMatchObject({ "langfuse.observation.type": "generation", "gen_ai.request.model": "m1", "gen_ai.usage.input_tokens": 10, "gen_ai.usage.output_tokens": 5, "gen_ai.usage.cost": 0.5 });
		expect(modelOnly).toMatchObject({ "langfuse.observation.type": "generation", "gen_ai.request.model": "m2" });
		expect(Object.keys(modelOnly ?? {}).filter((key) => key.startsWith("gen_ai.usage."))).toEqual([]);
	});

	test("Given a secret in tool output, when exported, then it is redacted.", async () => {
		const secret = `ghp_${"a1B2".repeat(9)}`;
		const spans = await exported([event("prompt", { kind: "prompt" }), receipt("a", { offset: 1, output: `token ${secret}` }), event("end", { kind: "session.end", ts: at(2) })]);
		expect(spans).toHaveLength(2);
		expect(JSON.stringify(spans)).not.toContain(secret);
	});

	test("a turn is numbered from the session's start, however long the session is", async () => {
		const filler = Array.from({ length: 600 }, (_, i) => event(`f${i}`, { ts: at(2 + i) }));
		const spans = await exported([event("prompt", { kind: "prompt" }), receipt("a", { offset: 1 }), ...filler, event("end", { kind: "session.end", ts: at(700) })]);
		expect(spans.map((span) => span.attributes["substrate.event_id"])).toEqual(["prompt", "ev-a"]);
	});

	test("the session's surface reads the turn the server recorded, and a score needs a result its claimed source wrote", async () => {
		const ledger = [
			event("prompt", { kind: "prompt" }),
			event("self-human", { actor: "human", ts: at(1) }),
			event("self-gate", { ts: at(1), payload: { gate: "tests" } }),
			event("end", { kind: "session.end", ts: at(2) }),
		];
		const h = testHarness([turnTraceModule({ sink: () => async () => ({ ok: true }) })], { ledger, now: clock().now });
		await h.observe(ledger[3] ?? event("none"));
		await h.sweep();
		expect((await h.create(OMP, "CF-OBSERVABILITY-07", { sessionId: "s1", turn: 1 })).ok).toBe(true);
		expect((await h.create({ ...OMP, surface: "codex" }, "CF-OBSERVABILITY-07", { sessionId: "s1", turn: 1 })).ok).toBe(false);
		for (const [source, evidenceEventId] of [["human", "self-human"], ["gate", "self-gate"]]) {
			expect((await h.act(OMP, "CF-OBSERVABILITY-07", "s1:1", "score", { name: "quality", value: 1, source, evidenceEventId })).ok).toBe(false);
		}
	});
});

describe("recall usefulness", () => {
	async function ended(memory: { memoryId: string; text?: string }, answer: string, extra: readonly SubstrateEvent[] = []) {
		const ledger: SubstrateEvent[] = [];
		const verdicts: unknown[] = [];
		const h = testHarness(RECALL_MODULES, {
			ledger,
			now: clock().now,
			substrate: {
				recordRecallFeedback: async (request) => {
					verdicts.push(request);
					return { ok: false, reason: "feedback-disabled" };
				},
			},
		});
		await h.create(OMP, "CF-OBSERVABILITY-08", { recallId: "r1", sessionId: "s1", rank: 0, tokens: 20, source: "hindsight", intent: "factual", ...memory });
		ledger.push(...extra, event("answer", { ts: at(5), summary: answer }), event("end", { kind: "session.end", ts: at(10) }));
		await h.sweep();
		const record = await h.features.get<RecallData>("CF-OBSERVABILITY-08", `r1:${memory.memoryId}`);
		return { record, verdicts };
	}

	test("Given a recalled decision id appears in the answer, when attributed, then it is marked cited.", async () => {
		const { record, verdicts } = await ended({ memoryId: "dec-42" }, "Following dec-42, the writes stay append only.");
		expect(record?.state).toBe("attributed");
		expect(record?.data.outcome).toMatchObject({ signal: "cited", evidenceRef: "answer" });
		expect(verdicts).toHaveLength(1);
	});

	test("a contradiction another writer filed under the owner's surface demotes nothing", async () => {
		const forged = event("forged", { ts: at(4), writer: "codex", payload: { contradicts: "dec-42" } });
		const { record } = await ended({ memoryId: "dec-42" }, "Following dec-42, the writes stay append only.", [forged]);
		expect(record?.data.outcome).toMatchObject({ signal: "cited", evidenceRef: "answer" });
	});

	test("Given ambiguous similarity, when evaluated, then nothing is claimed.", async () => {
		const { record, verdicts } = await ended(
			{ memoryId: "dec-7", text: "the ledger is append only and every event chains to the previous hash in its session" },
			"the ledger is append only and every table has an index",
		);
		expect(record?.state).toBe("expired");
		expect(record?.data.outcome).toBeUndefined();
		expect(verdicts).toEqual([]);
	});
});
