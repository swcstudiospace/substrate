/**
 * The clock-skew guard on cross-plane timestamps (v1.19 phase 132, XFD-37). Pure, report-only.
 *
 * A plane's timestamp is only as good as the clock that wrote it. Two readings can prove a clock wrong:
 *   - the plane's own "now" against ours, read at the same moment ({@link clockState}): skew in either direction;
 *   - a row stamped later than the moment we read it ({@link stampState}): the writer's clock runs ahead.
 * An OLD stamp proves nothing (the row may simply be old), so it is never called skew; the plane's own clock is what
 * catches a clock that runs behind. A skewed reading is marked `degraded-skew`, never clamped to zero and trusted.
 */

/** The skew two hosts under NTP never reach; the consistency verifier's ledger comparison allows the same. */
export const CLOCK_SKEW_THRESHOLD_MS = 30_000;

export type ClockState = "ok" | "degraded-skew" | "unknown";

/** `sourceNowMs` is the plane's clock, `observedNowMs` ours. A missing or non-finite reading is `unknown`, never `ok`. */
export function clockState(sourceNowMs: number | null, observedNowMs: number, thresholdMs: number = CLOCK_SKEW_THRESHOLD_MS): ClockState {
	if (sourceNowMs === null || !Number.isFinite(sourceNowMs) || !Number.isFinite(observedNowMs)) return "unknown";
	return Math.abs(sourceNowMs - observedNowMs) > thresholdMs ? "degraded-skew" : "ok";
}

/** One row's stamp, read at `observedNowMs`. */
export function stampState(stampMs: number | null, observedNowMs: number, thresholdMs: number = CLOCK_SKEW_THRESHOLD_MS): ClockState {
	if (stampMs === null || !Number.isFinite(stampMs) || !Number.isFinite(observedNowMs)) return "unknown";
	return stampMs - observedNowMs > thresholdMs ? "degraded-skew" : "ok";
}

/** Marks each row. A plane whose own clock is skewed marks every row it wrote, however plausible the stamp looks. */
export function classifyRows<T extends { tsMs: number }>(
	rows: readonly T[],
	clock: { observedNowMs: number; sourceNowMs: number | null; thresholdMs?: number },
): Array<T & { clock: ClockState }> {
	const plane = clockState(clock.sourceNowMs, clock.observedNowMs, clock.thresholdMs);
	return rows.map((row) => ({ ...row, clock: plane === "degraded-skew" ? plane : stampState(row.tsMs, clock.observedNowMs, clock.thresholdMs) }));
}
