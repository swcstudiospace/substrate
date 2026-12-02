#!/usr/bin/env bun
/**
 * Graph drift watch (`bun scripts/graph-drift-watch.ts`): a deterministic
 * verdict over injected drift checks.
 *
 * `driftVerdict` is pure: it never imports live stores, reads files, or
 * consults a clock. `main` is a guarded CLI entry that reads its checks
 * only from the injected `deps.checks` provider (empty by default, so a
 * bare run checks nothing and is not drift) and exits non-zero on drift.
 *
 * Exit 0 no drift, 1 drift (failures named), 2 usage error.
 * Never writes a file.
 */

/** The CLI version printed by `--version`. */
export const VERSION = "1.0.0";

const USAGE = "usage: bun scripts/graph-drift-watch.ts [--json] [--help] [--version]";

const HELP = [
	USAGE,
	"reports graph drift from injected checks and exits non-zero on drift",
	"  --json     print the verdict as JSON",
	"  --help     print this help and exit 0",
	"  --version  print the version and exit 0",
].join("\n");

/** One named drift check: `ok` is false when the check found drift. */
export interface DriftCheck {
	name: string;
	ok: boolean;
}

/** The drift verdict: `ok` is true only when no check failed. */
export interface DriftVerdict {
	ok: boolean;
	failures: string[];
}

/**
 * The verdict over `checks`. Pure: no I/O. `failures` are the names of
 * the failing checks, sorted deterministically; an empty `checks` list
 * is not drift.
 */
export function driftVerdict(checks: DriftCheck[]): DriftVerdict {
	const failures = checks
		.filter((check) => !check.ok)
		.map((check) => check.name)
		.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
	return { ok: failures.length === 0, failures };
}

export interface DriftWatchDeps {
	checks?: DriftCheck[] | (() => DriftCheck[] | Promise<DriftCheck[]>);
	stdout?: (line: string) => void;
	stderr?: (line: string) => void;
}

async function resolveChecks(deps: DriftWatchDeps): Promise<DriftCheck[]> {
	const checks = deps.checks;
	if (checks === undefined) {
		return [];
	}
	if (Array.isArray(checks)) {
		return checks;
	}
	return checks();
}

/**
 * Exit code: 0 no drift, 1 drift (failures named), 2 usage or check
 * failure. Never writes.
 */
export async function main(argv: readonly string[], deps: DriftWatchDeps = {}): Promise<number> {
	const stdout = deps.stdout ?? ((line: string) => console.log(line));
	const stderr = deps.stderr ?? ((line: string) => console.error(line));
	let json = false;
	for (const arg of argv) {
		if (arg === "--help" || arg === "-h") {
			stdout(HELP);
			return 0;
		}
		if (arg === "--version") {
			stdout(`graph-drift-watch ${VERSION}`);
			return 0;
		}
		if (arg === "--json") {
			json = true;
		} else {
			stderr(USAGE);
			return 2;
		}
	}
	let checks: DriftCheck[];
	try {
		checks = await resolveChecks(deps);
	} catch (error) {
		stderr(error instanceof Error ? error.message : `drift checks failed: ${String(error)}`);
		return 2;
	}
	const verdict = driftVerdict(checks);
	if (json) {
		stdout(JSON.stringify({ ok: verdict.ok, failures: verdict.failures }));
	} else if (verdict.ok) {
		stdout(checks.length === 0 ? "clean: no checks (nothing to check is not drift)" : `clean: ${checks.length} check(s) passed`);
	} else {
		stdout(`drift: ${verdict.failures.length} check(s) failed: ${verdict.failures.join(", ")}`);
	}
	return verdict.ok ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
