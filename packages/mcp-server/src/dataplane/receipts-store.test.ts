import { describe, expect, spyOn, test } from "bun:test";
import { SQL } from "bun";
import { applicableMigrationSteps } from "../index-migrations.ts";
import { IndexStore } from "../index-store.ts";
import type { ToolCallReceipt } from "./contracts.ts";
import { receiptEvent } from "./fixtures.testkit.ts";
import { buildToolCallReceipt } from "./receipts.ts";
import { ReceiptWriter } from "./receipts-store.ts";

const receipt = buildToolCallReceipt(receiptEvent()) as ToolCallReceipt;

describe("the receipt writer", () => {
	test("the table's migration runs only with its opt-in", () => {
		const named = (optIns: Parameters<typeof applicableMigrationSteps>[0]) => applicableMigrationSteps(optIns).some((step) => step.name === "tool_call_receipts");
		expect(named({})).toBe(false);
		expect(named({ "tool-receipts": true })).toBe(true);
	});

	test("drops and counts what is over capacity", async () => {
		const gate = Promise.withResolvers<void>();
		const writer = new ReceiptWriter({ insert: () => gate.promise }, 1);
		writer.record(receipt);
		writer.record(receipt);
		gate.resolve();
		await writer.idle();
		expect(writer.counts()).toEqual({ written: 1, failed: 0, dropped: 1 });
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
