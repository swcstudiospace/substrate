/**
 * The MF29 anomaly detector (v1.17 phase 117): the pure EWMA z-score core and the scan that feeds it. Fakes only: no
 * network, no live reader or broker. Every noise source is a fixed-seed generator, so each run is identical.
 */
import { describe, expect, test } from "bun:test";
import type { Publish } from "./fabric-outbox.ts";
import {
	ANOMALY_SUBJECT,
	type AnomalyState,
	type AnomalyAlert,
	type EwmaOptions,
	newAnomalyState,
	newEwmaState,
	observe,
	runAnomalyScan,
	type SeriesReadResult,
	type SourceMetricRow,
} from "./anomaly-ewma.ts";

const BUCKET_MS = 300_000;
const T0 = Date.UTC(2026, 0, 1);

/** The deterministic steady pattern: a seven-value cycle around 100, variance 4. */
function baseline(i: number): number {
	return 100 + ((i * 3) % 7) - 3;
}

/** A fixed-seed generator of integer noise in -3..3 (linear congruential, 32-bit). */
function seededNoise(seed: number): () => number {
	let s = seed;
	return () => {
		s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
		return (s % 7) - 3;
	};
}

/** Feeds values through the detector and returns the indices that alerted. */
function alertIndices(values: readonly number[], options: EwmaOptions = {}): number[] {
	let state = newEwmaState(options);
	const fired: number[] = [];
	values.forEach((value, index) => {
		const step = observe(state, value);
		state = step.state;
		if (step.alert) fired.push(index);
	});
	return fired;
}

function rowsOf(source: string, latencies: readonly number[], errorRate = 0.02): SourceMetricRow[] {
	return latencies.map((latencyP95Ms, i) => ({ source, bucketMs: T0 + i * BUCKET_MS, latencyP95Ms, errorRate }));
}

function recordingPublish(): { publish: Publish; calls: { subject: string; payload: unknown; msgId: string }[] } {
	const calls: { subject: string; payload: unknown; msgId: string }[] = [];
	const publish: Publish = async (subject, payload, msgId) => {
		calls.push({ subject, payload, msgId });
	};
	return { publish, calls };
}

function readerOf(read: SeriesReadResult): () => Promise<SeriesReadResult> {
	return () => Promise.resolve(read);
}

describe("observe: the EWMA z-score core", () => {
	test("warm-up never alerts, however far the values swing", () => {
		const swinging = Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? 100 : 1000));
		expect(alertIndices(swinging)).toEqual([]);
	});

	test("steady input never alerts, and a flat series never alerts", () => {
		const steady = Array.from({ length: 500 }, (_, i) => baseline(i));
		expect(alertIndices(steady)).toEqual([]);
		expect(alertIndices(Array.from({ length: 200 }, () => 100))).toEqual([]);
	});

	test("one spike past the threshold alerts exactly once, at the spike", () => {
		const values = Array.from({ length: 100 }, (_, i) => (i === 60 ? 160 : baseline(i)));
		expect(alertIndices(values)).toEqual([60]);
	});

	test("a sustained spike alerts once: the series is disarmed until it recovers", () => {
		const values = Array.from({ length: 75 }, (_, i) => (i < 60 ? baseline(i) : 160));
		expect(alertIndices(values)).toEqual([60]);
	});

	test("the series re-arms after recovering and a later spike alerts again", () => {
		const values = Array.from({ length: 150 }, (_, i) => (i === 60 || i === 120 ? 160 : baseline(i)));
		expect(alertIndices(values)).toEqual([60, 120]);
	});

	test("a spike inside warm-up does not alert, and a spike after the baseline settles still does", () => {
		const values = Array.from({ length: 81 }, (_, i) => {
			if (i === 10) return 160;
			if (i === 80) return 160;
			return baseline(i);
		});
		expect(alertIndices(values)).toEqual([80]);
	});

	test("a value that is not finite changes nothing and never alerts", () => {
		const state = newEwmaState();
		const step = observe(state, Number.NaN);
		expect(step.state).toBe(state);
		expect(step.z).toBeNull();
		expect(step.alert).toBe(false);
	});

	test("a bad option is refused at construction", () => {
		expect(() => newEwmaState({ alpha: 0 })).toThrow(RangeError);
		expect(() => newEwmaState({ threshold: -1 })).toThrow(RangeError);
		expect(() => newEwmaState({ warmup: 1.5 })).toThrow(RangeError);
	});
});

describe("runAnomalyScan: reads, feeds and publishes", () => {
	test("a seeded spike past the threshold publishes exactly one alert on fabric.alert.anomaly, with the source's burn rate", async () => {
		const noise = seededNoise(42);
		const latencies = Array.from({ length: 80 }, (_, i) => (i === 60 ? 400 : 100 + noise()));
		const state = newAnomalyState({ enabled: true });
		const { publish, calls } = recordingPublish();
		const result = await runAnomalyScan(readerOf({ outcome: "rows", rows: rowsOf("svc-a", latencies, 0.02) }), publish, 1000, state);
		expect(result).toEqual({ outcome: "scanned", rows: 80, fired: 1, publishFailed: 0 });
		expect(calls).toHaveLength(1);
		const [call] = calls;
		expect(call?.subject).toBe(ANOMALY_SUBJECT);
		expect(call?.msgId).toBe(`anomaly:svc-a:latency_p95_ms:${T0 + 60 * BUCKET_MS}`);
		const alert = call?.payload as AnomalyAlert;
		expect(alert.source).toBe("svc-a");
		expect(alert.metric).toBe("latency_p95_ms");
		expect(alert.value).toBe(400);
		expect(alert.z).toBeGreaterThanOrEqual(4);
		expect(alert.burnRate).toBeCloseTo(2, 9);
	});

	test("a sustained spike publishes one alert, not one per bucket", async () => {
		const noise = seededNoise(7);
		const latencies = Array.from({ length: 75 }, (_, i) => (i < 60 ? 100 + noise() : 400));
		const { publish, calls } = recordingPublish();
		const result = await runAnomalyScan(
			readerOf({ outcome: "rows", rows: rowsOf("svc-a", latencies) }),
			publish,
			1000,
			newAnomalyState({ enabled: true }),
		);
		expect(result.outcome === "scanned" && result.fired).toBe(1);
		expect(calls).toHaveLength(1);
	});

	test("steady input publishes nothing", async () => {
		const noise = seededNoise(99);
		const latencies = Array.from({ length: 200 }, () => 100 + noise());
		const { publish, calls } = recordingPublish();
		const result = await runAnomalyScan(
			readerOf({ outcome: "rows", rows: rowsOf("svc-a", latencies) }),
			publish,
			1000,
			newAnomalyState({ enabled: true }),
		);
		expect(result.outcome === "scanned" && result.fired).toBe(0);
		expect(calls).toHaveLength(0);
	});

	test("re-reading buckets already fed feeds nothing twice, so one spike stays one alert", async () => {
		const noise = seededNoise(42);
		const latencies = Array.from({ length: 80 }, (_, i) => (i === 60 ? 400 : 100 + noise()));
		const rows = rowsOf("svc-a", latencies);
		const state = newAnomalyState({ enabled: true });
		const { publish, calls } = recordingPublish();
		await runAnomalyScan(readerOf({ outcome: "rows", rows }), publish, 1000, state);
		const second = await runAnomalyScan(readerOf({ outcome: "rows", rows }), publish, 1000, state);
		expect(second.outcome === "scanned" && second.fired).toBe(0);
		expect(calls).toHaveLength(1);
	});

	test("a rejecting reader is unavailable: no throw, no publish", async () => {
		const { publish, calls } = recordingPublish();
		const reader = (): Promise<SeriesReadResult> => Promise.reject(new Error("aggregate offline"));
		const result = await runAnomalyScan(reader, publish, 1000, newAnomalyState({ enabled: true }));
		expect(result).toEqual({ outcome: "unavailable" });
		expect(calls).toHaveLength(0);
	});

	test("a reader that never settles is cut off by its deadline and is unavailable", async () => {
		const { publish, calls } = recordingPublish();
		const reader = (): Promise<SeriesReadResult> => new Promise<SeriesReadResult>(() => {});
		const result = await runAnomalyScan(reader, publish, 5, newAnomalyState({ enabled: true }));
		expect(result).toEqual({ outcome: "unavailable" });
		expect(calls).toHaveLength(0);
	});

	test("a publish that fails is counted, not thrown, and the scan still returns", async () => {
		const noise = seededNoise(42);
		const latencies = Array.from({ length: 80 }, (_, i) => (i === 60 ? 400 : 100 + noise()));
		const publish: Publish = () => Promise.reject(new Error("broker down"));
		const result = await runAnomalyScan(
			readerOf({ outcome: "rows", rows: rowsOf("svc-a", latencies) }),
			publish,
			1000,
			newAnomalyState({ enabled: true }),
		);
		expect(result).toEqual({ outcome: "scanned", rows: 80, fired: 1, publishFailed: 1 });
	});

	test("flag off: the reader is never called, nothing is published, and no series is kept", async () => {
		let readerCalls = 0;
		const reader = (): Promise<SeriesReadResult> => {
			readerCalls += 1;
			return Promise.resolve({ outcome: "rows", rows: rowsOf("svc-a", [100, 400]) });
		};
		const { publish, calls } = recordingPublish();
		const state: AnomalyState = newAnomalyState({ enabled: false });
		const result = await runAnomalyScan(reader, publish, 1000, state);
		expect(result).toEqual({ outcome: "skipped", reason: "off" });
		expect(readerCalls).toBe(0);
		expect(calls).toHaveLength(0);
		expect(state.series.size).toBe(0);
	});
});
