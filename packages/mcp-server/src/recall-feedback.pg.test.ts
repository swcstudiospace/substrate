/**
 * Recall feedback on Postgres (v117 phase 113: MF6 and MF8, migrations 67 and 68). The statements behind the store's contract:
 * a pair is stored once, an id issued to one writer is unknown to another, the outbox enqueue commits with the row and only for
 * a new row, and the bandit snapshot never moves backwards. Runs only when SUBSTRATE_TEST_PG_URL is set, against a database where
 * the migrations can be applied:
 *
 *   SUBSTRATE_TEST_PG_URL=postgres://… bun test recall-feedback.pg
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { FabricOutbox, PostgresFabricStore } from "./fabric-outbox.ts";
import { IndexStore } from "./index-store.ts";
import type { MemoryGrant } from "./memory-policy.ts";
import { recordIssuedRecall, type RecallFeedbackPolicy, writeRecallFeedback } from "./recall-feedback.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim() ?? "";
if (!PG_URL) console.log("skipped: recall feedback Postgres tests need SUBSTRATE_TEST_PG_URL (migration steps 67 and 68)");
const describeLive = PG_URL ? describe : describe.skip;

const GRANTS: readonly MemoryGrant[] = [{ name: "pg-facts", surfaces: ["hermes", "cursor"], scopes: ["repo"], kinds: ["fact"] }];
const ON: RecallFeedbackPolicy = { enabled: true, grants: GRANTS };
const AT = Date.UTC(2026, 11, 16, 12, 0, 0);

describeLive("recall feedback on Postgres", () => {
	let outboxSql: SQL;
	let raw: SQL;
	let withOutbox: IndexStore;
	let withoutOutbox: IndexStore;

	beforeAll(async () => {
		outboxSql = new SQL(PG_URL);
		raw = new SQL(PG_URL);
		withOutbox = new IndexStore(PG_URL, { leaseOutbox: new FabricOutbox(new PostgresFabricStore(outboxSql)) });
		withoutOutbox = new IndexStore(PG_URL);
		await withOutbox.migrate();
		await raw`delete from recall_bandit_snapshot where (intent = 'relational' and source = 'greptime') or intent = 'procedural'`;
	});

	afterAll(async () => {
		await withOutbox.close();
		await withoutOutbox.close();
		await outboxSql.close();
		await raw.close();
	});

	/** A recall answered to `caller`, under a query no other test uses, so its id is its own. */
	async function issue(store: IndexStore, caller: string, itemKeys: string[]): Promise<string> {
		const issued = await recordIssuedRecall(store, { query: randomUUID(), caller, atMs: AT, itemKeys });
		if (!issued.recorded) throw new Error("the recall was not recorded");
		return issued.recallId;
	}

	async function countRows(statement: Promise<unknown>): Promise<number> {
		const [row] = (await statement) as Array<{ n: number }>;
		return row?.n ?? 0;
	}

	test("a repeated pair is stored once and enqueued once, in the transaction that stores it", async () => {
		const recallId = await issue(withOutbox, "hermes", ["doc:a", "doc:b"]);
		const first = await writeRecallFeedback(withOutbox, ON, { recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "helpful", writer: "hermes", atMs: AT });
		const second = await writeRecallFeedback(withOutbox, ON, { recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "contradicted", writer: "hermes", atMs: AT + 1_000 });
		expect(first).toMatchObject({ ok: true, stored: true, feedback: { recallId, itemKey: "doc:a", outcome: "helpful" } });
		expect(second).toMatchObject({ ok: true, stored: false, feedback: { recallId, itemKey: "doc:a", outcome: "helpful" } });
		expect(await countRows(raw`select count(*)::int as n from recall_feedback where recall_id = ${recallId}`)).toBe(1);
		expect(await countRows(raw`select count(*)::int as n from fabric_outbox where dedupe_key = ${`feedback:${recallId}:doc:a`}`)).toBe(1);
	});

	test("an id that was never issued is refused unknown-recall and stores nothing", async () => {
		const recallId = randomUUID();
		const reply = await writeRecallFeedback(withOutbox, ON, { recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "used", writer: "hermes", atMs: AT });
		expect(reply).toEqual({ ok: false, reason: "unknown-recall" });
		expect(await countRows(raw`select count(*)::int as n from recall_feedback where recall_id = ${recallId}`)).toBe(0);
		expect(await countRows(raw`select count(*)::int as n from fabric_outbox where dedupe_key like ${`feedback:${recallId}:%`}`)).toBe(0);
	});

	test("an id issued to one writer is unknown to another, and stores nothing for it", async () => {
		const recallId = await issue(withOutbox, "hermes", ["doc:a"]);
		const reply = await writeRecallFeedback(withOutbox, ON, { recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "used", writer: "cursor", atMs: AT });
		expect(reply).toEqual({ ok: false, reason: "unknown-recall" });
		expect(await countRows(raw`select count(*)::int as n from recall_feedback where recall_id = ${recallId}`)).toBe(0);
	});

	test("without the outbox wired a verdict is stored and nothing is enqueued", async () => {
		const recallId = await issue(withoutOutbox, "hermes", ["doc:a"]);
		const reply = await writeRecallFeedback(withoutOutbox, ON, { recallId, itemKey: "doc:a", source: "lightrag", intent: "doc", outcome: "ignored", writer: "hermes", atMs: AT });
		expect(reply).toMatchObject({ ok: true, stored: true });
		expect(await countRows(raw`select count(*)::int as n from recall_feedback where recall_id = ${recallId}`)).toBe(1);
		expect(await countRows(raw`select count(*)::int as n from fabric_outbox where dedupe_key = ${`feedback:${recallId}:doc:a`}`)).toBe(0);
	});

	test("a fractional arm round-trips through the snapshot, and the read returns the arms of the intent asked for", async () => {
		await withOutbox.recordBanditArm({ intent: "procedural", source: "anda", alpha: 1.8, beta: 1.2, atMs: AT });
		await withOutbox.recordBanditArm({ intent: "causal", source: "anda", alpha: 2, beta: 1, atMs: AT });
		expect(await withOutbox.readBanditArms("procedural")).toEqual([{ source: "anda", alpha: 1.8, beta: 1.2 }]);
		expect(await withOutbox.readBanditArms("factual")).toEqual([]);
	});

	test("a snapshot write with fewer observations than the stored arm leaves it alone; more observations replace it", async () => {
		const arm = async () => {
			const [row] = (await raw`select alpha::int as alpha, beta::int as beta from recall_bandit_snapshot where intent = 'relational' and source = 'greptime'`) as Array<{ alpha: number; beta: number }>;
			return row === undefined ? null : { alpha: row.alpha, beta: row.beta };
		};
		await withOutbox.recordBanditArm({ intent: "relational", source: "greptime", alpha: 5, beta: 2, atMs: AT });
		expect(await arm()).toEqual({ alpha: 5, beta: 2 });
		await withOutbox.recordBanditArm({ intent: "relational", source: "greptime", alpha: 3, beta: 1, atMs: AT + 1_000 });
		expect(await arm()).toEqual({ alpha: 5, beta: 2 });
		await withOutbox.recordBanditArm({ intent: "relational", source: "greptime", alpha: 9, beta: 4, atMs: AT + 2_000 });
		expect(await arm()).toEqual({ alpha: 9, beta: 4 });
	});
});
