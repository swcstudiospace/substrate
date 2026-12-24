/**
 * Migration step 71 and the memory bank statements. Live Postgres only:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.memory-banks
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = `sub-topic-ut${Date.now().toString(36)}`;
const describeLive = PG_URL ? describe : describe.skip;

describeLive("memory banks in the index", () => {
	let raw: SQL;
	let index: IndexStore;

	beforeAll(async () => {
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
	});

	afterAll(async () => {
		await raw`delete from memory_bank_edges where from_bank like ${`${RUN}%`}`;
		await raw`delete from memory_banks where bank like ${`${RUN}%`}`;
		await raw.close();
		await index.close();
	});

	test("step 71 runs again over its own tables", async () => {
		await raw`delete from schema_migrations where version = 71`;
		await index.migrate();
		expect(await raw`select version from schema_migrations where version = 71`).toHaveLength(1);
	});

	test("banks, readers and edges round-trip", async () => {
		const bank = { bank: `${RUN}-b`, kind: "topic" as const, repo: null, mission: null, readers: ["omp", "muse"], created_by: "omp" };
		await index.createMemoryBank(bank);
		await index.createMemoryBank({ ...bank, created_by: "muse" });
		await index.updateMemoryBank(bank.bank, { mission: "m" });
		expect(await index.readMemoryBanks([bank.bank])).toMatchObject([{ ...bank, mission: "m" }]);
		await index.updateMemoryBank(bank.bank, { readers: [] });
		const edge = { from_bank: `${RUN}-a`, to_bank: bank.bank, kind: "informs" as const, weight: 0.5, evidence_ref: null, created_by: "omp" };
		await index.upsertMemoryBankEdge(edge);
		await index.upsertMemoryBankEdge({ ...edge, weight: 0.7 });
		expect(await index.memoryBankNeighbours([edge.from_bank])).toEqual([
			{ from_bank: edge.from_bank, to_bank: bank.bank, kind: "informs", weight: 0.7, bank_kind: "topic", repo: null, readers: [] },
		]);
	});
});
