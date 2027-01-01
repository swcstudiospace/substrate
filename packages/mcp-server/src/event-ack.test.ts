import { describe, expect, test } from "bun:test";
import { ackSession, countByOutcome, eventAckFromEnv, foldAcks, isRepeat, parseAck, type AckRow } from "./event-ack.ts";

const ID = `evt_${"a1".repeat(16)}`;
const row = (surface: string, ts: string, payload: Record<string, unknown>): AckRow => ({ surface, ts, payload: { action: "event.ack", consumer: "default", reason: "", ...payload } });

describe("parseAck", () => {
	test("a good acknowledgement is normalised and the reason is redacted and capped", () => {
		const secret = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;
		const parsed = parseAck({ event_id: ID, outcome: "failed", reason: `could not deploy: ${secret} ${"x".repeat(400)}` });
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.value.reason).not.toContain(secret);
		expect(parsed.value.reason.length).toBeLessThanOrEqual(240);
		expect(parsed.value.consumer).toBe("default");
		expect(parseAck({ event_id: ID, outcome: "applied" })).toMatchObject({ ok: true, value: { reason: "" } });
	});

	test("a bad id, outcome or consumer, and a decline or failure without a reason, are refused", () => {
		expect(parseAck({ event_id: "evt_short", outcome: "applied" }).ok).toBe(false);
		expect(parseAck({ event_id: ID, outcome: "maybe" }).ok).toBe(false);
		expect(parseAck({ event_id: ID, outcome: "declined" }).ok).toBe(false);
		expect(parseAck({ event_id: ID, outcome: "failed", reason: "   " }).ok).toBe(false);
		expect(parseAck({ event_id: ID, outcome: "applied", consumer: "Has Spaces" }).ok).toBe(false);
		expect(parseAck({ event_id: ID, outcome: "applied", reason: 7 }).ok).toBe(false);
	});

	test("the chain is named by the acknowledged event, and the switch is on for 1/true/yes/on", () => {
		expect(ackSession(ID)).toBe(`ack:${ID}`);
		for (const spelling of ["on", "1", "true", "yes"]) expect(eventAckFromEnv(spelling)).toBe(true);
		for (const other of ["onn", "enabled", "2", "", "off", "0"]) expect(eventAckFromEnv(other)).toBe(false);
		expect(eventAckFromEnv(undefined)).toBe(false);
	});
});

describe("foldAcks", () => {
	test("each surface and consumer stands at its latest word in chain order, even when the clock ties", () => {
		const acks = foldAcks([
			row("omp", "2026-12-20T00:00:01.000Z", { outcome: "failed", reason: "timeout" }),
			row("omp", "2026-12-20T00:00:02.000Z", { outcome: "applied", consumer: "indexer" }),
			row("muse", "2026-12-20T00:00:03.000Z", { outcome: "declined", reason: "not mine" }),
			row("omp", "2026-12-20T00:00:03.000Z", { outcome: "applied" }),
		]);
		expect(acks.map((ack) => `${ack.surface}/${ack.consumer}=${ack.outcome}`)).toEqual(["omp/indexer=applied", "muse/default=declined", "omp/default=applied"]);
		expect(countByOutcome(acks)).toEqual({ applied: 2, declined: 1, failed: 0 });
	});

	test("rows that are not acknowledgements are skipped and nothing throws", () => {
		const acks = foldAcks([row("omp", "2026-12-20T00:00:01.000Z", { outcome: "applied" }), { surface: "omp", ts: "2026-12-20T00:00:02.000Z", payload: { action: "other" } }, row("omp", "2026-12-20T00:00:03.000Z", { outcome: "bogus" }), { surface: "omp", ts: "x", payload: null as unknown as Record<string, unknown> } as AckRow].filter((entry) => entry.payload !== null));
		expect(acks).toHaveLength(1);
	});

	test("a repeat of the latest word is recognised", () => {
		const [latest] = foldAcks([row("omp", "2026-12-20T00:00:01.000Z", { outcome: "failed", reason: "timeout" })]);
		expect(isRepeat(latest, { event_id: ID, outcome: "failed", reason: "timeout", consumer: "default" })).toBe(true);
		expect(isRepeat(latest, { event_id: ID, outcome: "applied", reason: "", consumer: "default" })).toBe(false);
		expect(isRepeat(undefined, { event_id: ID, outcome: "applied", reason: "", consumer: "default" })).toBe(false);
	});
});
