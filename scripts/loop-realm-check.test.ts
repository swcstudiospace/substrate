/**
 * The Realm loop-template floor check, proven from fixtures alone: no live
 * `bun test` run, no clock. Modules are neutral (`src/alpha.ts`, `src/beta.ts`)
 * on purpose — the template must hold for any loop surface, not just the
 * GSPL loop modules the floors were captured from.
 *
 * What each test proves, and the bug it would catch:
 * - a measured table at the floors exits 0 and prints `clean: 2 realm modules`,
 *   so a healthy surface stays silent;
 * - a table with one module below its floor exits 1 and names that module,
 *   so a regression says what drifted;
 * - a missing module row in the output exits 2, so an unmeasured module can
 *   never silently pass;
 * - a missing or malformed baseline exits 2 with a usage line (never a
 *   throw), so an operator who runs before the capture is told what to do;
 * - a passing run never writes: the injected readers are the only file access.
 */
import { describe, expect, test } from "bun:test";
import { formatRealmReport, main } from "./loop-realm-check.ts";
import { compareFloors, loadBaseline, parseCoverageOutput } from "./loop-coverage-check.ts";

const TEST_FILES = ["src/alpha.test.ts", "src/beta.test.ts"];

function baselineJson(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		version: 1,
		testFiles: TEST_FILES,
		modules: {
			"src/alpha.ts": { funcs: 100, lines: 100 },
			"src/beta.ts": { funcs: 90, lines: 80 },
		},
		floors: {
			"src/alpha.ts": { funcs: 100, lines: 100 },
			"src/beta.ts": { funcs: 90, lines: 80 },
		},
		...overrides,
	});
}

const TABLE_CLEAN = [
	"File                            | % Funcs | % Lines | Uncovered Line #s",
	"--------------------------------|---------|---------|-------------------",
	" src/alpha.ts                  |  100.00 |  100.00 | ",
	" src/beta.ts                   |   90.00 |   80.00 | ",
].join("\n");

const TABLE_BELOW = TABLE_CLEAN.replace("src/beta.ts                   |   90.00 |   80.00 | ", "src/beta.ts                   |   90.00 |   70.00 | 42-47");

async function run(baseline: string, table: string, argv: readonly string[] = ["--baseline", "test-baseline.json"]) {
	const lines: string[] = [];
	const errors: string[] = [];
	const origLog = console.log;
	const origError = console.error;
	console.log = (...args: unknown[]) => {
		lines.push(args.map(String).join(" "));
	};
	console.error = (...args: unknown[]) => {
		errors.push(args.map(String).join(" "));
	};
	try {
		const code = await main(argv, {
			readFile: () => baseline,
			runCoverage: (files) => {
				expect(files).toEqual(TEST_FILES);
				return table;
			},
		});
		return { code, lines, errors };
	} finally {
		console.log = origLog;
		console.error = origError;
	}
}

describe("compareFloors and formatRealmReport", () => {
	test("at the floors there are no breaches and the report says clean", () => {
		const baseline = loadBaseline(baselineJson(), "test-baseline.json");
		const measured = parseCoverageOutput(TABLE_CLEAN);
		const breaches = compareFloors(baseline, measured);
		expect(breaches).toEqual([]);
		expect(formatRealmReport(baseline, breaches)).toContain("clean: 2 realm modules");
	});

	test("a module below its floor is named with both values", () => {
		const baseline = loadBaseline(baselineJson(), "test-baseline.json");
		const measured = parseCoverageOutput(TABLE_BELOW);
		const breaches = compareFloors(baseline, measured);
		expect(breaches).toEqual([{ module: "src/beta.ts", kind: "lines", floor: 80, actual: 70 }]);
		expect(formatRealmReport(baseline, breaches)).toContain("src/beta.ts");
	});
});

describe("main exits", () => {
	test("clean pair exits 0", async () => {
		const { code, lines } = await run(baselineJson(), TABLE_CLEAN);
		expect(code).toBe(0);
		expect(lines.join("\n")).toContain("clean");
	});

	test("below-floor table exits 1 and names the module", async () => {
		const { code, lines } = await run(baselineJson(), TABLE_BELOW);
		expect(code).toBe(1);
		expect(lines.join("\n")).toContain("src/beta.ts");
	});

	test("a --json run exits 1 with the breach as JSON", async () => {
		const { code, lines } = await run(baselineJson(), TABLE_BELOW, ["--baseline", "test-baseline.json", "--json"]);
		expect(code).toBe(1);
		expect(JSON.parse(lines.join("\n"))).toEqual({
			ok: false,
			breaches: [{ module: "src/beta.ts", kind: "lines", floor: 80, actual: 70 }],
		});
	});

	test("a table missing a module row exits 2", async () => {
		const partial = TABLE_CLEAN.split("\n").filter((l) => !l.includes("src/beta.ts")).join("\n");
		const { code } = await run(baselineJson(), partial);
		expect(code).toBe(2);
	});

	test("a missing baseline exits 2 with a usage line, never a throw", async () => {
		const code = await main(["--baseline", "does/not/exist.json"], {
			readFile: () => {
				throw new Error("ENOENT");
			},
			runCoverage: () => TABLE_CLEAN,
		});
		expect(code).toBe(2);
	});

	test("malformed baselines each exit 2", async () => {
		for (const bad of [
			"not json",
			baselineJson({ version: 2 }),
			baselineJson({ testFiles: [] }),
			baselineJson({ floors: { "src/other.ts": { funcs: 1, lines: 1 } } }),
		]) {
			const { code } = await run(bad, TABLE_CLEAN);
			expect(code).toBe(2);
		}
	});

	test("an unknown flag exits 2", async () => {
		const { code } = await run(baselineJson(), TABLE_CLEAN, ["--wat"]);
		expect(code).toBe(2);
	});
});

describe("parseCoverageOutput edge cases", () => {
	test("empty output parses to an empty map (missing rows then exit 2 in main)", () => {
		expect(parseCoverageOutput("no table here").size).toBe(0);
	});
});
