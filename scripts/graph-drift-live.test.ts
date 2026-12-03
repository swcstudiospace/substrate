/**
 * The graph drift live report, proven from injected checks alone: no live
 * store import, no file read, no clock.
 *
 * What each test proves, and the bug it would catch:
 * - all checks passing yields `ok: true` with no failures and one pass
 *   line per check, so a healthy graph stays silent but auditable;
 * - mixed failures are listed sorted with each `detail` preserved in the
 *   report, regardless of input order, so the report is deterministic and
 *   diffable;
 * - empty checks yield `ok: true`, so nothing to check is never drift;
 * - `main` exits 0 on injected clean checks, 1 on injected drift and
 *   names the failures, 0 on `--help`/`--version`, and 2 on usage or
 *   check-source errors, so the CLI contract holds without live stores.
 */
import { describe, expect, test } from "bun:test";
import { VERSION, liveDriftReport, main } from "./graph-drift-live.ts";
import type { LiveDriftCheck } from "./graph-drift-live.ts";

interface Capture {
	lines: string[];
	errors: string[];
	stdout: (line: string) => void;
	stderr: (line: string) => void;
}

function capture(): Capture {
	const lines: string[] = [];
	const errors: string[] = [];
	return {
		lines,
		errors,
		stdout: (line: string) => void lines.push(line),
		stderr: (line: string) => void errors.push(line),
	};
}

describe("liveDriftReport", () => {
	test("all checks passing is ok with no failures and pass lines", () => {
		expect(
			liveDriftReport([
				{ name: "alpha", ok: true },
				{ name: "beta", ok: true, detail: "lag 0" },
			]),
		).toEqual({ ok: true, failures: [], report: ["pass alpha", "pass beta: lag 0"] });
	});

	test("mixed failures are listed sorted with detail preserved", () => {
		const checks: LiveDriftCheck[] = [
			{ name: "zeta", ok: false, detail: "lag 5" },
			{ name: "alpha", ok: true },
			{ name: "middle", ok: false },
			{ name: "beta", ok: false, detail: "behind 2" },
		];
		expect(liveDriftReport(checks)).toEqual({
			ok: false,
			failures: ["beta", "middle", "zeta"],
			report: ["pass alpha", "fail beta: behind 2", "fail middle", "fail zeta: lag 5"],
		});
		expect(liveDriftReport([...checks].reverse())).toEqual(liveDriftReport(checks));
	});

	test("empty checks are not drift", () => {
		expect(liveDriftReport([])).toEqual({ ok: true, failures: [], report: [] });
	});
});

describe("main exits", () => {
	test("injected clean checks exit 0", async () => {
		const io = capture();
		const code = await main([], {
			checks: [
				{ name: "alpha", ok: true },
				{ name: "beta", ok: true, detail: "lag 0" },
			],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(0);
		expect(io.errors).toEqual([]);
		expect(io.lines.join("\n")).toContain("pass alpha");
		expect(io.lines.join("\n")).toContain("pass beta: lag 0");
	});

	test("injected drift exits 1 and names failures sorted", async () => {
		const io = capture();
		const code = await main([], {
			checks: () => [
				{ name: "zeta", ok: false, detail: "lag 5" },
				{ name: "alpha", ok: true },
				{ name: "beta", ok: false },
			],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(1);
		expect(io.lines.join("\n")).toContain("fail beta");
		expect(io.lines.join("\n")).toContain("fail zeta: lag 5");
	});

	test("no injected checks exit 0 (nothing to check is not drift)", async () => {
		const io = capture();
		const code = await main([], { stdout: io.stdout, stderr: io.stderr });
		expect(code).toBe(0);
		expect(io.lines.join("\n")).toMatch(/clean/);
	});

	test("--json prints the report and exits 1 on drift", async () => {
		const io = capture();
		const code = await main(["--json"], {
			checks: [{ name: "alpha", ok: false, detail: "lag 3" }],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(1);
		expect(JSON.parse(io.lines.join("\n"))).toEqual({
			ok: false,
			failures: ["alpha"],
			report: ["fail alpha: lag 3"],
		});
	});

	test("--json prints the empty report and exits 0", async () => {
		const io = capture();
		const code = await main(["--json"], { stdout: io.stdout, stderr: io.stderr });
		expect(code).toBe(0);
		expect(JSON.parse(io.lines.join("\n"))).toEqual({ ok: true, failures: [], report: [] });
	});

	test("--help and --version exit 0 without running checks", async () => {
		const help = capture();
		expect(await main(["--help"], { stdout: help.stdout, stderr: help.stderr })).toBe(0);
		expect(help.lines.join("\n")).toMatch(/usage:/);

		const version = capture();
		expect(await main(["--version"], { stdout: version.stdout, stderr: version.stderr })).toBe(0);
		expect(version.lines.join("\n")).toContain(VERSION);
	});

	test("unknown arguments exit 2 with a usage line", async () => {
		const io = capture();
		const code = await main(["--bogus"], { stdout: io.stdout, stderr: io.stderr });
		expect(code).toBe(2);
		expect(io.errors.join("\n")).toMatch(/usage:/);
	});

	test("a throwing check source exits 2", async () => {
		const io = capture();
		const code = await main([], {
			checks: () => {
				throw new Error("source down");
			},
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(2);
		expect(io.errors.join("\n")).toContain("source down");
	});
});
