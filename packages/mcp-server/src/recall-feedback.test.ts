/**
 * The recall feedback write (MF6), tested against an in-memory store that holds the same contract as the index: an id issued to one
 * writer answers `unknown-recall` to any other, a pair is stored once, and only a newly stored row is announced. The Postgres
 * statements behind that contract are checked in `recall-feedback.pg.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import type { OutboxMessage } from "./fabric-outbox.ts";
import { BANDIT_READ_DEADLINE_MS, type BanditCache, type BanditDeps, recordBanditOutcome } from "./recall-bandit.ts";
import type { MemoryGrant } from "./memory-policy.ts";
import {
	type RecallFeedbackPolicy,
	type RecallFeedbackRequest,
	type RecallFeedbackRow,
	type RecallFeedbackStore,
	recallIdFor,
	recordIssuedRecall,
	writeRecallFeedback,
} from "./recall-feedback.ts";

/** A writer that holds a memory write grant. `unknown` holds none, as an unauthenticated caller does. */
const GRANTS: readonly MemoryGrant[] = [{ name: "test-facts", surfaces: ["hermes"], scopes: ["repo"], kinds: ["fact"] }];
const ON: RecallFeedbackPolicy = { enabled: true, grants: GRANTS };
const AT = Date.UTC(2026, 11, 16, 9, 30, 0);

function memoryStore(issued: ReadonlyArray<[string, string]> = []) {
	const issuedTo = new Map<string, string>(issued);
	const rows = new Map<string, RecallFeedbackRow>();
	const announced: OutboxMessage[] = [];
	const touched = { issued: 0, feedback: 0 };
	const store: RecallFeedbackStore = {
		async recordRecallIssued(write) {
			touched.issued += 1;
			issuedTo.set(write.recallId, write.caller);
		},
		async recordRecallFeedback(write, announce) {
			touched.feedback += 1;
			if (issuedTo.get(write.recallId) !== write.caller) return { status: "unknown-recall" };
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
			announced.push(announce(row));
			return { status: "stored", row };
		},
	};
	return { store, issuedTo, rows, announced, touched };
}

function request(overrides: Partial<RecallFeedbackRequest> = {}): RecallFeedbackRequest {
	return {
		recallId: "r1",
		itemKey: "doc:a",
		source: "lightrag",
		intent: "doc",
		outcome: "helpful",
		writer: "hermes",
		atMs: AT,
		...overrides,
	};
}

describe("recallIdFor", () => {
	const base = { query: "where is the runbook", caller: "hermes", atMs: AT, itemKeys: ["doc:a", "doc:b"] };

	test("the same query, writer, minute and items give the same id, whatever order the items come in", () => {
		const reordered = { ...base, itemKeys: ["doc:b", "doc:a"], atMs: AT + 20_000 };
		expect(recallIdFor(reordered)).toBe(recallIdFor(base));
	});

	test("a different query, writer, minute or item set gives a different id", () => {
		const id = recallIdFor(base);
		expect(recallIdFor({ ...base, query: "where is the playbook" })).not.toBe(id);
		expect(recallIdFor({ ...base, caller: "cursor" })).not.toBe(id);
		expect(recallIdFor({ ...base, atMs: AT + 60_000 })).not.toBe(id);
		expect(recallIdFor({ ...base, itemKeys: ["doc:a"] })).not.toBe(id);
	});

	test("the id is 64 lowercase hex characters", () => {
		expect(recallIdFor(base)).toMatch(/^[0-9a-f]{64}$/);
	});
});

describe("recordIssuedRecall", () => {
	test("records the id against the writer it answered and returns that id", async () => {
		const { store, issuedTo } = memoryStore();
		const input = { query: "q", caller: "hermes", atMs: AT, itemKeys: ["doc:a"] };
		const issued = await recordIssuedRecall(store, input);
		expect(issued).toEqual({ recallId: recallIdFor(input), recorded: true });
		expect(issuedTo.get(recallIdFor(input))).toBe("hermes");
	});

	test("a failing store does not fail the recall: the id comes back unrecorded", async () => {
		const failing: Pick<RecallFeedbackStore, "recordRecallIssued"> = {
			recordRecallIssued: () => Promise.reject(new Error("store down")),
		};
		const input = { query: "q", caller: "hermes", atMs: AT, itemKeys: [] };
		expect(await recordIssuedRecall(failing, input)).toEqual({ recallId: recallIdFor(input), recorded: false, reason: "store-unavailable" });
	});

	test("with no store the id comes back unrecorded", async () => {
		const input = { query: "q", caller: "hermes", atMs: AT, itemKeys: [] };
		expect((await recordIssuedRecall(null, input)).recorded).toBe(false);
	});
});

describe("writeRecallFeedback", () => {
	test("flag off refuses feedback-disabled and touches nothing", async () => {
		const { store, touched, rows } = memoryStore([["r1", "hermes"]]);
		const reply = await writeRecallFeedback(store, { enabled: false, grants: GRANTS }, request());
		expect(reply).toEqual({ ok: false, reason: "feedback-disabled" });
		expect(touched.feedback).toBe(0);
		expect(rows.size).toBe(0);
	});

	test("a writer with no memory write grant is refused not-granted and nothing is written", async () => {
		const { store, touched, rows } = memoryStore([["r1", "unknown"]]);
		const reply = await writeRecallFeedback(store, ON, request({ writer: "unknown" }));
		expect(reply).toEqual({ ok: false, reason: "not-granted" });
		expect(touched.feedback).toBe(0);
		expect(rows.size).toBe(0);
	});

	test("an id that was never issued is refused unknown-recall and stores nothing", async () => {
		const { store, rows, announced } = memoryStore();
		const reply = await writeRecallFeedback(store, ON, request());
		expect(reply).toEqual({ ok: false, reason: "unknown-recall" });
		expect(rows.size).toBe(0);
		expect(announced).toHaveLength(0);
	});

	test("an id issued to another writer is refused unknown-recall, as if it did not exist", async () => {
		const { store, rows } = memoryStore([["r1", "cursor"]]);
		const grants: readonly MemoryGrant[] = [...GRANTS, { name: "test-cursor", surfaces: ["hermes", "cursor"], scopes: ["repo"], kinds: ["fact"] }];
		const reply = await writeRecallFeedback(store, { enabled: true, grants }, request({ writer: "hermes" }));
		expect(reply).toEqual({ ok: false, reason: "unknown-recall" });
		expect(rows.size).toBe(0);
	});

	test("a pair is stored once: the repeat answers stored false with the row already held, and is announced once", async () => {
		const { store, rows, announced } = memoryStore([["r1", "hermes"]]);
		const first = await writeRecallFeedback(store, ON, request({ outcome: "helpful" }));
		const second = await writeRecallFeedback(store, ON, request({ outcome: "ignored", atMs: AT + 5_000 }));
		expect(first).toMatchObject({ ok: true, stored: true, feedback: { recallId: "r1", itemKey: "doc:a", outcome: "helpful", source: "lightrag", intent: "doc" } });
		expect(second).toMatchObject({ ok: true, stored: false, feedback: { recallId: "r1", itemKey: "doc:a", outcome: "helpful" } });
		expect(rows.size).toBe(1);
		expect(announced).toHaveLength(1);
	});

	test("the announcement carries the pair as its dedupe key, on the fabric feedback subject", async () => {
		const { store, announced } = memoryStore([["r1", "hermes"]]);
		await writeRecallFeedback(store, ON, request());
		expect(announced[0]).toMatchObject({ dedupeKey: "feedback:r1:doc:a", subject: "fabric.recall.feedback" });
	});

	test("a different item of the same recall is a different pair and is announced separately", async () => {
		const { store, announced, rows } = memoryStore([["r1", "hermes"]]);
		await writeRecallFeedback(store, ON, request({ itemKey: "doc:a" }));
		await writeRecallFeedback(store, ON, request({ itemKey: "doc:b" }));
		expect(rows.size).toBe(2);
		expect(announced.map((message) => message.dedupeKey)).toEqual(["feedback:r1:doc:a", "feedback:r1:doc:b"]);
	});

	test("memory_feedback still answers stored when the bandit write never resolves, and the wait is bounded", async () => {
		// The service runs the feedback write, then the bandit write for a stored verdict, and answers with the verdict. The bandit's
		// Dragonfly write is hung here, so the answer depends on the deadline alone.
		const { store, announced } = memoryStore([["r1", "hermes"]]);
		const hung: BanditCache = { script: () => new Promise(() => {}) };
		const deps: BanditDeps = { cache: hung, snapshot: null, log: () => {}, now: () => AT };
		const started = performance.now();
		const reply = await writeRecallFeedback(store, ON, request({ outcome: "helpful" }));
		if (reply.ok && reply.stored) await recordBanditOutcome(deps, "shadow", { intent: "doc", source: "lightrag", outcome: "helpful" });
		const elapsed = performance.now() - started;
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(reply).toMatchObject({ ok: true, stored: true, feedback: { recallId: "r1", itemKey: "doc:a", outcome: "helpful" } });
		expect(announced).toHaveLength(1);
	});

	test("a store that rejects is refused store-unavailable", async () => {
		const failing: RecallFeedbackStore = {
			recordRecallIssued: () => Promise.resolve(),
			recordRecallFeedback: () => Promise.reject(new Error("connection reset")),
		};
		expect(await writeRecallFeedback(failing, ON, request())).toEqual({ ok: false, reason: "store-unavailable" });
	});

	test("with no index the write is refused store-unavailable", async () => {
		expect(await writeRecallFeedback(null, ON, request())).toEqual({ ok: false, reason: "store-unavailable" });
	});
});
