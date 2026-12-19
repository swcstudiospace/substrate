/**
 * Planning-doc co-editing (F18, SPE-51532) through the real memory gate against a live index: the compare-and-set is the index's own
 * `memory_standing_idx` and the gate's `versioned` plan, so a fake would test nothing. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test planning-coedit.service
 *
 * Every section is written under a run-scoped document id and `afterAll` removes the rows.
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
const DOC = `pc-${RUN}`;
const SCOPE = `repo:swcstudiospace/pc-${RUN}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("planning co-edit against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	let on: Substrate;
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		await index.migrate();
		const deps = { index, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } };
		on = new Substrate(loadConfig({ SUBSTRATE_PLANNING_COEDIT: "on", SUBSTRATE_PG_URL: PG_URL as string }), deps);
	}, 120_000);
	afterAll(async () => {
		await raw`delete from memory_entries where subject like ${`planning-doc:${DOC}#%`}`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`pc-${RUN}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	const write = (surface: "omp" | "muse", over: Record<string, unknown> = {}) => on.planningSectionWrite(surface, { scope: SCOPE, doc: DOC, section: "goals", text: "first draft", ...over });

	test("the first write needs no version; a second without one, or with a stale one, is a conflict that returns the section as it stands", async () => {
		const first = await write("omp");
		expect(first).toMatchObject({ status: 200, body: { ok: true, version: 1 } });
		const blind = await write("muse", { text: "muse draft" });
		expect(blind).toMatchObject({ status: 409, body: { error: "planning-conflict", reason: "version.required", current: { version: 1, text: "first draft", writer: "omp" } } });
		const stale = await write("muse", { text: "muse draft", expected_version: 7 });
		expect(stale).toMatchObject({ status: 409, body: { reason: "version.stale", current: { version: 1 } } });
		expect((await on.planningSectionRead("muse", { scope: SCOPE, doc: DOC, section: "goals" })).body).toMatchObject({ version: 1, text: "first draft" });
	});

	test("naming the current version replaces the section and the old text is gone from the read", async () => {
		const second = await write("muse", { text: "merged draft", expected_version: 1 });
		expect(second).toMatchObject({ status: 200, body: { version: 2 } });
		expect((await on.planningSectionRead("omp", { scope: SCOPE, doc: DOC, section: "goals" })).body).toMatchObject({ version: 2, text: "merged draft", writer: "muse" });
	});

	test("two writers racing the same version: exactly one wins, the other gets a conflict, and nothing is lost", async () => {
		const results = await Promise.all([write("omp", { text: "omp edit", expected_version: 2 }), write("muse", { text: "muse edit", expected_version: 2 })]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
		const read = await on.planningSectionRead("omp", { scope: SCOPE, doc: DOC, section: "goals" });
		expect(read.body.version).toBe(3);
		expect(["omp edit", "muse edit"]).toContain(read.body.text as string);
	});

	test("different sections never conflict, and the listing names each with its version, writer and size", async () => {
		expect((await write("muse", { section: "risks", text: "risk list" })).status).toBe(200);
		const listing = await on.planningSectionRead("omp", { scope: SCOPE, doc: DOC });
		expect(listing.body.sections).toEqual([
			expect.objectContaining({ section: "goals", version: 3 }),
			expect.objectContaining({ section: "risks", version: 1, writer: "muse", chars: 9 }),
		]);
	});

	test("an oversize section is refused, not cut; a bad id and an unset flag store nothing", async () => {
		expect((await write("omp", { section: "big", text: "x".repeat(4001) })).status).toBe(400);
		expect((await write("omp", { section: "Bad Id" })).status).toBe(400);
		expect((await on.planningSectionRead("omp", { scope: SCOPE, doc: DOC, section: "big" })).status).toBe(404);
		const off = new Substrate(loadConfig({ SUBSTRATE_PG_URL: PG_URL as string }), { index, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await off.planningSectionWrite("omp", { scope: SCOPE, doc: DOC, section: "x", text: "t" })).body).toMatchObject({ error: "planning-coedit-disabled" });
		expect((await on.planningSectionWrite(null, { scope: SCOPE, doc: DOC, section: "x", text: "t" })).status).toBe(401);
	});

	test("a plain fact under the same subject prefix is not versioned by this path: only the co-edit tool opts the namespace in", async () => {
		const plain = await on.writeMemory({ scope: SCOPE, kind: "fact", subject: `planning-doc:${DOC}#plain`, text: "one", writer: "omp" }, "omp");
		const again = await on.writeMemory({ scope: SCOPE, kind: "fact", subject: `planning-doc:${DOC}#plain`, text: "two", writer: "omp" }, "omp");
		expect(plain.outcome).toBe("accepted");
		expect(again.outcome).toBe("accepted");
	});
});
