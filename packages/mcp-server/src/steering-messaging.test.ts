import { describe, expect, test } from "bun:test";
import type { SteeringRecord } from "./planning/steering.ts";
import { buildReceipts, MESSAGE_DELIVERED_ACTION, MESSAGE_INDEX_MAX, MESSAGE_QUEUED_ACTION, MESSAGE_READ_ACTION, MessageIndex, type MessageMeta, receiptBody, steeringMessagingFromEnv } from "./steering-messaging.ts";

const meta = (id: string): MessageMeta => ({ directive_id: id, from_surface: "omp", from_session: "s-a", to_surface: "muse", to_session: "s-b", repo: "acme/app", kind: "annotate", queued_at: "2026-12-19T00:00:00.000Z" });
const T = (n: number): string => new Date(Date.UTC(2026, 11, 19, 0, 0, n)).toISOString();

describe("steeringMessagingFromEnv", () => {
	test("off unless on/1/true/yes", () => {
		expect(steeringMessagingFromEnv({}).enabled).toBe(false);
		expect(steeringMessagingFromEnv({ SUBSTRATE_STEERING_MESSAGING: "1" }).enabled).toBe(true);
		expect(steeringMessagingFromEnv({ SUBSTRATE_STEERING_MESSAGING: "2" }).enabled).toBe(false);
		expect(steeringMessagingFromEnv({ SUBSTRATE_STEERING_MESSAGING: "on" }).enabled).toBe(true);
	});
});

describe("MessageIndex", () => {
	test("remembers what this process sent; first delivery is true once, and false for a stranger", () => {
		const index = new MessageIndex();
		index.remember(meta("d1"));
		expect(index.get("d1")?.to_session).toBe("s-b");
		expect(index.firstDelivery("d1")).toBe(true);
		expect(index.firstDelivery("d1")).toBe(false);
		expect(index.firstDelivery("unknown")).toBe(false);
	});
	test("the least recently used message goes first past the cap, taking its delivery mark with it", () => {
		const index = new MessageIndex();
		for (let i = 0; i < MESSAGE_INDEX_MAX; i += 1) index.remember(meta(`d${i}`));
		index.remember(meta("overflow"));
		expect(index.get("d0")).toBeUndefined();
		expect(index.get("d1")).toBeDefined();
	});
});

describe("buildReceipts", () => {
	const events = [
		{ action: MESSAGE_READ_ACTION, ts: T(30) },
		{ action: MESSAGE_QUEUED_ACTION, ts: T(1) },
		{ action: MESSAGE_DELIVERED_ACTION, ts: T(20) },
		{ action: MESSAGE_DELIVERED_ACTION, ts: T(10) },
		{ action: "something.else", ts: T(2) },
	];
	test("the earliest event of each kind, in the order a message passes through them; unrelated actions are ignored", () => {
		expect(buildReceipts(events, null)).toEqual([
			{ kind: "queued", at: T(1) },
			{ kind: "delivered", at: T(10) },
			{ kind: "read", at: T(30) },
		]);
	});
	test("a kind with no evidence is absent: nothing is inferred", () => {
		expect(buildReceipts([{ action: MESSAGE_QUEUED_ACTION, ts: T(1) }], null)).toEqual([{ kind: "queued", at: T(1) }]);
		expect(buildReceipts([], null)).toEqual([]);
	});
	test("the inbox's acknowledgement is the applied or declined receipt", () => {
		const record = (outcome: "applied" | "declined"): SteeringRecord => ({ state: "acknowledged", directive: {} as never, queuedAtMs: 0, acknowledgedAtMs: Date.UTC(2026, 11, 19, 0, 1, 0), outcome, confirmed: false });
		expect(buildReceipts(events, record("applied")).at(-1)).toEqual({ kind: "applied", at: T(60) });
		expect(buildReceipts(events, record("declined")).at(-1)).toEqual({ kind: "declined", at: T(60) });
		expect(buildReceipts(events, { state: "queued", directive: {} as never, queuedAtMs: 0 }).some((receipt) => receipt.kind === "applied")).toBe(false);
	});
});

describe("receiptBody", () => {
	test("carries the message's identity and its receipts, unsigned until the service signs it, and no message body", () => {
		const body = receiptBody(meta("d1"), [{ kind: "queued", at: T(1) }], T(5));
		expect(body).toMatchObject({ directive_id: "d1", from_surface: "omp", to_surface: "muse", repo: "acme/app", kind: "annotate", signature: null, as_of: T(5) });
		expect(Object.keys(body)).not.toContain("body");
	});
});
