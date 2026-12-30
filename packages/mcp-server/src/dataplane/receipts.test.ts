import { describe, expect, test } from "bun:test";
import { CAPTURE_LIMITS, parseToolCallCapture, receiptId } from "./contracts.ts";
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

describe("parsing a reported capture", () => {
	const payload = receiptEvent().payload;

	test("a 201 character call_id is refused by name", () => {
		expect(parseToolCallCapture({ ...payload, call_id: "c".repeat(CAPTURE_LIMITS.id) }).ok).toBe(true);
		expect(parseToolCallCapture({ ...payload, call_id: "c".repeat(201) })).toEqual({ ok: false, problem: "call_id" });
	});

	test("unknown keys are dropped", () => {
		const parsed = parseToolCallCapture({ ...payload, raw_args: { token: "secret" } });
		expect(parsed.ok).toBe(true);
		expect(parsed).not.toHaveProperty("value.raw_args");
		expect(parsed).not.toHaveProperty("value.action");
	});
});
