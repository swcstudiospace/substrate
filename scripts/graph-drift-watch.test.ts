/**
 * The graph drift watch, proven from injected checks alone: no live
 * store import, no file read, no clock.
 *
 * What each test proves, and the bug it would catch:
 * - all checks passing yields `ok: true` with no failures, so a healthy
 *   graph stays silent;
 * - mixed failures are listed sorted regardless of input order, so the
 *   report is deterministic and diffable;
 * - empty checks yield `ok: true`, so nothing to check is never drift;
 * - `main` exits 0 on injected clean checks, 1 on injected drift and
 *   names the failures, 0 on `--help`/`--version`, and 2 on usage
 *   errors, so the CLI contract holds without live stores.
 */
import { describe, expect, test } from "bun:test";
import { VERSION, driftVerdict, main } from "./graph-drift-watch.ts";
import type { DriftCheck } from "./graph-drift-watch.ts";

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

describe("driftVerdict", () => {
	test("all checks passing is ok with no failures", () => {
		expect(
			driftVerdict([
				{ name: "alpha", ok: true },
				{ name: "beta", ok: true },
			]),
		).toEqual({ ok: true, failures: [] });
	});

	test("mixed failures are listed sorted, regardless of input order", () => {
		const checks: DriftCheck[] = [
			{ name: "zeta", ok: false },
			{ name: "alpha", ok: true },
			{ name: "middle", ok: false },
			{ name: "beta", ok: false },
		];
		expect(driftVerdict(checks)).toEqual({ ok: false, failures: ["beta", "middle", "zeta"] });
		expect(driftVerdict([...checks].reverse())).toEqual(driftVerdict(checks));
	});

	test("empty checks are not drift", () => {
		expect(driftVerdict([])).toEqual({ ok: true, failures: [] });
	});
});

describe("main exits", () => {
	test("injected clean checks exit 0", async () => {
		const io = capture();
		const code = await main([], {
			checks: [
				{ name: "alpha", ok: true },
				{ name: "beta", ok: true },
			],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(0);
		expect(io.errors).toEqual([]);
		expect(io.lines.join("\n")).toMatch(/clean/);
	});

	test("injected drift exits 1 and names failures sorted", async () => {
		const io = capture();
		const code = await main([], {
			checks: () => [
				{ name: "zeta", ok: false },
				{ name: "alpha", ok: true },
				{ name: "beta", ok: false },
			],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(1);
		expect(io.lines.join("\n")).toContain("beta, zeta");
	});

	test("no injected checks exit 0 (nothing to check is not drift)", async () => {
		const io = capture();
		const code = await main([], { stdout: io.stdout, stderr: io.stderr });
		expect(code).toBe(0);
		expect(io.lines.join("\n")).toMatch(/clean/);
	});

	test("--json prints the verdict and exits 1 on drift", async () => {
		const io = capture();
		const code = await main(["--json"], {
			checks: [{ name: "alpha", ok: false }],
			stdout: io.stdout,
			stderr: io.stderr,
		});
		expect(code).toBe(1);
		expect(JSON.parse(io.lines.join("\n"))).toEqual({ ok: false, failures: ["alpha"] });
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
});
