/**
 * The SLO burn forecaster (v1.18 phase 122, NF26) over the ClickHouse degraded-rate series. A least-squares line through the
 * recent per-bucket error rates, projected forward, says when the error budget would be spent if the trend held. The answer is
 * labelled `derived`: a trend, not a promise. With too few points, or too little traffic, it says `unknown`, never a number.
 */
import type { SeriesPoint } from "./recall-telemetry.ts";

export interface SloTarget {
	/** The success objective, e.g. 0.99: the budget is 1 - objective of requests. */
	objective: number;
	/** The window the budget covers, ms. */
	windowMs: number;
}

export type Forecast =
	| { state: "unknown"; reason: "too-few-points" | "too-little-traffic" | "invalid-target" }
	| {
			state: "derived";
			/** Budget spent so far in the series, as a fraction of the window's budget (1 = spent). */
			spent: number;
			/** Slope of the error rate per hour, from the fit. */
			ratePerHour: number;
			/** The fitted current error rate. */
			currentRate: number;
			/** Hours until the budget is spent at the fitted trend; 0 when already spent; null when the trend never spends it. */
			hoursToExhaustion: number | null;
			verdict: "healthy" | "burning" | "exhausted";
	  };

export const FORECAST_MIN_POINTS = 6;
export const FORECAST_MIN_REQUESTS = 50;

/** Least squares of `rate = a + b * t` over `(t hours, rate)` points. */
function fit(points: readonly { t: number; y: number }[]): { a: number; b: number } {
	const n = points.length;
	const mt = points.reduce((s, p) => s + p.t, 0) / n;
	const my = points.reduce((s, p) => s + p.y, 0) / n;
	let num = 0;
	let den = 0;
	for (const p of points) {
		num += (p.t - mt) * (p.y - my);
		den += (p.t - mt) ** 2;
	}
	const b = den === 0 ? 0 : num / den;
	return { a: my - b * mt, b };
}

export function forecastBurn(series: readonly SeriesPoint[], target: SloTarget): Forecast {
	if (!(target.objective > 0 && target.objective < 1) || !(target.windowMs > 0)) return { state: "unknown", reason: "invalid-target" };
	const usable = series.filter((p) => p.total > 0 && Number.isFinite(p.atMs)).sort((x, y) => x.atMs - y.atMs);
	if (usable.length < FORECAST_MIN_POINTS) return { state: "unknown", reason: "too-few-points" };
	const requests = usable.reduce((s, p) => s + p.total, 0);
	if (requests < FORECAST_MIN_REQUESTS) return { state: "unknown", reason: "too-little-traffic" };
	const bad = usable.reduce((s, p) => s + p.bad, 0);
	const budget = 1 - target.objective;
	const spent = bad / requests / budget;
	const t0 = (usable[0] as SeriesPoint).atMs;
	const { a, b } = fit(usable.map((p) => ({ t: (p.atMs - t0) / 3_600_000, y: p.bad / p.total })));
	const tNow = ((usable[usable.length - 1] as SeriesPoint).atMs - t0) / 3_600_000;
	const currentRate = Math.max(0, a + b * tNow);
	if (spent >= 1) return { state: "derived", spent, ratePerHour: b, currentRate, hoursToExhaustion: 0, verdict: "exhausted" };
	// The remaining budget, in error-rate-hours, is consumed at the projected rate; solve for the time it lasts.
	const windowH = target.windowMs / 3_600_000;
	const remaining = (1 - spent) * budget * windowH;
	let hours: number | null = null;
	if (currentRate > 0 || b > 0) {
		// integral of max(0, currentRate + b*s) ds from 0 to H = remaining
		if (b === 0) hours = remaining / currentRate;
		else if (b > 0) hours = (-currentRate + Math.sqrt(currentRate ** 2 + 2 * b * remaining)) / b;
		else {
			const peak = currentRate > 0 ? currentRate ** 2 / (-2 * b) : 0;
			hours = peak >= remaining ? (-currentRate + Math.sqrt(currentRate ** 2 + 2 * b * remaining)) / b : null;
		}
	}
	const burning = hours !== null && hours < windowH;
	return { state: "derived", spent, ratePerHour: b, currentRate, hoursToExhaustion: hours, verdict: burning ? "burning" : "healthy" };
}
