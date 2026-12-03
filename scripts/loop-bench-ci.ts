#!/usr/bin/env bun
/**
 * CI latency gate (`bun scripts/loop-bench-ci.ts [--slo <ms>] [--iterations <n>]`):
 * runs the `loop-bench2` probe (timed sort of a fixed array), evaluates the
 * resulting summary against a p95 SLO, prints one JSON report, and exits
 * 0 when the SLO passes and 1 on breach. The verdict core (`evaluateSlo`)
 * is pure and deterministic: `burnPct = summary.p95 / sloMs * 100`, and
 * the gate passes exactly when `burnPct <= 100` (p95 at the SLO passes).
 * An empty sample set has no p95 to judge, so it honestly fails with
 * `reason: "no-data"` instead of passing on a zeroed summary.
 */
import { type LatencySummary, benchFn, summarize } from "./loop-bench2.ts";

/** The SLO verdict: burn rate against the p95 budget, plus a reason only for non-data failures. */
export interface SloResult {
	pass: boolean;
	burnPct: number;
	reason?: "no-data" | "invalid-slo";
}

/** The JSON report printed by `main`: the bench summary, the SLO it judged, and the verdict. */
export interface SloReport {
	summary: LatencySummary;
	slo: number;
	pass: boolean;
	burnPct: number;
	reason?: "no-data" | "invalid-slo";
}

/** Default p95 SLO in milliseconds and probe iterations when no flags are given. */
export const DEFAULT_SLO_MS = 10;
export const DEFAULT_ITERATIONS = 100;

export const HELP = `Usage: bun scripts/loop-bench-ci.ts [--slo <ms>] [--iterations <n>] [--help]

Runs the loop-bench2 latency probe, evaluates p95 against the SLO, prints a
JSON report {summary, slo, pass, burnPct}, and exits 0 on pass, 1 on breach
or no data. --slo defaults to ${DEFAULT_SLO_MS}ms, --iterations to ${DEFAULT_ITERATIONS}.`;

/**
 * Evaluate a latency summary against a p95 SLO (milliseconds). Pure: no I/O.
 * `burnPct` is `summary.p95 / sloMs * 100`; the gate passes when it is at
 * most 100. A summary with no samples (`n: 0`) fails as "no-data", and a
 * non-positive or non-finite SLO fails as "invalid-slo" rather than
 * dividing by it.
 */
export function evaluateSlo(summary: LatencySummary, sloMs: number): SloResult {
	if (summary.n === 0) return { pass: false, burnPct: 0, reason: "no-data" };
	if (!Number.isFinite(sloMs) || sloMs <= 0) return { pass: false, burnPct: 0, reason: "invalid-slo" };
	const burnPct = (summary.p95 / sloMs) * 100;
	return { pass: burnPct <= 100, burnPct };
}

/**
 * Build the report and exit code for a summary and SLO: exit 0 on pass, 1
 * otherwise. Pure: no I/O.
 */
export function reportFor(summary: LatencySummary, sloMs: number): { report: SloReport; exitCode: number } {
	const { pass, burnPct, reason } = evaluateSlo(summary, sloMs);
	const report: SloReport = { summary, slo: sloMs, pass, burnPct };
	if (reason !== undefined) report.reason = reason;
	return { report, exitCode: pass ? 0 : 1 };
}

/** Parsed command-line options for the probe run. */
export interface BenchCiOptions {
	help: boolean;
	sloMs: number;
	iterations: number;
}

/**
 * Parse flags without I/O. Unknown flags and non-numeric or negative
 * values throw so `main` can report usage and exit 2; zero iterations is
 * accepted and yields a no-data report downstream.
 */
export function parseArgs(args: readonly string[]): BenchCiOptions {
	const options: BenchCiOptions = { help: false, sloMs: DEFAULT_SLO_MS, iterations: DEFAULT_ITERATIONS };
	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--help" || arg === "-h") {
			options.help = true;
		} else if (arg === "--slo" || arg === "--iterations") {
			const raw = args[i + 1];
			const value = Number(raw);
			if (raw === undefined || !Number.isFinite(value) || value < 0) {
				throw new Error(`${arg} requires a non-negative number, got ${JSON.stringify(raw ?? null)}`);
			}
			i++;
			if (arg === "--slo") options.sloMs = value;
			else options.iterations = Math.floor(value);
		} else {
			throw new Error(`unknown argument: ${arg}`);
		}
	}
	return options;
}

/** The timed probe from `loop-bench2`: sorting a fixed small array. */
function probe(): number {
	const start = performance.now();
	const probe = [5, 3, 4, 1, 2];
	probe.sort((a, b) => a - b);
	return performance.now() - start;
}

/**
 * Entry point: print help or the JSON report and return the exit code
 * (0 pass, 1 breach/no-data, 2 bad flags). The caller owns `process.exit`.
 */
export function main(args: readonly string[] = process.argv.slice(2)): number {
	let options: BenchCiOptions;
	try {
		options = parseArgs(args);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		console.error(HELP);
		return 2;
	}
	if (options.help) {
		console.log(HELP);
		return 0;
	}
	const summary = options.iterations === 0 ? summarize([]) : benchFn(probe, options.iterations);
	const { report, exitCode } = reportFor(summary, options.sloMs);
	console.log(JSON.stringify(report));
	return exitCode;
}

if (import.meta.main) {
	process.exit(main());
}
