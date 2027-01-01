import { describe, expect, test } from "bun:test";
import { announcement, eventDedupeKey, eventOutboxFromEnv, eventSubject, planSweep } from "./event-outbox.ts";

describe("settings", () => {
	test("on for 1, true, yes or on; the sweep defaults to 5 minutes, 0 turns it off and the rest is clamped", () => {
		expect(eventOutboxFromEnv({})).toEqual({ enabled: false, sweepS: 300 });
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX: " ON " }).enabled).toBe(true);
		for (const on of ["1", "true", "yes"]) expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX: on }).enabled).toBe(true);
		for (const off of ["onn", "enabled", "2", "", "off", "0"]) expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX: off }).enabled).toBe(false);
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX_SWEEP_S: "0" }).sweepS).toBe(0);
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX_SWEEP_S: "5" }).sweepS).toBe(30);
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX_SWEEP_S: "999999" }).sweepS).toBe(86_400);
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX_SWEEP_S: "x" }).sweepS).toBe(300);
		expect(eventOutboxFromEnv({ SUBSTRATE_EVENT_OUTBOX_SWEEP_S: "-3" }).sweepS).toBe(300);
	});
});

describe("announcement", () => {
	test("one subject per kind, the id and nothing of the content in the payload, a dedupe key from the id", () => {
		const note = announcement({ id: "evt_aa", kind: "tool.call", ts: "2026-12-20T00:00:00.000Z" });
		expect(note).toEqual({ dedupeKey: "evt:evt_aa", subject: "fabric.ledger.event.tool.call", payload: { v: 1, id: "evt_aa", kind: "tool.call", ts: "2026-12-20T00:00:00.000Z" } });
		expect(eventSubject("note")).toBe("fabric.ledger.event.note");
		expect(eventDedupeKey("evt_x")).toBe("evt:evt_x");
	});
});

describe("planSweep", () => {
	test("the events the outbox does not hold are missing, in order", () => {
		const plan = planSweep(["evt_a", "evt_b", "evt_c"], new Set(["evt:evt_b"]));
		expect(plan).toEqual({ examined: 3, missing: ["evt_a", "evt_c"] });
		expect(planSweep([], new Set())).toEqual({ examined: 0, missing: [] });
	});
});
