#!/usr/bin/env bun
/**
 * Realm loop-template checker (`bun scripts/loop-realm-check.ts`): the generic
 * arm of the Realm Phase 6 verification template — for any loop surface,
 * re-measure coverage over the surface's test files and verify every module
 * is at or above its ratchet floor in the surface's baseline JSON.
 *
 * The baseline shape is the same as `docs/loop-coverage-baseline.json`
 * (`version: 1`, `testFiles`, `modules`, `floors`); the parser and floor
 * comparison are reused from `loop-coverage-check.ts` so a surface adopts
 * the Floor / Ratchet rules without duplicating them. See
 * `docs/realm-loop-template.md`.
 *
 * Exit 0 at/above every floor, 1 below (modules named), 2 on error.
 * Never writes a file.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compareFloors, loadBaseline, parseCoverageOutput } from "./loop-coverage-check.ts";
import type { Baseline, CoverageRow, FloorBreach } from "./loop-coverage-check.ts";

/** The baseline path when `--baseline` is absent (the loop surface's captured baseline). */
export const DEFAULT_BASELINE_PATH = join(import.meta.dir, "..", "docs", "loop-coverage-baseline.json");

const USAGE = "usage: bun scripts/loop-realm-check.ts [--baseline <path>] [--json]";

/** The human report: one line per breach, so a regression names its modules. */
export function formatRealmReport(baseline: Baseline, breaches: FloorBreach[]): string {
	if (breaches.length === 0) {
		return `clean: ${Object.keys(baseline.floors).length} realm modules at or above their floors`;
	}
	const lines = breaches.map((b) =>
		Number.isNaN(b.actual)
			? `${b.module}: missing from coverage output (floor ${b.kind}=${b.floor.toFixed(2)})`
			: `${b.module}: ${b.kind} ${b.actual.toFixed(2)} below floor ${b.floor.toFixed(2)}`,
	);
	return `realm coverage below floor (${breaches.length}):\n${lines.join("\n")}`;
}

export interface RealmCheckDeps {
	readFile?: (path: string) => string;
	runCoverage?: (testFiles: string[]) => string;
}

/** The live measurement: `bun test --coverage` over the baseline's test files. Read-only. */
function defaultRunCoverage(testFiles: string[]): string {
	const proc = Bun.spawnSync(["bun", "test", "--coverage", ...testFiles]);
	const text = new TextDecoder().decode(proc.stdout) + new TextDecoder().decode(proc.stderr);
	if (proc.exitCode !== 0) {
		throw new Error(`bun test --coverage exited ${proc.exitCode}: ${text.split("\n").filter(Boolean).at(-1) ?? text}`);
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
export async function main(argv: readonly string[], deps: RealmCheckDeps = {}): Promise<number> {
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
		console.error(error instanceof Error ? error.message : `cannot read baseline ${baselinePath}: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	let measured: Map<string, CoverageRow>;
	try {
		measured = parseCoverageOutput(runCoverage(baseline.testFiles));
		for (const module of Object.keys(baseline.floors)) {
			if (!measured.has(module)) {
				console.error(`coverage output has no row for ${module}; the run did not measure it`);
				return 2;
			}
		}
	} catch (error) {
		console.error(error instanceof Error ? error.message : `coverage measurement failed: ${error instanceof Error ? error.message : String(error)}`);
		return 2;
	}
	const breaches = compareFloors(baseline, measured);
	if (json) {
		console.log(JSON.stringify({ breaches, ok: breaches.length === 0 }));
	} else {
		console.log(formatRealmReport(baseline, breaches));
	}
	return breaches.length === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
