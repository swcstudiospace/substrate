import { describe, expect, test } from "bun:test";
import { CLOCK_SKEW_THRESHOLD_MS, classifyRows, clockState, stampState } from "./clock-skew.ts";

const NOW = Date.parse("2026-12-22T00:00:00.000Z");

describe("clock-skew guard (XFD-37)", () => {
	test("a source clock past the threshold is degraded-skew in either direction; the threshold itself is ok", () => {
		expect(clockState(NOW + CLOCK_SKEW_THRESHOLD_MS + 1, NOW)).toBe("degraded-skew");
		expect(clockState(NOW - CLOCK_SKEW_THRESHOLD_MS - 1, NOW)).toBe("degraded-skew");
		expect(clockState(NOW + CLOCK_SKEW_THRESHOLD_MS, NOW)).toBe("ok");
		expect(clockState(NOW - CLOCK_SKEW_THRESHOLD_MS, NOW)).toBe("ok");
	});

	test("an unread clock is unknown, never ok", () => {
		expect(clockState(null, NOW)).toBe("unknown");
		expect(clockState(Number.NaN, NOW)).toBe("unknown");
		expect(stampState(null, NOW)).toBe("unknown");
	});

	test("a future stamp is skew; an old stamp is only old", () => {
		expect(stampState(NOW + 60_000, NOW)).toBe("degraded-skew");
		expect(stampState(NOW - 86_400_000, NOW)).toBe("ok");
	});

	test("a skewed source marks every row it wrote, and a healthy one marks only the impossible stamps", () => {
		const rows = [{ id: "a", tsMs: NOW - 1000 }, { id: "b", tsMs: NOW + 120_000 }];
		expect(classifyRows(rows, { observedNowMs: NOW, sourceNowMs: NOW + 120_000 }).map((r) => r.clock)).toEqual(["degraded-skew", "degraded-skew"]);
		expect(classifyRows(rows, { observedNowMs: NOW, sourceNowMs: NOW }).map((r) => r.clock)).toEqual(["ok", "degraded-skew"]);
		// The threshold is the caller's to widen.
		expect(classifyRows(rows, { observedNowMs: NOW, sourceNowMs: NOW, thresholdMs: 200_000 }).map((r) => r.clock)).toEqual(["ok", "ok"]);
	});
});
