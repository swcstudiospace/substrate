/**
 * Projection ingest lag (Phase 93): per-project lag read from the Phase 92
 * `generated-at` / `ingested-at` instants, end-to-end latency on a histogram
 * whose edge is the SLO, success/backlog/error/retry counts, and a lag-read
 * function that never throws.
 */
import { describe, expect, test } from "bun:test";
import {
	INGEST_BACKLOG_METRIC,
	INGEST_LATENCY_BUCKETS_MS,
	INGEST_LATENCY_METRIC,
	INGEST_LAG_METRIC,
	INGEST_P95_SLO_MS,
	INGEST_RETRIES_METRIC,
	INGEST_STALE_MS,
	INGEST_TOTAL_METRIC,
	IngestLagTracker,
	readIngestLag,
} from "./ingest-lag.ts";
import { MetricRegistry } from "./metrics.ts";
import type { MetricSnapshot } from "./metrics.ts";

const PROJECT = "agent-substrate";

function iso(ms: number): string {
	return new Date(ms).toISOString();
}

function gaugeValue(snapshot: MetricSnapshot[], name: string): number | null {
	const metric = snapshot.find((candidate) => candidate.name === name);
	if (metric === undefined || metric.kind !== "gauge") return null;
	return metric.points.length === 0 ? null : (metric.points[0]?.value ?? null);
}

function histogramPoint(snapshot: MetricSnapshot[], name: string): { count: number; sum: number } | null {
	const metric = snapshot.find((candidate) => candidate.name === name);
	if (metric === undefined || metric.kind !== "histogram") return null;
	const point = metric.points[0];
	return point === undefined ? null : { count: point.count, sum: point.sum };
}

function counterTotal(snapshot: MetricSnapshot[], name: string, outcome: string): number {
	const metric = snapshot.find((candidate) => candidate.name === name);
	if (metric === undefined || metric.kind !== "counter") return 0;
	return metric.points
		.filter((point) => point.attributes["outcome"] === outcome)
		.reduce((total, point) => total + point.value, 0);
}

describe("readIngestLag", () => {
	test("an unknown project reads fail-open: null lag, not degraded, never throws", () => {
		const tracker = new IngestLagTracker();
		expect(readIngestLag(tracker, "no-such-project", 1_000_000)).toEqual({
			lagMs: null,
			asOf: null,
			degraded: false,
		});
		expect(readIngestLag(null, PROJECT)).toEqual({ lagMs: null, asOf: null, degraded: false });
		expect(readIngestLag(undefined, PROJECT)).toEqual({ lagMs: null, asOf: null, degraded: false });
		expect(readIngestLag(tracker, "")).toEqual({ lagMs: null, asOf: null, degraded: false });
		expect(readIngestLag(tracker, PROJECT, Number.NaN)).toEqual({ lagMs: null, asOf: null, degraded: false });
	});

	test("lag is now minus generated-at of the newest unreflected change, stale past 15 minutes", () => {
		const tracker = new IngestLagTracker();
		const generated = 1_000_000;
		tracker.noteChange(PROJECT, iso(generated));
		expect(readIngestLag(tracker, PROJECT, generated + 60_000)).toEqual({
			lagMs: 60_000,
			asOf: iso(generated),
			degraded: false,
		});
		expect(readIngestLag(tracker, PROJECT, generated + INGEST_STALE_MS - 1).degraded).toBe(false);
		const stale = readIngestLag(tracker, PROJECT, generated + INGEST_STALE_MS);
		expect(stale).toMatchObject({ lagMs: INGEST_STALE_MS, degraded: true });
	});

	test("a future-dated generated-at clamps to zero, never negative", () => {
		const tracker = new IngestLagTracker();
		tracker.noteChange(PROJECT, iso(2_000_000));
		expect(readIngestLag(tracker, PROJECT, 1_000_000)).toMatchObject({ lagMs: 0, degraded: false });
	});

	test("a malformed generated-at is ignored, fail-open", () => {
		const tracker = new IngestLagTracker();
		tracker.noteChange(PROJECT, "not-a-date");
		tracker.noteChange(PROJECT, null);
		tracker.noteChange(PROJECT, "");
		expect(readIngestLag(tracker, PROJECT, 1_000_000)).toEqual({ lagMs: null, asOf: null, degraded: false });
		expect(tracker.counts(PROJECT)).toEqual({ success: 0, backlog: 0, error: 0, retries: 0 });
	});

	test("garbage input never throws", () => {
		const tracker = new IngestLagTracker();
		expect(() => {
			tracker.noteChange(null as unknown as string, null);
			tracker.noteIngested(undefined as unknown as string, null, null);
			tracker.noteError("");
			tracker.noteRetry(42 as unknown as string);
			tracker.counts(null as unknown as string);
			tracker.read(PROJECT, Number.POSITIVE_INFINITY);
			tracker.worstMs(Number.NaN);
		}).not.toThrow();
	});
});

describe("reflect and counts", () => {
	test("ingest reflects the change: lag clears, latency is ingested-at minus generated-at", () => {
		const registry = new MetricRegistry(0);
		const tracker = new IngestLagTracker(registry);
		const generated = 1_000_000;
		tracker.noteChange(PROJECT, iso(generated));
		tracker.noteIngested(PROJECT, iso(generated), iso(generated + 45_000));
		expect(readIngestLag(tracker, PROJECT, generated + 60_000)).toEqual({
			lagMs: null,
			asOf: null,
			degraded: false,
		});
		expect(histogramPoint(registry.snapshot(), INGEST_LATENCY_METRIC)).toEqual({
			count: 1,
			sum: 45_000,
		});
		expect(counterTotal(registry.snapshot(), INGEST_TOTAL_METRIC, "success")).toBe(1);
		expect(tracker.counts(PROJECT)).toEqual({ success: 1, backlog: 0, error: 0, retries: 0 });
	});

	test("an older ingest does not clear a newer waiting change", () => {
		const tracker = new IngestLagTracker();
		tracker.noteChange(PROJECT, iso(1_000_000));
		tracker.noteChange(PROJECT, iso(2_000_000));
		tracker.noteIngested(PROJECT, iso(1_000_000), iso(1_010_000));
		const reading = readIngestLag(tracker, PROJECT, 2_060_000);
		expect(reading).toMatchObject({ lagMs: 60_000, asOf: iso(2_000_000) });
	});

	test("errors and retries count per project and on the counters", () => {
		const registry = new MetricRegistry(0);
		const tracker = new IngestLagTracker(registry);
		tracker.noteError(PROJECT);
		tracker.noteRetry(PROJECT);
		tracker.noteRetry(PROJECT);
		expect(tracker.counts(PROJECT)).toEqual({ success: 0, backlog: 0, error: 1, retries: 2 });
		expect(counterTotal(registry.snapshot(), INGEST_TOTAL_METRIC, "error")).toBe(1);
		const retries = registry.snapshot().find((metric) => metric.name === INGEST_RETRIES_METRIC);
		expect(retries?.kind === "counter" ? retries.points[0]?.value : null).toBe(2);
	});
});

describe("stopwatch", () => {
	test("a fixture file change timed through ingest matches the wall clock within tolerance", () => {
		const registry = new MetricRegistry(0);
		const tracker = new IngestLagTracker(registry);
		const notedAt = Date.now();
		tracker.noteChange(PROJECT, new Date(notedAt).toISOString());
		const reading = readIngestLag(tracker, PROJECT);
		expect(reading.asOf).toBe(new Date(notedAt).toISOString());
		// The lag is the wall time since the change was noted: same clock, so
		// the only drift is the microseconds between the two Date.now() calls.
		expect(Math.abs((reading.lagMs ?? -1) - (Date.now() - notedAt))).toBeLessThan(1000);

		const ingestedAt = Date.now();
		tracker.noteIngested(PROJECT, new Date(notedAt).toISOString(), new Date(ingestedAt).toISOString());
		const point = histogramPoint(registry.snapshot(), INGEST_LATENCY_METRIC);
		expect(point?.count).toBe(1);
		expect(Math.abs((point?.sum ?? -1) - (ingestedAt - notedAt))).toBeLessThan(1000);
	});
});

describe("worst-lag gauges", () => {
	test("no point until a change waits; then the worst project in seconds and the total backlog", () => {
		const registry = new MetricRegistry(0);
		const tracker = new IngestLagTracker(registry);
		let clock = 1_000_000;
		tracker.observeWorstLag(() => clock);
		expect(gaugeValue(registry.snapshot(), INGEST_LAG_METRIC)).toBeNull();
		expect(gaugeValue(registry.snapshot(), INGEST_BACKLOG_METRIC)).toBe(0);

		tracker.noteChange("alpha", iso(900_000));
		tracker.noteChange("beta", iso(940_000));
		// Worst is alpha: 100 s. Backlog counts both waiting changes.
		expect(gaugeValue(registry.snapshot(), INGEST_LAG_METRIC)).toBe(100);
		expect(gaugeValue(registry.snapshot(), INGEST_BACKLOG_METRIC)).toBe(2);

		clock = 1_060_000;
		expect(gaugeValue(registry.snapshot(), INGEST_LAG_METRIC)).toBe(160);
		tracker.noteIngested("alpha", iso(900_000), iso(960_000));
		expect(gaugeValue(registry.snapshot(), INGEST_LAG_METRIC)).toBe(120);
		expect(gaugeValue(registry.snapshot(), INGEST_BACKLOG_METRIC)).toBe(1);
	});
});

describe("SLO edges", () => {
	test("the p95 objective is a histogram edge, so the verdict is an exact count", () => {
		expect(INGEST_LATENCY_BUCKETS_MS).toContain(INGEST_P95_SLO_MS);
		expect(INGEST_P95_SLO_MS).toBe(5 * 60 * 1000);
		expect(INGEST_STALE_MS).toBe(15 * 60 * 1000);
	});
});
