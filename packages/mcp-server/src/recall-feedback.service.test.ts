/**
 * `Substrate.recordRecallFeedback` (MF6, with the MF8 bandit write behind it) with a Dragonfly write that never resolves. The bandit
 * cache is the real `ReadThroughCache`, injected through the constructor's `stores.cache` seam, over a redis whose `eval` never answers.
 * The cache's own command timeout is set far above the bandit deadline, so only the bandit's deadline can bound the call.
 */
import { describe, expect, test } from "bun:test";
import { type CacheRedis, ReadThroughCache } from "./cache.ts";
import { loadConfig } from "./config.ts";
import { BANDIT_READ_DEADLINE_MS } from "./recall-bandit.ts";
import { type RecallFeedbackRow, type RecallFeedbackStore, recordIssuedRecall } from "./recall-feedback.ts";
import { Substrate } from "./service.ts";

/** A feedback store that enforces the issued-to-writer rule and the once-per-pair rule, and keeps its rows for inspection. */
function feedbackStore() {
	const issued = new Map<string, string>();
	const rows = new Map<string, RecallFeedbackRow>();
	const store: RecallFeedbackStore = {
		async recordRecallIssued(write) {
			issued.set(write.recallId, write.caller);
		},
		async recordRecallFeedback(write, announce) {
			if (issued.get(write.recallId) !== write.caller) return { status: "unknown-recall" };
			const key = `${write.recallId}\u0000${write.itemKey}`;
			const held = rows.get(key);
			if (held !== undefined) return { status: "repeated", row: held };
			const row: RecallFeedbackRow = {
				recallId: write.recallId,
				itemKey: write.itemKey,
				source: write.source,
				intent: write.intent,
				outcome: write.outcome,
				createdAt: new Date(write.atMs).toISOString(),
			};
			rows.set(key, row);
			announce(row);
			return { status: "stored", row };
		},
	};
	return { store, rows };
}

describe("Substrate.recordRecallFeedback with a bandit write that never resolves", () => {
	test("the verdict is stored, the reply is the stored result, and the call returns within the bandit deadline", async () => {
		let evals = 0;
		const redis: CacheRedis = {
			get: async () => null,
			set: async () => {},
			incr: async () => 0,
			eval: () => {
				evals += 1;
				return new Promise(() => {});
			},
		};
		const cache = new ReadThroughCache({ redis, enabled: true, log: () => {}, commandTimeoutMs: 60_000 });
		const { store, rows } = feedbackStore();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_RECALL_FEEDBACK: "on", SUBSTRATE_RECALL_BANDIT: "shadow" }), {
			index: store as never,
			greptime: null,
			cache,
			steering: { history: null, liveSessions: null },
		});
		const { recallId } = await recordIssuedRecall(store, { query: "where is the runbook", caller: "omp", atMs: Date.now(), itemKeys: ["doc:a"] });

		const started = performance.now();
		const reply = await substrate.recordRecallFeedback({ recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "helpful", writer: "omp", atMs: Date.now() });
		const elapsed = performance.now() - started;

		expect(evals).toBe(1);
		expect(reply).toMatchObject({ ok: true, stored: true, feedback: { recallId, itemKey: "doc:a", outcome: "helpful" } });
		expect(rows.size).toBe(1);
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
	});
});
