/**
 * The loop scorecard proves its measurement from fixtures alone: no live
 * `bun test` run, no clock. Test sources are inline files and the baseline
 * is inline JSON, except the role-map coverage check, which reads the real
 * `docs/loop-coverage-baseline.json` so the map can never drift from the
 * modules the coverage ratchet enforces.
 *
 * What each test proves, and the bug it would catch:
 * - `countTests` counts only line-anchored `test(`/`it(` declarations, so a
 *   helper like `latest(` or the word `test` in prose never inflates a store;
 * - the role map covers every module the baseline floors name, so a new loop
 *   module cannot be silently unowned;
 * - `buildScorecard` aggregates measured tests per store, so the printed
 *   numbers always come from the sources supplied, never from constants;
 * - a store whose sources hold no tests is reported as a zero-work finding
 *   with the number 0 while its modules stay listed, so a role can never be
 *   deleted to make the report look clean;
 * - `main` exits 0 with a table (and with `--json`, with rows), and exits 2
 *   on an unknown flag, a malformed baseline, or a baseline module with no
 *   store in the role map, so an operator always knows whether a printed
 *   scorecard was actually measured.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
	buildScorecard,
	countTests,
	DEFAULT_BASELINE_PATH,
	LOOP_MODULES,
	loadFloors,
	main,
	MODULE_TO_STORE,
	STORES,
	uncoveredModules,
} from "./loop-scorecard.ts";

function baselineJson(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		version: 1,
		floors: {
			"packages/mcp-server/src/loop-clock.ts": { funcs: 100, lines: 100 },
			"packages/mcp-server/src/loop-event.ts": { funcs: 100, lines: 100 },
		},
		...overrides,
	});
}

/** Every test file holds one test except the two named overrides (by file name). */
function fixtureReadFile(baseline: string, overrides: Record<string, string> = {}): (path: string) => string {
	return (path: string) => {
		if (path.endsWith("loop-coverage-baseline.json")) return baseline;
		const name = path.split("/").at(-1) as string;
		if (name in overrides) return overrides[name] as string;
		return 'test("fixture", () => {});\n';
	};
}

async function run(baseline: string, overrides: Record<string, string> = {}, argv: readonly string[] = []) {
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
		const code = await main(argv, { readFile: fixtureReadFile(baseline, overrides) });
		return { code, lines, errors };
	} finally {
		console.log = origLog;
		console.error = origError;
	}
}

describe("countTests", () => {
	test("counts line-anchored test( and it( declarations only", () => {
		const source = [
			'import { test } from "bun:test";',
			'test("one", () => {});',
			'  it("two", () => {});',
			'const latest = 1;',
			"// test(\"commented out\", () => {});",
			'describe("block", () => {});',
		].join("\n");
		expect(countTests(source)).toBe(2);
	});

	test("an empty source counts zero", () => {
		expect(countTests("")).toBe(0);
	});
});

describe("role map", () => {
	test("covers every module the real baseline floors name", () => {
		const floors = loadFloors(readFileSync(DEFAULT_BASELINE_PATH, "utf8"), DEFAULT_BASELINE_PATH);
		expect(Object.keys(floors).length).toBeGreaterThan(0);
		expect(uncoveredModules(floors)).toEqual([]);
	});

	test("covers every store named by the assignment", () => {
		expect(new Set(STORES)).toEqual(new Set(["Hindsight", "LightRAG", "Timescale", "Greptime", "Dragonfly", "Solana", "shared"]));
		for (const entry of LOOP_MODULES) {
			expect(MODULE_TO_STORE.get(entry.module)).toBe(entry.store);
			expect(STORES).toContain(entry.store);
		}
	});
});

describe("buildScorecard", () => {
	test("aggregates measured tests per store without constants", () => {
		const sources = new Map([
			["packages/mcp-server/src/loop-clock.test.ts", 'test("a", () => {});\ntest("b", () => {});\n'],
			["packages/mcp-server/src/loop-event.test.ts", 'test("a", () => {});\n'],
		]);
		const floors = loadFloors(baselineJson(), "test-baseline.json");
		const { rows } = buildScorecard(sources, floors);
		const timescale = rows.find((row) => row.store === "Timescale");
		const shared = rows.find((row) => row.store === "shared");
		expect(timescale?.tests).toBe(2);
		expect(timescale?.modules).toEqual(["packages/mcp-server/src/loop-clock.ts"]);
		expect(shared?.tests).toBe(1);
		expect(timescale?.measuredNote).toContain("docs/loop-coverage-baseline.json");
	});

	test("a zero-work store is a finding with the number 0 and its modules stay listed", () => {
		const sources = new Map([["packages/mcp-server/src/loop-clock.test.ts", ""]]);
		const floors = loadFloors(baselineJson(), "test-baseline.json");
		const { rows, findings } = buildScorecard(sources, floors);
		const finding = findings.find((f) => f.store === "Timescale");
		expect(finding).toBeDefined();
		expect(finding?.tests).toBe(0);
		expect(finding?.message).toContain("0");
		expect(finding?.modules).toEqual(["packages/mcp-server/src/loop-clock.ts"]);
		expect(rows.find((row) => row.store === "Timescale")?.modules).toEqual(["packages/mcp-server/src/loop-clock.ts"]);
	});
});

describe("main exits", () => {
	test("exits 0 with a table naming every store", async () => {
		const { code, lines } = await run(baselineJson());
		expect(code).toBe(0);
		const output = lines.join("\n");
		for (const store of STORES) {
			expect(output).toContain(store);
		}
	});

	test("exits 0 with --json rows carrying store, modules, tests and measuredNote", async () => {
		const { code, lines } = await run(baselineJson(), {}, ["--json"]);
		expect(code).toBe(0);
		const parsed = JSON.parse(lines.join("\n")) as { rows: Array<Record<string, unknown>> };
		expect(parsed.rows.length).toBe(STORES.length);
		for (const row of parsed.rows) {
			expect(Object.keys(row).sort()).toEqual(["measuredNote", "modules", "store", "tests"]);
		}
	});

	test("a zero-work store still exits 0 and is named as a finding with 0", async () => {
		const { code, lines } = await run(baselineJson(), { "loop-clock.test.ts": "" });
		expect(code).toBe(0);
		expect(lines.join("\n")).toContain("finding: Timescale has 0 measured tests");
	});

	test("an unknown flag exits 2", async () => {
		const { code } = await run(baselineJson(), {}, ["--wat"]);
		expect(code).toBe(2);
	});

	test("a malformed baseline exits 2", async () => {
		for (const bad of ["not json", baselineJson({ version: 2 }), baselineJson({ floors: [] })]) {
			const { code } = await run(bad);
			expect(code).toBe(2);
		}
	});

	test("a baseline module with no store in the role map exits 2", async () => {
		const bad = baselineJson({ floors: { "packages/other/src/x.ts": { funcs: 1, lines: 1 } } });
		const { code, errors } = await run(bad);
		expect(code).toBe(2);
		expect(errors.join("\n")).toContain("packages/other/src/x.ts");
	});

	test("a missing baseline exits 2, never a throw", async () => {
		const code = await main(["--baseline", join("does", "not", "exist.json")], {
			readFile: () => {
				throw new Error("ENOENT");
			},
		});
		expect(code).toBe(2);
	});
});
