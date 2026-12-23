/**
 * The contradiction court (F5, SPE-51533) through the real memory gate against a live index: a case is a versioned fact (compare-and-set), the precedent is a
 * decision, and the `disputed_by` mark is read from the index, so a fake would test none of it. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test court.service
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
const SCOPE = `repo:swcstudiospace/ct-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("contradiction court against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	let ledger: FakeLedger;
	const make = (mode: string) => new Substrate(loadConfig({ SUBSTRATE_MEMORY_COURT: mode, SUBSTRATE_PG_URL: PG_URL as string }), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	const claim = async (substrate: Substrate, subject: string, text: string) => {
		const reply = await substrate.writeMemory({ scope: SCOPE, kind: "fact", subject, text: `${text} ${RUN}`, writer: "omp" }, "omp");
		if (reply.outcome !== "accepted" || reply.entry === undefined) throw new Error(`write refused: ${reply.reason}`);
		return reply.entry.id;
	};
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		ledger = new FakeLedger();
		await index.migrate();
	}, 120_000);
	afterAll(async () => {
		await raw`delete from memory_entries where scope = ${SCOPE}`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`%${RUN}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	test("off refuses every tool; an unreadable ref is not-found; a malformed filing is refused", async () => {
		const off = make("off");
		expect((await off.courtFile("omp", { scope: SCOPE, refs: ["memory:a", "memory:b"], question: "q" })).body).toMatchObject({ error: "court-disabled" });
		const on = make("enforce");
		expect((await on.courtFile("omp", { scope: SCOPE, refs: ["memory:mem_nope1", "memory:mem_nope2"], question: "q" })).status).toBe(404);
		expect((await on.courtFile("omp", { scope: SCOPE, refs: ["memory:a"], question: "q" })).status).toBe(400);
		expect((await on.courtFile("omp", { scope: SCOPE, refs: ["memory:a", "memory:b"], question: "" })).status).toBe(400);
		expect((await on.courtFile(null, { scope: SCOPE, refs: ["memory:a", "memory:b"], question: "q" })).status).toBe(401);
	});

	test("filing opens a case without changing either claim; the same dispute is the same case; search marks the entries disputed while it is open", async () => {
		const on = make("enforce");
		const a = await claim(on, "ct-latency", "p95 is 80ms");
		const b = await claim(on, "ct-latency-b", "p95 is 60ms");
		const filed = await on.courtFile("omp", { scope: SCOPE, refs: [`memory:${a}`, `memory:${b}`], question: "which latency is right?" });
		expect(filed).toMatchObject({ status: 200, body: { ok: true, already_filed: false, status: "open" } });
		const caseId = filed.body.case_id as string;
		expect(await on.courtFile("muse", { scope: SCOPE, refs: [`memory:${b}`, `memory:${a}`], question: "which latency is right?" })).toMatchObject({ body: { case_id: caseId, already_filed: true, status: "open" } });
		expect((await raw`select count(*)::int as n from memory_entries where scope = ${SCOPE} and subject = ${`court:case:${caseId}`}`)[0]?.n).toBe(1);
		const page = await on.searchMemoryPage({ scope: SCOPE, subject_prefix: "ct-", limit: 50 } as never, "omp");
		const marked = page.entries.filter((entry) => entry.disputed_by === caseId).map((entry) => entry.id);
		expect(marked.sort()).toEqual([a, b].sort());
		expect((await raw`select superseded_by from memory_entries where id = ${a}`)[0]?.superseded_by).toBeNull();
		const shadowPage = await make("shadow").searchMemoryPage({ scope: SCOPE, subject_prefix: "ct-", limit: 50 } as never, "omp");
		expect(shadowPage.entries.some((entry) => entry.disputed_by !== undefined)).toBe(false);
		expect(((await on.courtCases("muse", { scope: SCOPE, status: "open" })).body.cases as Array<{ case_id: string }>).map((c) => c.case_id)).toContain(caseId);
	});

	test("only an operator rules; a ruling is once; enforce writes the precedent decision and clears the mark; neither claim is rewritten", async () => {
		const on = make("enforce");
		const a = await claim(on, "ct-rule-a", "retries are 3");
		const b = await claim(on, "ct-rule-b", "retries are 5");
		const filed = await on.courtFile("omp", { scope: SCOPE, refs: [`memory:${a}`, `memory:${b}`], question: "how many retries?" });
		const caseId = filed.body.case_id as string;
		expect((await on.courtRule("omp", false, { scope: SCOPE, case_id: caseId, outcome: "merge", reason: "x" })).body).toMatchObject({ error: "operator-required" });
		expect((await on.courtRule("claude-code", true, { scope: SCOPE, case_id: caseId, outcome: "uphold:9", reason: "x" })).status).toBe(400);
		expect((await on.courtRule("claude-code", true, { scope: SCOPE, case_id: caseId, outcome: "merge", reason: "" })).status).toBe(400);
		const ruled = await on.courtRule("claude-code", true, { scope: SCOPE, case_id: caseId, outcome: "uphold:0", reason: "the ledger shows 3" });
		expect(ruled).toMatchObject({ status: 200, body: { ok: true, outcome: "uphold:0", mode: "enforce" } });
		expect((await on.courtRule("claude-code", true, { scope: SCOPE, case_id: caseId, outcome: "dismiss", reason: "second" })).body).toMatchObject({ error: "court-already-ruled" });
		const precedent = (await raw`select kind, body from memory_entries where scope = ${SCOPE} and subject = ${`court:precedent:${caseId}`}`)[0];
		expect(precedent?.kind).toBe("decision");
		expect(precedent?.body).toContain("claim [0] is upheld");
		expect(precedent?.body).toContain("the ledger shows 3");
		const page = await on.searchMemoryPage({ scope: SCOPE, subject_prefix: "ct-", limit: 50 } as never, "omp");
		expect(page.entries.some((entry) => entry.disputed_by === caseId)).toBe(false);
		expect((await raw`select count(*)::int as n from memory_entries where id in (${a}, ${b}) and superseded_by is null`)[0]?.n).toBe(2);
		expect(((await on.courtCases("omp", { scope: SCOPE, status: "ruled" })).body.cases as Array<{ case_id: string; ruling: { outcome: string } }>).find((c) => c.case_id === caseId)?.ruling.outcome).toBe("uphold:0");
		expect(ledger.byAction("court.ruled").length).toBeGreaterThan(0);
	});

	test("shadow records the ruling and writes no precedent", async () => {
		const shadow = make("shadow");
		const a = await claim(shadow, "ct-sh-a", "x is true");
		const b = await claim(shadow, "ct-sh-b", "x is false");
		const filed = await shadow.courtFile("omp", { scope: SCOPE, refs: [`memory:${a}`, `memory:${b}`], question: "is x true?" });
		const caseId = filed.body.case_id as string;
		const ruled = await shadow.courtRule("claude-code", true, { scope: SCOPE, case_id: caseId, outcome: "dismiss", reason: "not enough evidence" });
		expect(ruled.body).toMatchObject({ ok: true, precedent: "not written (shadow mode)" });
		expect((await raw`select count(*)::int as n from memory_entries where scope = ${SCOPE} and subject = ${`court:precedent:${caseId}`}`)[0]?.n).toBe(0);
	});
});
