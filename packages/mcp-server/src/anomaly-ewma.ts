/**
 * Anomaly detection over per-source latency and error rate (v1.17 phase 117, MF29).
 *
 * `observe` is a pure EWMA z-score detector for one numeric series. It keeps an exponentially weighted mean and variance,
 * scores each new value against the distribution the series had before it, and alerts when |z| reaches the threshold. A
 * series is armed until it alerts and re-arms only once |z| falls below half the threshold (hysteresis), so a sustained
 * spike alerts once rather than once per sample. Warm-up: the first `warmup` values never alert. Numbers only: no I/O, no
 * clock. A variance of zero (a flat series) is floored at `ANOMALY_VARIANCE_FLOOR`, so z stays finite.
 *
 * `runAnomalyScan` feeds the detector from the per-source rows of the Timescale continuous aggregate
 * `ANOMALY_SERIES_AGGREGATE` (`fabric_source_metrics_5m`). The aggregate is named here and read through `SeriesReader`; this
 * module does not create it (no migration). It publishes one alert per fired series on `fabric.alert.anomaly` through the
 * injected `Publish`, which is the MF1 fabric alert path (`natsPublisher`). Every read and publish runs under a deadline.
 * A failed or late read is `unavailable` and publishes nothing; a failed publish is counted and never thrown.
 *
 * Flag `SUBSTRATE_ANOMALY_DETECT`, default off: a state built with `enabled: false` makes the scan return `skipped` before
 * it touches the reader or the publish.
 */
import { DEFAULT_ERROR_BURN_TARGET, errorBurnRate } from "@substrate/observability";
import type { Publish } from "./fabric-outbox.ts";
import { SYSTEM_TIMERS, withDeadline } from "./recall-snapshot.ts";

/** The Timescale continuous aggregate the per-source series are read from. Named, not created: its migration is out of this phase. */
export const ANOMALY_SERIES_AGGREGATE = "fabric_source_metrics_5m";
/** The subject every anomaly alert is published on. */
export const ANOMALY_SUBJECT = "fabric.alert.anomaly";

export const ANOMALY_DEFAULT_ALPHA = 0.2;
export const ANOMALY_DEFAULT_WARMUP = 20;
export const ANOMALY_DEFAULT_THRESHOLD = 4;
/**
 * Variance floor, in squared series units. A flat series has zero variance; dividing by its square root would be a division
 * by zero, so the floor stands in (a standard deviation of 1e-4.5 in the series' own unit). A step away from a flat series
 * therefore reads as a very large z, which is the intended alert on a step.
 */
export const ANOMALY_VARIANCE_FLOOR = 1e-9;

export interface EwmaOptions {
	/** Smoothing factor in (0, 1]: the weight of the newest value. Default 0.2. */
	alpha?: number | undefined;
	/** Values before any alert may fire. Default 20. */
	warmup?: number | undefined;
	/** |z| at or above which an armed series alerts. Default 4. */
	threshold?: number | undefined;
}

export interface EwmaState {
	readonly alpha: number;
	readonly warmup: number;
	readonly threshold: number;
	/** Values folded in so far. */
	readonly count: number;
	readonly mean: number;
	readonly variance: number;
	readonly armed: boolean;
}

export interface EwmaStep {
	state: EwmaState;
	/**
	 * The score of this value against the state before it. `null` when there was no prior distribution (the first value)
	 * or the value is not finite.
	 */
	z: number | null;
	alert: boolean;
}

/** A fresh series state. Throws a RangeError on a bad option: a configuration error, not a runtime one. */
export function newEwmaState(options: EwmaOptions = {}): EwmaState {
	const alpha = options.alpha ?? ANOMALY_DEFAULT_ALPHA;
	const warmup = options.warmup ?? ANOMALY_DEFAULT_WARMUP;
	const threshold = options.threshold ?? ANOMALY_DEFAULT_THRESHOLD;
	if (!(Number.isFinite(alpha) && alpha > 0 && alpha <= 1)) throw new RangeError("EWMA alpha must be in (0, 1]");
	if (!(Number.isInteger(warmup) && warmup >= 0)) throw new RangeError("EWMA warm-up must be a non-negative integer");
	if (!(Number.isFinite(threshold) && threshold > 0)) throw new RangeError("EWMA threshold must be a positive number");
	return { alpha, warmup, threshold, count: 0, mean: 0, variance: 0, armed: true };
}

/**
 * Folds one value into a series. The value is scored against the state before it, so a spike does not inflate its own
 * baseline before it is judged. A non-finite value changes nothing and never alerts.
 */
export function observe(state: EwmaState, value: number): EwmaStep {
	if (!Number.isFinite(value)) return { state, z: null, alert: false };
	if (state.count === 0) {
		return { state: { ...state, count: 1, mean: value, variance: 0 }, z: null, alert: false };
	}
	const sd = Math.sqrt(Math.max(state.variance, ANOMALY_VARIANCE_FLOOR));
	const z = (value - state.mean) / sd;
	const magnitude = Math.abs(z);
	let armed = state.armed;
	let alert = false;
	if (armed && state.count >= state.warmup && magnitude >= state.threshold) {
		alert = true;
		armed = false;
	} else if (!armed && magnitude < state.threshold / 2) {
		armed = true;
	}
	const diff = value - state.mean;
	const increment = state.alpha * diff;
	return {
		state: {
			...state,
			count: state.count + 1,
			mean: state.mean + increment,
			variance: (1 - state.alpha) * (state.variance + diff * increment),
			armed,
		},
		z,
		alert,
	};
}

/** The metrics each source is scored on. */
export type AnomalyMetric = "latency_p95_ms" | "error_rate";

/** One row of ANOMALY_SERIES_AGGREGATE: a source's metrics for one bucket. A null metric is absent for that bucket and is not fed. */
export interface SourceMetricRow {
	source: string;
	/** Bucket start, epoch milliseconds. */
	bucketMs: number;
	latencyP95Ms: number | null;
	errorRate: number | null;
}

export type SeriesReadResult = { outcome: "rows"; rows: readonly SourceMetricRow[] } | { outcome: "unavailable" };

/**
 * Reads the recent per-source rows of ANOMALY_SERIES_AGGREGATE. A production adapter queries the aggregate; tests pass a
 * fake. The reader may reject or never settle: the scan bounds it by its deadline and treats either as unavailable.
 */
export type SeriesReader = () => Promise<SeriesReadResult>;

/** One fired series, with the source's current burn multiple (read-only). */
export interface AnomalyAlert {
	source: string;
	metric: AnomalyMetric;
	bucketMs: number;
	value: number;
	/** The series mean the value was scored against. */
	mean: number;
	z: number;
	threshold: number;
	/** `errorBurnRate` of the source's newest error rate in this read, or null when the read carried none. */
	burnRate: number | null;
}

interface SeriesEntry {
	ewma: EwmaState;
	/** Newest bucket folded in. Rows at or before it were already counted, so a re-read never feeds a bucket twice. */
	lastBucketMs: number | null;
}

export interface AnomalyStateOptions {
	/** `SUBSTRATE_ANOMALY_DETECT=on`. Off makes every scan a no-op that never reads or publishes. */
	enabled: boolean;
	ewma?: EwmaOptions | undefined;
	/** The error-budget ceiling burn multiples are measured against. Default 1 %. */
	burnTarget?: number | undefined;
}

/** The detector state one scan carries into the next. Owned by the caller; the scan mutates only its series map. */
export interface AnomalyState {
	readonly enabled: boolean;
	/** The fresh per-series state every new series starts from. */
	readonly template: EwmaState;
	readonly burnTarget: number;
	readonly series: Map<string, SeriesEntry>;
}

export function newAnomalyState(options: AnomalyStateOptions): AnomalyState {
	return {
		enabled: options.enabled,
		template: newEwmaState(options.ewma ?? {}),
		burnTarget: options.burnTarget ?? DEFAULT_ERROR_BURN_TARGET,
		series: new Map(),
	};
}

export type AnomalyScanResult =
	| { outcome: "skipped"; reason: "off" }
	| { outcome: "unavailable" }
	| { outcome: "scanned"; rows: number; fired: number; publishFailed: number };

/**
 * One scan: reads the aggregate under `deadlineMs`, feeds every (source, metric) series its unseen buckets in time order,
 * and publishes one alert per series that fired. Flag off returns `skipped` without touching the reader or the publish.
 */
export async function runAnomalyScan(
	reader: SeriesReader,
	publish: Publish,
	deadlineMs: number,
	state: AnomalyState,
): Promise<AnomalyScanResult> {
	if (!state.enabled) return { outcome: "skipped", reason: "off" };
	if (!(deadlineMs > 0)) throw new RangeError("anomaly scan deadline must be positive");
	let read: SeriesReadResult;
	try {
		read = await withDeadline(reader(), deadlineMs, SYSTEM_TIMERS, "anomaly series read");
	} catch {
		return { outcome: "unavailable" };
	}
	if (read.outcome !== "rows") return { outcome: "unavailable" };

	const ordered = [...read.rows].sort((a, b) => a.bucketMs - b.bucketMs);
	const latestErrorRate = new Map<string, number>();
	const fired: Omit<AnomalyAlert, "burnRate">[] = [];
	for (const row of ordered) {
		if (row.errorRate !== null) latestErrorRate.set(row.source, row.errorRate);
		const samples: readonly [AnomalyMetric, number | null][] = [
			["latency_p95_ms", row.latencyP95Ms],
			["error_rate", row.errorRate],
		];
		for (const [metric, value] of samples) {
			if (value === null) continue;
			const key = JSON.stringify([row.source, metric]);
			const entry = state.series.get(key) ?? { ewma: state.template, lastBucketMs: null };
			if (entry.lastBucketMs !== null && row.bucketMs <= entry.lastBucketMs) continue;
			const step = observe(entry.ewma, value);
			state.series.set(key, { ewma: step.state, lastBucketMs: row.bucketMs });
			if (step.alert && step.z !== null) {
				fired.push({
					source: row.source,
					metric,
					bucketMs: row.bucketMs,
					value,
					mean: entry.ewma.mean,
					z: step.z,
					threshold: entry.ewma.threshold,
				});
			}
		}
	}

	let publishFailed = 0;
	for (const alert of fired) {
		const current = latestErrorRate.get(alert.source);
		const payload: AnomalyAlert = {
			...alert,
			burnRate: current === undefined ? null : errorBurnRate(current, state.burnTarget),
		};
		try {
			await withDeadline(
				publish(ANOMALY_SUBJECT, payload, `anomaly:${alert.source}:${alert.metric}:${alert.bucketMs}`),
				deadlineMs,
				SYSTEM_TIMERS,
				"anomaly alert publish",
			);
		} catch {
			publishFailed += 1;
		}
	}
	return { outcome: "scanned", rows: ordered.length, fired: fired.length, publishFailed };
}
