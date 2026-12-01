#!/usr/bin/env bun
/**
 * Loop role-assignment scorecard (`bun scripts/loop-scorecard.ts`): the live
 * per-store scorecard for the GSPL loop. It maps each loop module to its
 * store role (ADR 0004, Phase 8 scorecard in docs/gspl-final-report.md) and
 * MEASURES the work per role instead of quoting historical numbers: tests are
 * counted from the test files (`test(`/`it(` occurrences per file) and the
 * coverage floors are read from docs/loop-coverage-baseline.json.
 *
 * A role that measures 0 tests is reported as a finding (with the number 0);
 * the role and its modules are never deleted to make the report look clean.
 *
 * Exit 0 when the scorecard was measured (findings included), 2 on error.
 * Never writes a file.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The repo root: the scorecard resolves the baseline and test files from here. */
export const REPO_ROOT = join(import.meta.dir, "..");

/** The coverage baseline whose floors annotate the scorecard when `--baseline` is absent. */
export const DEFAULT_BASELINE_PATH = join(REPO_ROOT, "docs", "loop-coverage-baseline.json");

const USAGE = "usage: bun scripts/loop-scorecard.ts [--baseline <path>] [--json]";

/** The six ADR 0004 stores, plus `shared` for loop work no single store owns. */
export type Store = "Hindsight" | "LightRAG" | "Timescale" | "Greptime" | "Dragonfly" | "Solana" | "shared";

/** Every store the scorecard reports, in report order. */
export const STORES: readonly Store[] = ["Hindsight", "LightRAG", "Timescale", "Greptime", "Dragonfly", "Solana", "shared"];

/** One loop module, the test file that measures it, and the store that owns the role. */
export interface LoopModule {
	module: string;
	testFile: string;
	store: Store;
}

/**
 * The role map: each loop module to its store.
 * loop-event (+ its single ingest) / loop-board / loop-replay / loop-admission /
 * loop-stuck / gspl-canary are shared; loop-graph / loop-graph-query / frontier
 * are Hindsight; loop-recall / loop-writeback are LightRAG; loop-clock is
 * Timescale; loop-firehose is Greptime; loop-hotstate / loop-truth are
 * Dragonfly; loop-notary / loop-anchor-verify / loop-anchor-economics are Solana.
 */
export const LOOP_MODULES: readonly LoopModule[] = [
	{ module: "packages/mcp-server/src/loop-event.ts", testFile: "packages/mcp-server/src/loop-event.test.ts", store: "shared" },
	{ module: "packages/mcp-server/src/loop-board.ts", testFile: "packages/mcp-server/src/loop-board.test.ts", store: "shared" },
	{ module: "packages/mcp-server/src/loop-replay.ts", testFile: "packages/mcp-server/src/loop-replay.test.ts", store: "shared" },
	{ module: "packages/mcp-server/src/loop-admission.ts", testFile: "packages/mcp-server/src/loop-admission.test.ts", store: "shared" },
	{ module: "packages/mcp-server/src/loop-stuck.ts", testFile: "packages/mcp-server/src/loop-stuck.test.ts", store: "shared" },
	{ module: "scripts/gspl-canary.ts", testFile: "scripts/gspl-canary.test.ts", store: "shared" },
	{ module: "packages/mcp-server/src/loop-graph.ts", testFile: "packages/mcp-server/src/loop-graph.test.ts", store: "Hindsight" },
	{ module: "packages/mcp-server/src/loop-graph-query.ts", testFile: "packages/mcp-server/src/loop-graph-query.test.ts", store: "Hindsight" },
	{ module: "packages/graph/src/frontier.ts", testFile: "packages/graph/src/frontier.test.ts", store: "Hindsight" },
	{ module: "packages/mcp-server/src/loop-recall.ts", testFile: "packages/mcp-server/src/loop-recall.test.ts", store: "LightRAG" },
	{ module: "packages/mcp-server/src/loop-writeback.ts", testFile: "packages/mcp-server/src/loop-writeback.test.ts", store: "LightRAG" },
	{ module: "packages/mcp-server/src/loop-clock.ts", testFile: "packages/mcp-server/src/loop-clock.test.ts", store: "Timescale" },
	{ module: "packages/mcp-server/src/loop-firehose.ts", testFile: "packages/mcp-server/src/loop-firehose.test.ts", store: "Greptime" },
	{ module: "packages/mcp-server/src/loop-hotstate.ts", testFile: "packages/mcp-server/src/loop-hotstate.test.ts", store: "Dragonfly" },
	{ module: "packages/mcp-server/src/loop-truth.ts", testFile: "packages/mcp-server/src/loop-truth.test.ts", store: "Dragonfly" },
	{ module: "packages/mcp-server/src/loop-notary.ts", testFile: "packages/mcp-server/src/loop-notary.test.ts", store: "Solana" },
	{ module: "packages/mcp-server/src/loop-anchor-verify.ts", testFile: "packages/mcp-server/src/loop-anchor-verify.test.ts", store: "Solana" },
	{ module: "packages/mcp-server/src/loop-anchor-economics.ts", testFile: "packages/mcp-server/src/loop-anchor-economics.test.ts", store: "Solana" },
];

/** The role map as a lookup: module path to its store. */
export const MODULE_TO_STORE: ReadonlyMap<string, Store> = new Map(LOOP_MODULES.map((m) => [m.module, m.store]));

/** One scorecard row: the measured work for one store. */
export interface ScorecardRow {
	store: Store;
	modules: string[];
	tests: number;
	measuredNote: string;
}

/** A role whose measured work is 0 tests: reported, never deleted. */
export interface ZeroWorkFinding {
	store: Store;
	tests: number;
	modules: string[];
	message: string;
}

/** One coverage floor: function and line percentages from the baseline. */
export interface CoverageFloor {
	funcs: number;
	lines: number;
}

/** A usage or measurement error (exit 2): the message is printed, never thrown to the operator. */
export class ScorecardError extends Error {
	override name = "ScorecardError";
}

/**
 * Count the tests in one test file: line-anchored `test(`/`it(` declarations.
 * Pure: no I/O. A missing file is counted by the caller as the empty source.
 */
export function countTests(source: string): number {
	const matches = source.match(/^\s*(?:test|it)\s*\(/gm);
	return matches === null ? 0 : matches.length;
}

/** Parse and validate the baseline floors; throws ScorecardError naming the problem. */
export function loadFloors(text: string, displayPath: string): Record<string, CoverageFloor> {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new ScorecardError(`baseline ${displayPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new ScorecardError(`baseline ${displayPath} must be a JSON object`);
	}
	const o = raw as Record<string, unknown>;
	if (o["version"] !== 1) {
		throw new ScorecardError(`baseline ${displayPath} has version ${JSON.stringify(o["version"])}, expected 1`);
	}
	const floors = o["floors"];
	if (typeof floors !== "object" || floors === null || Array.isArray(floors)) {
		throw new ScorecardError(`baseline ${displayPath} must have a floors object keyed by module path`);
	}
	const out: Record<string, CoverageFloor> = {};
	for (const [path, row] of Object.entries(floors as Record<string, unknown>)) {
		if (typeof row !== "object" || row === null || Array.isArray(row)) {
			throw new ScorecardError(`baseline ${displayPath} floors.${path} must be an object`);
		}
		const r = row as Record<string, unknown>;
		for (const pct of ["funcs", "lines"] as const) {
			const v = r[pct];
			if (typeof v !== "number" || Number.isNaN(v) || v < 0 || v > 100) {
				throw new ScorecardError(`baseline ${displayPath} floors.${path}.${pct} must be a number in [0, 100]`);
			}
		}
		out[path] = { funcs: r["funcs"] as number, lines: r["lines"] as number };
	}
	return out;
}

/** Every module the baseline floors name must have a store in the role map. */
export function uncoveredModules(floors: Readonly<Record<string, CoverageFloor>>): string[] {
	return Object.keys(floors).filter((module) => !MODULE_TO_STORE.has(module));
}

/**
 * Build the scorecard from test-file sources and baseline floors. Pure: no I/O.
 * Every store in STORES appears exactly once, even with 0 tests; those rows
 * also appear in `findings` with the number 0.
 */
export function buildScorecard(
	testSources: ReadonlyMap<string, string>,
	floors: Readonly<Record<string, CoverageFloor>>,
): { rows: ScorecardRow[]; findings: ZeroWorkFinding[] } {
	const buckets = new Map<Store, { modules: string[]; tests: number; files: number; funcs: number[]; lines: number[] }>();
	for (const store of STORES) {
		buckets.set(store, { modules: [], tests: 0, files: 0, funcs: [], lines: [] });
	}
	for (const entry of LOOP_MODULES) {
		const bucket = buckets.get(entry.store);
		if (bucket === undefined) throw new ScorecardError(`role map names unknown store ${entry.store} for ${entry.module}`);
		bucket.modules.push(entry.module);
		bucket.tests += countTests(testSources.get(entry.testFile) ?? "");
		bucket.files += 1;
		const floor = floors[entry.module];
		if (floor !== undefined) {
			bucket.funcs.push(floor.funcs);
			bucket.lines.push(floor.lines);
		}
	}
	const rows: ScorecardRow[] = STORES.map((store) => {
		const bucket = buckets.get(store) as { modules: string[]; tests: number; files: number; funcs: number[]; lines: number[] };
		const floorNote =
			bucket.funcs.length === 0
				? "no coverage floor in baseline for these modules"
				: `coverage floors from docs/loop-coverage-baseline.json: min funcs/lines ${Math.min(...bucket.funcs)}/${Math.min(...bucket.lines)} across ${bucket.funcs.length} module(s)`;
		return {
			store,
			modules: bucket.modules,
			tests: bucket.tests,
			measuredNote: `counted ${bucket.tests} test() in ${bucket.files} test file(s); ${floorNote}`,
		};
	});
	const findings: ZeroWorkFinding[] = rows
		.filter((row) => row.tests === 0)
		.map((row) => ({
			store: row.store,
			tests: 0,
			modules: row.modules,
			message: `${row.store} has 0 measured tests across ${row.modules.length} module(s): ${row.modules.join(", ")}`,
		}));
	return { rows, findings };
}

/** The human report: one row per store, plus one line per zero-work finding. */
export function formatTable(rows: readonly ScorecardRow[], findings: readonly ZeroWorkFinding[]): string {
	const width = Math.max(...STORES.map((s) => s.length), "store".length);
	const lines = rows.map(
		(row) => `${row.store.padEnd(width)} | modules ${row.modules.length} | tests ${row.tests} | ${row.measuredNote}`,
	);
	const findingsText = findings.map((finding) => `finding: ${finding.message}`);
	return [`store`.padEnd(width) + " | modules | tests | measured note", ...lines, ...findingsText].join("\n");
}

export interface ScorecardDeps {
	readFile?: (path: string) => string;
}

function defaultReadFile(path: string): string {
	return readFileSync(path, "utf8");
}

/**
 * Exit code: 0 once the scorecard is measured (zero-work findings included),
 * 2 on usage or measurement failure. Never writes.
 */
export async function main(argv: readonly string[], deps: ScorecardDeps = {}): Promise<number> {
	let baselinePath = DEFAULT_BASELINE_PATH;
	let json = false;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--json") {
			json = true;
		} else if (arg === "--baseline" && i + 1 < argv.length) {
			baselinePath = argv[++i] as string;
		} else {
			console.error(USAGE);
			return 2;
		}
	}
	const readFile = deps.readFile ?? defaultReadFile;
	let floors: Record<string, CoverageFloor>;
	try {
		floors = loadFloors(readFile(baselinePath), baselinePath);
	} catch (error) {
		console.error(error instanceof ScorecardError ? error.message : `cannot read baseline ${baselinePath}: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	const uncovered = uncoveredModules(floors);
	if (uncovered.length > 0) {
		console.error(`baseline floors name module(s) with no store in the role map: ${uncovered.join(", ")}`);
		return 2;
	}
	const testSources = new Map<string, string>();
	for (const entry of LOOP_MODULES) {
		let source = "";
		try {
			source = readFile(join(REPO_ROOT, entry.testFile));
		} catch {
			source = "";
		}
		testSources.set(entry.testFile, source);
	}
	const { rows, findings } = buildScorecard(testSources, floors);
	if (json) {
		console.log(JSON.stringify({ rows, findings }));
	} else {
		console.log(formatTable(rows, findings));
	}
	return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
