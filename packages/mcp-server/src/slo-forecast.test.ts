import { describe, expect, test } from "bun:test";
import { FORECAST_MIN_POINTS, forecastBurn } from "./slo-forecast.ts";
import type { SeriesPoint } from "./recall-telemetry.ts";

const H = 3_600_000;
const T0 = Date.parse("2026-12-16T00:00:00Z");
const series = (rates: number[], total = 100): SeriesPoint[] => rates.map((r, i) => ({ atMs: T0 + i * 0.5 * H, total, bad: Math.round(r * total) }));
const target = { objective: 0.99, windowMs: 30 * 24 * H };

describe("forecastBurn (NF26)", () => {
	test("too few points, too little traffic and a bad target are unknown, never a number", () => {
		expect(forecastBurn(series([0.01, 0.01, 0.01]), target)).toEqual({ state: "unknown", reason: "too-few-points" });
		expect(forecastBurn(series(Array(FORECAST_MIN_POINTS).fill(0.01), 1), target)).toEqual({ state: "unknown", reason: "too-little-traffic" });
		expect(forecastBurn(series(Array(8).fill(0.01)), { objective: 1, windowMs: 1 })).toEqual({ state: "unknown", reason: "invalid-target" });
		expect(forecastBurn(series(Array(8).fill(0.01)), { objective: 0.99, windowMs: 0 })).toEqual({ state: "unknown", reason: "invalid-target" });
	});
	test("a clean series is healthy and spends nothing", () => {
		const f = forecastBurn(series(Array(10).fill(0)), target);
		expect(f).toMatchObject({ state: "derived", verdict: "healthy", spent: 0, hoursToExhaustion: null });
	});
	test("a rising error rate burns sooner than a flat one", () => {
		const loose = { objective: 0.9, windowMs: 30 * 24 * H };
		const flat = forecastBurn(series(Array(12).fill(0.02)), loose);
		const rising = forecastBurn(series([0.0, 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.1, 0.11]), loose);
		if (flat.state !== "derived" || rising.state !== "derived") throw new Error("expected derived");
		expect(rising.ratePerHour).toBeGreaterThan(0);
		expect(rising.hoursToExhaustion).toBeLessThan(flat.hoursToExhaustion ?? Number.POSITIVE_INFINITY);
		expect(rising.verdict).toBe("burning");
		expect(flat.verdict).toBe("healthy");
	});
	test("a budget already spent is exhausted at zero hours; a falling trend that never spends it reads healthy", () => {
		const spent = forecastBurn(series(Array(10).fill(0.5)), target);
		expect(spent).toMatchObject({ state: "derived", verdict: "exhausted", hoursToExhaustion: 0 });
		const falling = forecastBurn(series([0.011, 0.01, 0.009, 0.008, 0.006, 0.004, 0.002, 0.001, 0, 0]), { objective: 0.5, windowMs: 100 * H });
		expect(falling).toMatchObject({ state: "derived", verdict: "healthy" });
	});
	test("input order does not matter and empty buckets are skipped", () => {
		const s = series([0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.07]);
		expect(forecastBurn([...s].reverse(), target)).toEqual(forecastBurn(s, target));
		expect(forecastBurn([...s, { atMs: T0 + 99 * H, total: 0, bad: 0 }], target)).toEqual(forecastBurn(s, target));
	});
});
