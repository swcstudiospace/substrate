#!/usr/bin/env bun
/**
 * Latency bench harness (`bun scripts/loop-bench2.ts [n]`): the pure
 * percentile summary and runner behind the latency benches. `summarize`
 * reduces a latency sample set to p50/p95/p99/mean/count using the same
 * nearest-rank method as `loop-bench` (`ceil(p / 100 * n)`, 1-based, no
 * interpolation); `benchFn` times a function `n` times (default 100) and
 * returns its summary. Neither helper does I/O, and neither mutates its
 * input: the input array is sorted as a copy.
 */

/** The latency summary: nearest-rank percentiles, the mean, and the sample count. */
export interface LatencySummary {
	p50: number;
	p95: number;
	p99: number;
	mean: number;
	n: number;
}

/** Nearest-rank percentile over ascending-sorted samples; 0 for an empty set. Pure: no I/O. */
function percentileNearestRank(sorted: readonly number[], p: number): number {
	if (sorted.length === 0) return 0;
	const rank = Math.min(sorted.length, Math.max(1, Math.ceil((p / 100) * sorted.length)));
	return sorted[rank - 1] ?? 0;
}

/**
 * Summarise latency samples (milliseconds) as nearest-rank p50/p95/p99,
 * the mean, and the sample count. The input is not mutated: sorting
 * happens on a copy. An empty input yields a zeroed summary (`n: 0`).
 * Pure: no I/O.
 */
export function summarize(latencies: readonly number[]): LatencySummary {
	const n = latencies.length;
	if (n === 0) return { p50: 0, p95: 0, p99: 0, mean: 0, n: 0 };
	const sorted = [...latencies].sort((a, b) => a - b);
	let sum = 0;
	for (const value of sorted) sum += value;
	return {
		p50: percentileNearestRank(sorted, 50),
		p95: percentileNearestRank(sorted, 95),
		p99: percentileNearestRank(sorted, 99),
		mean: sum / n,
		n,
	};
}

/**
 * Run `fn` `n` times (default 100), collecting each returned latency, and
 * return the summary of the samples. `fn` returns one latency reading in
 * milliseconds. Pure apart from calling `fn`: no other I/O.
 */
export function benchFn(fn: () => number, n = 100): LatencySummary {
	const latencies: number[] = [];
	for (let i = 0; i < n; i++) latencies.push(fn());
	return summarize(latencies);
}

if (import.meta.main) {
	const count = Number(process.argv[2] ?? "100");
	const iterations = Number.isFinite(count) && count > 0 ? Math.floor(count) : 100;
	const summary = benchFn(() => {
		const start = performance.now();
		const probe = [5, 3, 4, 1, 2];
		probe.sort((a, b) => a - b);
		return performance.now() - start;
	}, iterations);
	console.log(JSON.stringify(summary));
}
