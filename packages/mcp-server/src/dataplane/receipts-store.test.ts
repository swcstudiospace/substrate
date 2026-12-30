import { describe, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import { findCounter, SubstrateInstruments, sumCounter } from "@substrate/observability";
import { loadConfig } from "../config.ts";
import { Substrate } from "../service.ts";
import { applicableMigrationSteps } from "../index-migrations.ts";
import { IndexStore } from "../index-store.ts";
import type { ToolCallReceipt } from "./contracts.ts";
import { receiptEvent } from "./fixtures.testkit.ts";
import { buildToolCallReceipt } from "./receipts.ts";
import { PostgresToolReceiptStore, ReceiptWriter } from "./receipts-store.ts";

const receipt = buildToolCallReceipt(receiptEvent()) as ToolCallReceipt;

describe("the receipt writer", () => {
	test("the table's migration runs only with its opt-in", () => {
		const named = (optIns: Parameters<typeof applicableMigrationSteps>[0]) => applicableMigrationSteps(optIns).some((step) => step.name === "tool_call_receipts");
		expect(named({})).toBe(false);
		expect(named({ "tool-receipts": true })).toBe(true);
	});

	test("drops and counts what is over capacity", async () => {
		const gate = Promise.withResolvers<boolean>();
		const writer = new ReceiptWriter({ insert: () => gate.promise }, 1);
		writer.record(receipt);
		writer.record(receipt);
		gate.resolve(true);
		await writer.idle();
		expect(writer.counts()).toEqual({ written: 1, failed: 0, dropped: 1 });
	});

	test("captured, duplicate, dropped and refused receipts each raise their own counter", async () => {
		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			const instruments = new SubstrateInstruments();
			const total = (name: string) => {
				const counter = findCounter(instruments.snapshot(), `substrate.receipts.${name}`);
				return counter === null ? 0 : sumCounter(counter, {});
			};
			const answers = [Promise.resolve(true), Promise.resolve(false), Promise.reject(new Error("down"))];
			const writer = new ReceiptWriter({ insert: () => answers.shift() ?? Promise.resolve(true) }, 3, (result, r) => instruments.recordReceipt({ surface: r.surface, result }));
			for (let i = 0; i < 4; i += 1) writer.record(receipt);
			await writer.idle();
			expect([total("captured"), total("duplicate"), total("dropped")]).toEqual([1, 1, 2]);

			const substrate = new Substrate(
				loadConfig({ SUBSTRATE_TOOL_RECEIPTS: "on" }),
				{ index: { toolReceiptStore: () => ({ insert: async () => true }) } as never, greptime: null, steering: { history: null, liveSessions: null } },
				{ toolReceipt: (sample) => instruments.recordReceipt(sample) },
			);
			const event = receiptEvent();
			substrate["noteDataPlane"]({ ...event, payload: { action: "tool.receipt" } });
			expect(total("refused")).toBe(1);
		} finally {
			stderr.mockRestore();
		}
	});

	test("a failing store is counted and never thrown", async () => {
		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			const writer = new ReceiptWriter({ insert: () => Promise.reject(new Error("down")) });
			writer.record(receipt);
			await writer.idle();
			expect(writer.counts()).toEqual({ written: 0, failed: 1, dropped: 0 });
		} finally {
			stderr.mockRestore();
		}
	});
});

/**
 * The statements the store sends, as Postgres would run them under read committed: an insert sees what was committed
 * when it started, and an advisory lock is held to the end of its transaction.
 */
function fakeSql(): { sql: SQL; rows: { receipt_id: unknown; started_at: unknown }[] } {
	const rows: { receipt_id: unknown; started_at: unknown }[] = [];
	const locks = new Map<unknown, Promise<void>>();
	const sql = {
		unsafe: async () => [{}],
		begin: async (_options: string, work: (tx: unknown) => Promise<unknown>) => {
			const held: Array<() => void> = [];
			const writes: typeof rows = [];
			const tx = async (strings: TemplateStringsArray, ...values: unknown[]) => {
				if (strings.join("?").includes("pg_advisory_xact_lock")) {
					const before = locks.get(values[0]);
					const lock = Promise.withResolvers<void>();
					locks.set(values[0], lock.promise);
					await before;
					held.push(lock.resolve);
					return [];
				}
				const exists = rows.some((row) => row.receipt_id === values[0]);
				await Bun.sleep(1);
				if (!exists) writes.push({ receipt_id: values[0], started_at: values[5] });
				return exists ? [] : [{ receipt_id: values[0] }];
			};
			try {
				const result = await work(tx);
				rows.push(...writes);
				return result;
			} finally {
				for (const release of held) release();
			}
		},
	};
	return { sql: sql as unknown as SQL, rows };
}

describe("the Postgres receipt store", () => {
	test("two concurrent captures of one call with different times make one row", async () => {
		const { sql, rows } = fakeSql();
		const store = new PostgresToolReceiptStore(sql);
		const added = await Promise.all([store.insert(receipt), store.insert({ ...receipt, started_at: "2026-12-28T11:00:00.000Z" })]);
		expect(rows.length).toBe(1);
		expect(added.filter(Boolean).length).toBe(1);
	});

	test("without TimescaleDB the table stays plain, rows are still written and it is reported once", async () => {
		const stderr = spyOn(process.stderr, "write").mockImplementation(() => true);
		try {
			const statements: string[] = [];
			const { sql, rows } = fakeSql();
			Object.assign(sql, {
				unsafe: async (statement: string) => {
					statements.push(statement);
					return [];
				},
			});
			const store = new PostgresToolReceiptStore(sql);
			await store.insert(receipt);
			await store.insert({ ...receipt, receipt_id: "tcr_other" });
			expect(rows.length).toBe(2);
			expect(statements.some((statement) => statement.includes("create_hypertable"))).toBe(false);
			expect(stderr.mock.calls.filter(([line]) => String(line).includes("TimescaleDB is not installed")).length).toBe(1);
		} finally {
			stderr.mockRestore();
		}
	});
});

const url = process.env.SUBSTRATE_TEST_PG_URL;

describe.skipIf(!url)("tool_call_receipts in Postgres", () => {
	test("one receipt id is one row, however often it is captured", async () => {
		const index = new IndexStore(url as string, { migrationOptIns: { "tool-receipts": true } });
		const sql = new SQL(url as string);
		const own = { ...receipt, receipt_id: `tcr_test_${process.pid}_${Date.now()}` };
		try {
			await index.migrate();
			const store = index.toolReceiptStore();
			await store.insert(own);
			await store.insert(own);
			await store.insert({ ...own, started_at: "2026-12-28T11:00:00.000Z" });
			const rows = await sql`select args_keys from tool_call_receipts where receipt_id = ${own.receipt_id}`;
			expect(rows.length).toBe(1);
		} finally {
			await sql`delete from tool_call_receipts where receipt_id = ${own.receipt_id}`.catch(() => undefined);
			await sql.close();
			await index.close();
		}
	});
});
