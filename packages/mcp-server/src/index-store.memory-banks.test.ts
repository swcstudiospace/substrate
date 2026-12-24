/**
 * Migration step 71 and the memory bank statements. Live Postgres only:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.memory-banks
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { linkBanks, MAX_EDGES_PER_BANK, type BankPolicy } from "./memory-banks.ts";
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
		const edge = { from_bank: `${RUN}-a`, to_bank: bank.bank, kind: "informs" as const, weight: 0.5, evidence_ref: null, created_by: "omp", by_operator: false };
		const write = { create: [bank], updates: [], edge };
		await index.writeMemoryBankLink(write);
		// A bank already registered keeps its owner.
		await index.writeMemoryBankLink({ ...write, create: [{ ...bank, created_by: "muse" }], updates: [{ bank: bank.bank, mission: "m" }] });
		expect(await index.readMemoryBanks([bank.bank])).toMatchObject([{ ...bank, mission: "m" }]);
		await index.writeMemoryBankLink({ ...write, updates: [], edge: { ...edge, weight: 0.7, by_operator: true } });
		expect(await index.memoryBankNeighbours([edge.from_bank], "muse")).toEqual([
			{ from_bank: edge.from_bank, to_bank: bank.bank, kind: "informs", weight: 0.7, bank_kind: "topic", repo: null, readers: ["omp", "muse"], by_operator: true },
		]);
		expect(await index.memoryBankNeighbours([edge.from_bank], "codex")).toEqual([]);
		await index.writeMemoryBankLink({ ...write, updates: [{ bank: bank.bank, readers: [] }], edge: { ...edge, weight: 0.7 } });
		expect((await index.readMemoryBanks([bank.bank]))[0]?.readers).toEqual([]);
		expect(await index.memoryBankNeighbours([edge.from_bank], "omp")).toEqual([]);
		expect((await index.listMemoryBanks("omp", 500)).map((row) => row.bank)).toContain(bank.bank);
		expect((await index.listMemoryBanks("muse", 500)).map((row) => row.bank)).not.toContain(bank.bank);
		expect(await index.listMemoryBankEdges([bank.bank], 10)).toEqual([]);
		expect(await index.listMemoryBankEdges([edge.from_bank, bank.bank], 10)).toMatchObject([{ weight: 0.7 }]);
	});

	test("concurrent links never take a bank past its edge limit, and a refused one writes nothing", async () => {
		const policy: BankPolicy = { mode: "enforce", grants: [], prefix: "sub-", fanout: [] };
		const operator = { writer: "omp", isOperator: true };
		const from = `${RUN}-full`;
		const link = (to_bank: string, weight: number) => linkBanks(index, policy, operator, { from_bank: from, to_bank, kind: "informs", weight });
		const targets = Array.from({ length: MAX_EDGES_PER_BANK + 8 }, (_, n) => `${RUN}-t${n}`);
		const replies = await Promise.all(targets.map((to) => link(to, 0.5)));
		const refused = targets.filter((_, n) => !replies[n]?.ok);
		expect(refused).toHaveLength(8);
		expect(replies.filter((reply) => !reply.ok && reply.reason === "edge-limit")).toHaveLength(8);
		expect(await index.readMemoryBanks(refused)).toEqual([]);
		expect(await raw`select 1 from memory_bank_edges where from_bank = ${from}`).toHaveLength(MAX_EDGES_PER_BANK);
		// An edge already there is still updated at the limit.
		const kept = targets.find((to) => !refused.includes(to));
		expect((await link(defined(kept, "a linked target"), 0.9)).ok).toBe(true);
		// Rows that arrived without a link do not widen what one recall reads.
		for (const to of refused) {
			await raw`insert into memory_banks (bank, kind, readers, created_by) values (${to}, 'topic', array['omp'], 'omp')`;
			await raw`insert into memory_bank_edges (from_bank, to_bank, kind, created_by) values (${from}, ${to}, 'informs', 'omp')`;
		}
		expect(await index.memoryBankNeighbours([from], "omp")).toHaveLength(MAX_EDGES_PER_BANK);
	});
});
