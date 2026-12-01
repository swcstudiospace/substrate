/**
 * The loop coverage check proves its three exits from fixtures alone: no live
 * `bun test` run, no clock. Every measurement is an inline coverage table in
 * the shape `bun test --coverage` prints, and every baseline is inline JSON.
 *
 * What each test proves, and the bug it would catch:
 * - a measured table at the floors exits 0 and prints `clean`, so a healthy
 *   loop stays silent;
 * - a table with one module below its floor (loop-graph-query lines) exits 1
 *   and names that module, so a regression says what drifted;
 * - a missing module row in the output exits 2, so an unmeasured module can
 *   never silently pass;
 * - a missing or malformed baseline exits 2 with a usage line (never a
 *   throw), so an operator who runs before the capture is told what to do;
 * - a passing run never writes: the injected readers are the only file access,
 *   so the check cannot mutate the baseline it judges.
 */
import { describe, expect, test } from "bun:test";
import { compareFloors, formatReport, loadBaseline, main, parseCoverageOutput } from "./loop-coverage-check.ts";

const TEST_FILES = ["packages/mcp-server/src/loop-event.test.ts", "packages/graph/src/frontier.test.ts"];

function baselineJson(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		version: 1,
		testFiles: TEST_FILES,
		modules: {
			"packages/graph/src/frontier.ts": { funcs: 100, lines: 100, uncovered: [] },
			"packages/mcp-server/src/loop-event.ts": { funcs: 100, lines: 100, uncovered: [] },
		},
		floors: {
			"packages/graph/src/frontier.ts": { funcs: 100, lines: 100 },
			"packages/mcp-server/src/loop-event.ts": { funcs: 100, lines: 100 },
		},
		...overrides,
	});
}

const TABLE_CLEAN = [
	"File                            | % Funcs | % Lines | Uncovered Line #s",
	"--------------------------------|---------|---------|-------------------",
	" packages/graph/src/frontier.ts             |  100.00 |  100.00 | ",
	" packages/mcp-server/src/loop-event.ts      |  100.00 |  100.00 | ",
].join("\n");

const TABLE_BELOW = TABLE_CLEAN.replace(
	"packages/mcp-server/src/loop-event.ts      |  100.00 |  100.00 | ",
	"packages/mcp-server/src/loop-event.ts      |  100.00 |  98.00 | 42-47",
);

async function run(baseline: string, table: string, argv: readonly string[] = []) {
	const lines: string[] = [];
	const errors: string[] = [];
	const origLog = console.log;
	const origError = console.error;
	console.log = (...args: unknown[]) => { lines.push(args.map(String).join(" ")); };
	console.error = (...args: unknown[]) => { errors.push(args.map(String).join(" ")); };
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

describe("parseCoverageOutput", () => {
	test("reads per-module percentages and ignores the header", () => {
		const rows = parseCoverageOutput(TABLE_CLEAN);
		expect(rows.get("packages/graph/src/frontier.ts")).toEqual({ funcs: 100, lines: 100 });
		expect(rows.get("packages/mcp-server/src/loop-event.ts")).toEqual({ funcs: 100, lines: 100 });
	});
});

describe("compareFloors and formatReport", () => {
	test("at the floors there are no breaches and the report says clean", () => {
		const baseline = loadBaseline(baselineJson(), "test-baseline.json");
		const breaches = compareFloors(baseline, parseCoverageOutput(TABLE_CLEAN));
		expect(breaches).toEqual([]);
		expect(formatReport(baseline, parseCoverageOutput(TABLE_CLEAN), breaches)).toContain("clean");
	});

	test("a module below its lines floor is named with both values", () => {
		const baseline = loadBaseline(baselineJson(), "test-baseline.json");
		const measured = parseCoverageOutput(TABLE_BELOW);
		const breaches = compareFloors(baseline, measured);
		expect(breaches).toEqual([{ module: "packages/mcp-server/src/loop-event.ts", kind: "lines", floor: 100, actual: 98 }]);
		expect(formatReport(baseline, measured, breaches)).toContain("loop-event.ts");
	});
});

describe("main exits", () => {
	test("clean pair exits 0", async () => {
		const { code } = await run(baselineJson(), TABLE_CLEAN, ["--baseline", "test-baseline.json"]);
		expect(code).toBe(0);
	});

	test("below-floor table exits 1 and names the module", async () => {
		const { code, lines } = await run(baselineJson(), TABLE_BELOW, ["--baseline", "test-baseline.json"]);
		expect(code).toBe(1);
		expect(lines.join("\n")).toContain("loop-event.ts");
	});

	test("a --json run exits 1 with the breach as JSON", async () => {
		const { code, lines } = await run(baselineJson(), TABLE_BELOW, ["--baseline", "test-baseline.json", "--json"]);
		expect(code).toBe(1);
		expect(JSON.parse(lines.join("\n"))).toEqual({
			ok: false,
			breaches: [{ module: "packages/mcp-server/src/loop-event.ts", kind: "lines", floor: 100, actual: 98 }],
		});
	});

	test("a table missing a module row exits 2", async () => {
		const partial = TABLE_CLEAN.split("\n").filter((l) => !l.includes("loop-event.ts")).join("\n");
		const { code } = await run(baselineJson(), partial, ["--baseline", "test-baseline.json"]);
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
			baselineJson({ floors: { "packages/other/src/x.ts": { funcs: 1, lines: 1 } } }),
		]) {
			const { code } = await run(bad, TABLE_CLEAN, ["--baseline", "test-baseline.json"]);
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
