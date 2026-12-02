/**
 * The latency bench harness proves its summaries from hand-computed
 * samples alone: no wall-clock assertion, no flaky machine timing.
 *
 * What each test proves, and the bug it would catch:
 * - percentile math on known arrays (1..100 and a small unsorted set), so
 *   an off-by-one rank or an interpolation change fails loudly;
 * - the input array keeps its order, so `summarize` sorting a copy rather
 *   than the caller's array is pinned;
 * - empty yields a zeroed summary, so a bench with no samples reports
 *   `n: 0` instead of NaN or a throw;
 * - a single sample is every percentile and the mean, so the rank clamp
 *   holds at n=1;
 * - `benchFn` calls `fn` exactly `n` times (and 100 by default) and
 *   summarises the returned latencies, so a runner that drops or repeats
 *   samples is caught.
 */
import { describe, expect, test } from "bun:test";
import { benchFn, summarize } from "./loop-bench2.ts";

describe("summarize percentile math", () => {
	test("1..100 gives nearest-rank p50/p95/p99 and the exact mean", () => {
		const latencies = Array.from({ length: 100 }, (_, i) => i + 1);
		expect(summarize(latencies)).toEqual({ p50: 50, p95: 95, p99: 99, mean: 50.5, n: 100 });
	});

	test("a small unsorted array ranks by sorted position, not input order", () => {
		expect(summarize([40, 10, 30, 20])).toEqual({ p50: 20, p95: 40, p99: 40, mean: 25, n: 4 });
	});

	test("does not mutate the input array", () => {
		const latencies = [40, 10, 30, 20];
		summarize(latencies);
		expect(latencies).toEqual([40, 10, 30, 20]);
	});
});

describe("summarize edge cases", () => {
	test("empty input yields a zeroed summary with n: 0", () => {
		expect(summarize([])).toEqual({ p50: 0, p95: 0, p99: 0, mean: 0, n: 0 });
	});

	test("a single sample is every percentile and the mean", () => {
		expect(summarize([42])).toEqual({ p50: 42, p95: 42, p99: 42, mean: 42, n: 1 });
	});
});

describe("benchFn", () => {
	test("calls fn exactly n times", () => {
		let calls = 0;
		const summary = benchFn(() => {
			calls += 1;
			return 7;
		}, 25);
		expect(calls).toBe(25);
		expect(summary).toEqual({ p50: 7, p95: 7, p99: 7, mean: 7, n: 25 });
	});

	test("calls fn 100 times by default", () => {
		let calls = 0;
		const summary = benchFn(() => {
			calls += 1;
			return 3;
		});
		expect(calls).toBe(100);
		expect(summary.n).toBe(100);
	});

	test("summarises the latencies fn returns, in call order", () => {
		let next = 0;
		const summary = benchFn(() => {
			next += 1;
			return next;
		}, 5);
		expect(summary).toEqual({ p50: 3, p95: 5, p99: 5, mean: 3, n: 5 });
	});
});
