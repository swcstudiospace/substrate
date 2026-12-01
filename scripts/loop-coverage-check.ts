#!/usr/bin/env bun
/**
 * Loop coverage check (`bun scripts/loop-coverage-check.ts`): re-measures
 * line/function coverage of the GSPL loop modules over the loop test files and
 * compares it against the ratchet floors in docs/loop-coverage-baseline.json.
 *
 * Exit 0 at or above every floor, 1 below (modules named), 2 on error.
 * Never writes a file.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The baseline path when `--baseline` is absent: the file GSPL Phase 8 unit U1 captured. */
export const DEFAULT_BASELINE_PATH = join(import.meta.dir, "..", "docs", "loop-coverage-baseline.json");

const USAGE = "usage: bun scripts/loop-coverage-check.ts [--baseline <path>] [--json]";

/** One measured/floor row: function and line coverage percentages. */
export interface CoverageRow {
	funcs: number;
	lines: number;
}

/** The loop coverage baseline: the test files to measure, the captured rows, and the ratchet floors. */
export interface Baseline {
	version: number;
	testFiles: string[];
	modules: Record<string, CoverageRow & { uncovered?: string[] }>;
	floors: Record<string, CoverageRow>;
}

/** A usage error (exit 2): the message is printed, never thrown to the operator. */
export class BaselineError extends Error {
	override name = "BaselineError";
}

/** Parse and validate baseline JSON; throws BaselineError naming the problem. */
export function loadBaseline(text: string, displayPath: string): Baseline {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new BaselineError(`baseline ${displayPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		throw new BaselineError(`baseline ${displayPath} must be a JSON object`);
	}
	const o = raw as Record<string, unknown>;
	if (o["version"] !== 1) {
		throw new BaselineError(`baseline ${displayPath} has version ${JSON.stringify(o["version"])}, expected 1`);
	}
	const testFiles = o["testFiles"];
	if (!Array.isArray(testFiles) || testFiles.length === 0 || testFiles.some((f) => typeof f !== "string")) {
		throw new BaselineError(`baseline ${displayPath} must list a non-empty testFiles array of strings`);
	}
	for (const key of ["modules", "floors"] as const) {
		const table = o[key];
		if (typeof table !== "object" || table === null || Array.isArray(table)) {
			throw new BaselineError(`baseline ${displayPath} must have a ${key} object keyed by module path`);
		}
		for (const [path, row] of Object.entries(table as Record<string, unknown>)) {
			if (typeof row !== "object" || row === null) {
				throw new BaselineError(`baseline ${displayPath} ${key}.${path} must be an object`);
			}
			const r = row as Record<string, unknown>;
			for (const pct of ["funcs", "lines"] as const) {
				const v = r[pct];
				if (typeof v !== "number" || Number.isNaN(v) || v < 0 || v > 100) {
					throw new BaselineError(`baseline ${displayPath} ${key}.${path}.${pct} must be a number in [0, 100]`);
				}
			}
		}
	}
	const modules = o["modules"] as Baseline["modules"];
	const floors = o["floors"] as Baseline["floors"];
	for (const path of Object.keys(floors)) {
		if (!(path in modules)) throw new BaselineError(`baseline ${displayPath} floors names ${path} but modules does not`);
	}
	return { version: 1, testFiles: testFiles as string[], modules, floors };
}

/** Parse `bun test --coverage` output into per-module rows keyed by the path as printed. */
export function parseCoverageOutput(output: string): Map<string, CoverageRow> {
	const rows = new Map<string, CoverageRow>();
	for (const line of output.split("\n")) {
		const m = line.match(/^\s*(\S+\.ts)\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)\s*\|?/);
		if (m === null) continue;
		rows.set(m[1] as string, { funcs: Number(m[2]), lines: Number(m[3]) });
	}
	return rows;
}

/** One module below its floor. */
export interface FloorBreach {
	module: string;
	kind: "funcs" | "lines";
	floor: number;
	actual: number;
}

/** The floor verdict: every module's shortfall (empty when at or above). Pure: no I/O. */
export function compareFloors(baseline: Baseline, measured: Map<string, CoverageRow>): FloorBreach[] {
	const breaches: FloorBreach[] = [];
	for (const [module, floor] of Object.entries(baseline.floors)) {
		const actual = measured.get(module);
		if (actual === undefined) {
			breaches.push({ module, kind: "lines", floor: floor.lines, actual: Number.NaN });
			continue;
		}
		if (actual.funcs < floor.funcs) breaches.push({ module, kind: "funcs", floor: floor.funcs, actual: actual.funcs });
		if (actual.lines < floor.lines) breaches.push({ module, kind: "lines", floor: floor.lines, actual: actual.lines });
	}
	return breaches;
}

/** The human report: one line per breach, so a regression names its modules. */
export function formatReport(baseline: Baseline, _measured: Map<string, CoverageRow>, breaches: FloorBreach[]): string {
	if (breaches.length === 0) {
		const count = Object.keys(baseline.floors).length;
		return `clean: ${count} loop modules at or above their floors`;
	}
	const lines = breaches.map((b) =>
		Number.isNaN(b.actual)
			? `${b.module}: missing from coverage output (floor ${b.kind}=${b.floor.toFixed(2)})`
			: `${b.module}: ${b.kind} ${b.actual.toFixed(2)} below floor ${b.floor.toFixed(2)}`,
	);
	return `loop coverage below floor (${breaches.length}):\n${lines.join("\n")}`;
}

export interface CheckDeps {
	readFile?: (path: string) => string;
	runCoverage?: (testFiles: string[]) => string;
}

/** The live measurement: `bun test --coverage` over the baseline's test files. Read-only. */
function defaultRunCoverage(testFiles: string[]): string {
	const proc = Bun.spawnSync(["bun", "test", "--coverage", ...testFiles]);
	const text = new TextDecoder().decode(proc.stdout) + new TextDecoder().decode(proc.stderr);
	if (proc.exitCode !== 0) {
		throw new BaselineError(`bun test --coverage exited ${proc.exitCode}: ${text.split("\n").filter(Boolean).at(-1) ?? text}`);
	}
	return text;
}

function defaultReadFile(path: string): string {
	return readFileSync(path, "utf8");
}

/**
 * Exit code: 0 at/above every floor, 1 below (modules named), 2 usage or measurement failure.
 * Never writes.
 */
export async function main(argv: readonly string[], deps: CheckDeps = {}): Promise<number> {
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
	const runCoverage = deps.runCoverage ?? defaultRunCoverage;
	let baseline: Baseline;
	try {
		baseline = loadBaseline(readFile(baselinePath), baselinePath);
	} catch (error) {
		console.error(error instanceof BaselineError ? error.message : `cannot read baseline ${baselinePath}: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	let measured: Map<string, CoverageRow>;
	try {
		measured = parseCoverageOutput(runCoverage(baseline.testFiles));
		for (const module of Object.keys(baseline.floors)) {
			if (!measured.has(module)) {
				throw new BaselineError(`coverage output has no row for ${module}; the run did not measure it`);
			}
		}
	} catch (error) {
		console.error(error instanceof BaselineError ? error.message : `coverage measurement failed: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	const breaches = compareFloors(baseline, measured);
	if (json) {
		console.log(JSON.stringify({ breaches, ok: breaches.length === 0 }));
	} else {
		console.log(formatReport(baseline, measured, breaches));
	}
	return breaches.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
