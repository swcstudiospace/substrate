/**
 * Governed forgetting (F8, SPE-51536) through the real forget primitive against a live index: the tombstone is the index's `superseded_by` marker, so a fake
 * would test none of it. No plane is configured here, so the plane layer reports what an unconfigured plane reports. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test governed-forget.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const SCOPE = `repo:swcstudiospace/gf-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("governed forget against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	let ledger: FakeLedger;
	let on: Substrate;
	const write = async (subject: string, text: string, over: Record<string, unknown> = {}) => {
		const reply = await on.writeMemory({ scope: SCOPE, kind: "fact", subject, text: `${text} ${RUN}`, writer: "omp", ...over }, "omp");
		if (reply.outcome !== "accepted" || reply.entry === undefined) throw new Error(`write refused: ${reply.reason}`);
		return reply.entry.id;
	};
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		ledger = new FakeLedger();
		await index.migrate();
		on = new Substrate(loadConfig({ SUBSTRATE_GOVERNED_FORGET: "on", SUBSTRATE_PG_URL: PG_URL as string }), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	}, 120_000);
	afterAll(async () => {
		await raw`delete from memory_entries where scope = ${SCOPE}`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`%${RUN}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("off, or a non-operator, is refused before anything is read", async () => {
		const off = new Substrate(loadConfig({ SUBSTRATE_PG_URL: PG_URL as string }), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await off.memoryForgetPlan("claude-code", true, { entry_ids: ["x"] })).body).toMatchObject({ error: "governed-forget-disabled" });
		expect((await on.memoryForgetPlan("omp", false, { entry_ids: ["x"] })).body).toMatchObject({ error: "operator-required" });
		expect((await on.memoryForgetCommit("omp", false, { entry_ids: ["x"], plan_digest: "d" })).status).toBe(403);
		expect((await on.memoryForgetPlan("claude-code", true, {})).status).toBe(400);
	});

	test("plan reads, commit tombstones: recall stops serving the entry, the row and the ledger stay, and the receipt names the layers not reached", async () => {
		const id = await write("gf-subject", "secret detail");
		const plan = await on.memoryForgetPlan("claude-code", true, { entry_ids: [id] });
		expect(plan).toMatchObject({ status: 200, body: { ok: true, will_forget: 1, entries: [{ id, state: "in-force", writer: "omp" }] } });
		const planned = (await raw`select superseded_by from memory_entries where id = ${id}`)[0];
		expect(planned?.superseded_by).toBeNull();
		const committed = await on.memoryForgetCommit("claude-code", true, { entry_ids: [id], plan_digest: plan.body.plan_digest, note: "asked by the owner" });
		expect(committed.status).toBe(200);
		const receipt = committed.body.receipt as { layers: { index: { marked: number }; ledger: { emitted: boolean } }; not_reached: string[]; forget_id: string };
		expect(receipt.layers.index.marked).toBe(1);
		expect(receipt.layers.ledger.emitted).toBe(true);
		expect(receipt.not_reached).toContain("warehouse rows");
		const row = (await raw`select superseded_by, body from memory_entries where id = ${id}`)[0];
		expect(row?.superseded_by).toBe(`forgotten:${receipt.forget_id}`);
		expect(row?.body).toContain("secret detail");
		const served = await index.searchMemoryPage({ query: "", scope: SCOPE, limit: 50, includeSuperseded: false });
		expect(served.entries.some((entry) => entry.id === id)).toBe(false);
		expect(ledger.byAction("memory.forget")).toHaveLength(1);
		expect(ledger.byAction("memory.forget-governed")[0]?.payload).toMatchObject({ note: "asked by the owner", plan_digest: plan.body.plan_digest });
	});

	test("a selection that changed between plan and commit is a stale-plan and forgets nothing; a missing digest is refused", async () => {
		const id = await write("gf-stale", "first", { kind: "todo" });
		const plan = await on.memoryForgetPlan("claude-code", true, { entry_ids: [id] });
		await write("gf-stale", "second", { kind: "todo" });
		const stale = await on.memoryForgetCommit("claude-code", true, { entry_ids: [id], plan_digest: plan.body.plan_digest });
		expect(stale).toMatchObject({ status: 409, body: { error: "stale-plan" } });
		expect((await raw`select superseded_by from memory_entries where id = ${id}`)[0]?.superseded_by).not.toMatch(/^forgotten:/);
		expect((await on.memoryForgetCommit("claude-code", true, { entry_ids: [id] })).status).toBe(400);
	});

	test("a subject selector forgets the entries in force there; a subject with none is not-found; an id nobody holds is reported missing and nothing-to-forget", async () => {
		await write("gf-bysubject", "one");
		const plan = await on.memoryForgetPlan("claude-code", true, { scope: SCOPE, subject: "gf-bysubject" });
		expect(plan.body.will_forget).toBe(1);
		expect((await on.memoryForgetCommit("claude-code", true, { scope: SCOPE, subject: "gf-bysubject", plan_digest: plan.body.plan_digest })).status).toBe(200);
		expect((await on.memoryForgetPlan("claude-code", true, { scope: SCOPE, subject: "gf-bysubject" })).status).toBe(404);
		const ghost = await on.memoryForgetPlan("claude-code", true, { entry_ids: ["mem_00000000000000000000000000"] });
		expect(ghost.body).toMatchObject({ will_forget: 0, entries: [{ state: "missing" }] });
		expect((await on.memoryForgetCommit("claude-code", true, { entry_ids: ["mem_00000000000000000000000000"], plan_digest: ghost.body.plan_digest })).body).toMatchObject({ error: "nothing-to-forget" });
	});
});
