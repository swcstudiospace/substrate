/**
 * Shadow-to-enforce promotion ladder for the NATS plane (v1.19 phase 129, XFD-06). No live flip inside CI: every case is a
 * snapshot and a soak reading, and the status row is the real `natsRow`.
 */
import { describe, expect, test } from "bun:test";
import type { NatsSnapshot } from "../planes/nats.ts";
import { NATS_SOAK_MIN_MESSAGES, NATS_SOAK_WINDOW_MS, natsPromotion } from "./nats-promotion.ts";
import { natsRow } from "./status.ts";

const DAY = 24 * 60 * 60 * 1_000;
const NOW = 100 * DAY;

function snap(over: Partial<NatsSnapshot> = {}): NatsSnapshot {
	return { mode: "shadow", probe: "ok", lastCall: "ok", breaker: "closed", published: 0, failed: 0, skipped: 0, ...over };
}

const fullSoak = { startedAt: NOW - NATS_SOAK_WINDOW_MS, localCommitted: 5_000, brokerAccepted: 5_000 };

describe("natsPromotion", () => {
	test("off names the step that starts the soak", () => {
		expect(natsPromotion(snap({ mode: "off", probe: null }), null, { now: NOW })).toMatchObject({ verdict: "off" });
	});

	test("no probe yet claims nothing", () => {
		expect(natsPromotion(snap({ probe: null, lastCall: null }), fullSoak, { now: NOW })).toMatchObject({ verdict: "unknown", step: null });
	});

	test("matching counts over a full window with a healthy row is ready, and the step is one env change", () => {
		const result = natsPromotion(snap(), fullSoak, { now: NOW });
		expect(result.verdict).toBe("ready");
		expect(result.step).toContain("SUBSTRATE_NATS=enforce");
		expect(result.rollback).toContain("SUBSTRATE_NATS=shadow");
	});

	test("a short window or too few messages is still soaking", () => {
		expect(natsPromotion(snap(), { ...fullSoak, startedAt: NOW - DAY }, { now: NOW })).toMatchObject({ verdict: "soaking", reasons: ["window-short"] });
		expect(natsPromotion(snap(), { ...fullSoak, localCommitted: 10, brokerAccepted: 10 }, { now: NOW })).toMatchObject({ verdict: "soaking", reasons: ["too-few-messages"] });
		expect(natsPromotion(snap(), null, { now: NOW })).toMatchObject({ verdict: "soaking", reasons: ["no-soak"] });
		expect(NATS_SOAK_MIN_MESSAGES).toBeGreaterThan(0);
	});

	test("a measured miss holds, even inside a long enough window", () => {
		expect(natsPromotion(snap(), { ...fullSoak, brokerAccepted: 4_999 }, { now: NOW })).toMatchObject({ verdict: "hold", reasons: ["count-mismatch"] });
		expect(natsPromotion(snap({ breaker: "open" }), fullSoak, { now: NOW }).verdict).toBe("hold");
		expect(natsPromotion(snap({ probe: "failed", lastCall: "failed" }), fullSoak, { now: NOW }).verdict).toBe("hold");
	});

	test("enforce with the probe-backed status row ok reads enforced; a row that is not ok prints the rollback", () => {
		const enforced = snap({ mode: "enforce" });
		expect(natsRow(enforced, "2026-12-21T00:00:00Z").state).toBe("ok");
		expect(natsPromotion(enforced, null, { now: NOW })).toMatchObject({ verdict: "enforced", step: null });
		const degraded = natsPromotion(snap({ mode: "enforce", breaker: "half-open" }), null, { now: NOW });
		expect(degraded).toMatchObject({ verdict: "enforced-degraded", reasons: ["breaker-not-closed"] });
		expect(degraded.step).toBe(degraded.rollback);
	});
});
