/**
 * The CI latency gate proves its verdicts from hand-computed summaries and
 * captured `main` output: no wall-clock assertion, so a slow machine cannot
 * flip a pass/breach expectation.
 *
 * What each test proves, and the bug it would catch:
 * - burn math and the p95-equals-SLO boundary, so an inverted comparison or
 *   a `<` instead of `<=` at the SLO fails loudly;
 * - empty summaries fail honestly as `no-data` (exit 1), so a bench that
 *   collected nothing cannot pass on a zeroed p95;
 * - non-positive or non-finite SLOs fail as `invalid-slo` instead of
 *   dividing by the budget and leaking Infinity/NaN into the report;
 * - `reportFor` maps pass to exit 0 and breach/no-data to exit 1, and
 *   `main` prints the JSON report shape and returns those codes, so a
 *   gate that always exits 0 is caught.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { type LatencySummary, summarize } from "./loop-bench2.ts";
import { type SloReport, evaluateSlo, main, parseArgs, reportFor } from "./loop-bench-ci.ts";

/** A summary whose only relevant field is the given p95 over `n` samples. */
function summaryWithP95(p95: number, n = 100): LatencySummary {
	return { p50: p95, p95, p99: p95, mean: p95, n };
}

describe("evaluateSlo burn math", () => {
	test("burnPct is p95 / sloMs * 100", () => {
		expect(evaluateSlo(summaryWithP95(95), 190)).toEqual({ pass: true, burnPct: 50 });
		expect(evaluateSlo(summaryWithP95(30), 10)).toEqual({ pass: false, burnPct: 300 });
	});

	test("deterministic on a hand-computed summarize() sample", () => {
		// 1..100 gives p95 95 (nearest-rank), so against sloMs 190 the burn is exactly 50%.
		expect(evaluateSlo(summarize(Array.from({ length: 100 }, (_, i) => i + 1)), 190)).toEqual({
			pass: true,
			burnPct: 50,
		});
	});
});

describe("evaluateSlo pass/breach boundaries", () => {
	test("p95 exactly at the SLO passes with burnPct 100", () => {
		expect(evaluateSlo(summaryWithP95(10), 10)).toEqual({ pass: true, burnPct: 100 });
	});

	test("p95 just over the SLO breaches", () => {
		const result = evaluateSlo(summaryWithP95(101), 100);
		expect(result.pass).toBe(false);
		expect(result.burnPct).toBeCloseTo(101, 12);
		expect(result.reason).toBeUndefined();
	});

	test("p95 just under the SLO passes", () => {
		expect(evaluateSlo(summaryWithP95(99), 100)).toEqual({ pass: true, burnPct: 99 });
	});
});

describe("evaluateSlo no-data and invalid SLO", () => {
	test("empty latencies fail honestly as no-data", () => {
		expect(evaluateSlo(summarize([]), 10)).toEqual({ pass: false, burnPct: 0, reason: "no-data" });
	});

	test("n: 0 is no-data even when p95 is nonzero", () => {
		expect(evaluateSlo(summaryWithP95(50, 0), 10)).toEqual({ pass: false, burnPct: 0, reason: "no-data" });
	});

	test("non-positive and non-finite SLOs fail as invalid-slo", () => {
		for (const sloMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
			expect(evaluateSlo(summaryWithP95(1), sloMs)).toEqual({
				pass: false,
				burnPct: 0,
				reason: "invalid-slo",
			});
		}
	});
});

describe("reportFor exit codes", () => {
	test("pass maps to exit 0 with the report shape", () => {
		const { report, exitCode } = reportFor(summaryWithP95(5), 10);
		expect(exitCode).toBe(0);
		expect(report).toEqual({ summary: summaryWithP95(5), slo: 10, pass: true, burnPct: 50 });
	});

	test("breach maps to exit 1", () => {
		const { report, exitCode } = reportFor(summaryWithP95(50), 10);
		expect(exitCode).toBe(1);
		expect(report.pass).toBe(false);
		expect(report.burnPct).toBe(500);
	});

	test("no-data maps to exit 1 and carries the reason", () => {
		const { report, exitCode } = reportFor(summarize([]), 10);
		expect(exitCode).toBe(1);
		expect(report.reason).toBe("no-data");
		expect(report.pass).toBe(false);
	});
});

describe("parseArgs", () => {
	test("defaults to the documented SLO and iterations", () => {
		expect(parseArgs([])).toEqual({ help: false, sloMs: 10, iterations: 100 });
	});

	test("parses --slo and --iterations and --help", () => {
		expect(parseArgs(["--slo", "25", "--iterations", "7", "--help"])).toEqual({
			help: true,
			sloMs: 25,
			iterations: 7,
		});
	});

	test("rejects unknown flags and bad numbers", () => {
		expect(() => parseArgs(["--bogus"])).toThrow("unknown argument");
		expect(() => parseArgs(["--slo"])).toThrow("requires a non-negative number");
		expect(() => parseArgs(["--slo", "soon"])).toThrow("requires a non-negative number");
		expect(() => parseArgs(["--iterations", "-1"])).toThrow("requires a non-negative number");
	});
});

describe("main", () => {
	afterEach(() => {
		spyOn(console, "log").mockRestore();
		spyOn(console, "error").mockRestore();
	});

	/** Capture printed lines so the report can be parsed without a subprocess. */
	function captureLogs(): string[] {
		const lines: string[] = [];
		spyOn(console, "log").mockImplementation((...args: unknown[]) => {
			lines.push(args.map(String).join(" "));
		});
		spyOn(console, "error").mockImplementation(() => {});
		return lines;
	}

	test("--help prints usage and returns 0", () => {
		const lines = captureLogs();
		expect(main(["--help"])).toBe(0);
		expect(lines.join("\n")).toContain("Usage:");
		expect(lines.join("\n")).toContain("--slo");
	});

	test("a huge SLO passes: JSON report printed, exit 0", () => {
		const lines = captureLogs();
		expect(main(["--slo", "1000000000", "--iterations", "5"])).toBe(0);
		const report = JSON.parse(lines.at(-1) ?? "") as SloReport;
		expect(Object.keys(report).sort()).toEqual(["burnPct", "pass", "slo", "summary"]);
		expect(report.pass).toBe(true);
		expect(report.slo).toBe(1000000000);
		expect(report.summary.n).toBe(5);
		expect(report.burnPct).toBe((report.summary.p95 / report.slo) * 100);
	});

	test("zero iterations is no-data: exit 1 with the reason in the report", () => {
		const lines = captureLogs();
		expect(main(["--iterations", "0", "--slo", "10"])).toBe(1);
		const report = JSON.parse(lines.at(-1) ?? "") as SloReport;
		expect(report.pass).toBe(false);
		expect(report.burnPct).toBe(0);
		expect(report.reason).toBe("no-data");
		expect(report.summary.n).toBe(0);
	});

	test("an invalid SLO exits 1 instead of crashing", () => {
		const lines = captureLogs();
		expect(main(["--slo", "0", "--iterations", "3"])).toBe(1);
		const report = JSON.parse(lines.at(-1) ?? "") as SloReport;
		expect(report.reason).toBe("invalid-slo");
	});

	test("bad flags exit 2 with usage on stderr", () => {
		const lines = captureLogs();
		const errors: string[] = [];
		spyOn(console, "error").mockImplementation((...args: unknown[]) => {
			errors.push(args.map(String).join(" "));
		});
		expect(main(["--nope"])).toBe(2);
		expect(lines).toEqual([]);
		expect(errors.join("\n")).toContain("unknown argument");
		expect(errors.join("\n")).toContain("Usage:");
	});
});
