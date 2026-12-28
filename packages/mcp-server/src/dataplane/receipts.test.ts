import { describe, expect, test } from "bun:test";
import { receiptId } from "./contracts.ts";
import { event, receiptEvent } from "./fixtures.testkit.ts";
import { buildToolCallReceipt } from "./receipts.ts";

describe("building a receipt", () => {
	test("stamps identity, member and ledger position on a valid capture", () => {
		expect(buildToolCallReceipt(receiptEvent())).toMatchObject({
			v: 1,
			receipt_id: receiptId("omp", "s-1", "call-1"),
			member: "substrate",
			surface: "omp",
			session_id: "s-1",
			repo: "acme/app",
			event_id: "evt_1",
			event_hash: "a".repeat(64),
			tool: "mcp__substrate__events_query",
		});
	});

	test("a replayed capture names the same receipt", () => {
		expect(buildToolCallReceipt(receiptEvent({ id: "evt_2" }))?.receipt_id).toBe(buildToolCallReceipt(receiptEvent())?.receipt_id as string);
	});

	test("is null for another event, an invalid capture or no session", () => {
		expect(buildToolCallReceipt(event())).toBeNull();
		expect(buildToolCallReceipt(receiptEvent({}, { outcome: "maybe" }))).toBeNull();
		expect(buildToolCallReceipt(receiptEvent({ session_id: null }))).toBeNull();
	});
});
