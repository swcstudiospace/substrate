/**
 * The conformance runner's Postgres driver, proven against a real
 * Postgres with the same behaviours the in-memory driver passes
 * (`loop-conformance.test.ts`). These skip unless a database is
 * given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-conformance.pg
 *
 * The tables are the real migrations (steps 59–60), reached through
 * `IndexStore.conformance()` — whose corpus loader reads this
 * store's own contract registry, so the evaluation below runs
 * against the corpus row the registry verified, end to end over
 * SQL. Point the variable at a disposable database.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import type { LoopConformance } from "./loop-conformance.ts";
import { UT_CONFORMANCE_CORPUS_DIGEST, UT_LOOP_CONTRACT } from "./loop-conformance.fixtures.ts";
import { LOOP_CONTRACT_UT_ADMISSION, substrateMappedTable, UT_CORPUS_REGISTRATION } from "./loop-conformance-seed.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();

const describeLive = PG_URL ? describe : describe.skip;

describeLive("the conformance runner against a live index", () => {
	let index: IndexStore;
	let conformance: LoopConformance;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		const registry = index.contractRegistry();
		await registry.registerContractVersion({
			contract_id: "loop-contract",
			major: 1,
			minor: 0,
			admission: { admitted_by: LOOP_CONTRACT_UT_ADMISSION },
		});
		await registry.registerCorpus(UT_CORPUS_REGISTRATION);
		conformance = index.conformance();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("submit + evaluate hold over SQL, verdicts read back with their failing walks", async () => {
		const reference = await conformance.submitTable({
			project: "claude-ultrathink",
			table_name: "loop-contract",
			contract_id: "loop-contract",
			table_version: "1",
			table: UT_LOOP_CONTRACT,
		});
		const pass = await conformance.evaluate(reference.submission_id, { contract_id: "loop-contract", corpus_version: 1 });
		expect(pass.outcome).toBe("pass");
		expect(pass.walks_passed).toBe(130);
		expect(pass.corpus_digest).toBe(UT_CONFORMANCE_CORPUS_DIGEST);

		const substrate = await conformance.submitTable({
			project: "agent-substrate",
			table_name: "loop-phase-states",
			contract_id: "loop-contract",
			table_version: "1",
			table: substrateMappedTable(),
		});
		const fail = await conformance.evaluate(substrate.submission_id, { contract_id: "loop-contract", corpus_version: 1 });
		expect(fail.outcome).toBe("fail");
		expect(fail.failing_walks.map((failure) => failure.walk_id)).toContain("scenario-htil-round-trip");

		// Re-evaluation is a new verdict row, never an edit — so on a reused database this
		// run's verdict is found by its id among the submission's fail verdicts.
		const fails = await conformance.verdicts({ submission_id: substrate.submission_id, outcome: "fail" });
		const mine = fails.find((verdict) => verdict.verdict_id === fail.verdict_id);
		expect(mine).toBeDefined();
		// The failing walk round-trips through jsonb intact: id, reason, and the walk's steps.
		const htil = mine?.failing_walks.find((failure) => failure.walk_id === "scenario-htil-round-trip");
		expect(htil?.reason).toContain("step 0");
		expect(htil?.walk.steps.length).toBeGreaterThan(0);

		const byProject = await conformance.verdicts({ project: "claude-ultrathink", submission_id: reference.submission_id });
		expect(byProject.map((verdict) => verdict.verdict_id)).toContain(pass.verdict_id);
		expect(byProject.every((verdict) => verdict.outcome === "pass")).toBe(true);

		// The per-surface aggregate runs in SQL: one row per named submitter, integer counts, never a submission without a surface.
		const counts = await conformance.verdictCountsBySubmitter();
		expect(counts.every((row) => row.submitted_by !== "" && Number.isInteger(row.pass) && Number.isInteger(row.fail) && row.pass + row.fail > 0)).toBe(true);
		expect(new Set(counts.map((row) => row.submitted_by)).size).toBe(counts.length);
	});
});
