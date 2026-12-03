#!/usr/bin/env bun
/**
 * Graph drift live (`bun scripts/graph-drift-live.ts`): a deterministic
 * report over injected live drift checks.
 *
 * `liveDriftReport` is pure: it never imports live stores, reads files, or
 * consults a clock. `main` is a guarded CLI entry that reads its checks
 * only from the injected `deps.checks` provider (empty by default, so a
 * bare run checks nothing and is not drift) and exits non-zero on drift.
 *
 * Exit 0 no drift, 1 drift (failures named), 2 usage error.
 * Never writes a file.
 */

/** The CLI version printed by `--version`. */
export const VERSION = "1.0.0";

const USAGE = "usage: bun scripts/graph-drift-live.ts [--json] [--help] [--version]";

const HELP = [
	USAGE,
	"reports live graph drift from injected checks and exits non-zero on drift",
	"  --json     print the report as JSON",
	"  --help     print this help and exit 0",
	"  --version  print the version and exit 0",
].join("\n");

/**
 * One named live drift check: `ok` is false when the check found drift;
 * `detail` carries the check-specific evidence (for example a lag count).
 */
export interface LiveDriftCheck {
	name: string;
	ok: boolean;
	detail?: string;
}

/** The live drift report: `ok` is true only when no check failed. */
export interface LiveDriftReport {
	ok: boolean;
	failures: string[];
	report: string[];
}

/**
 * The report over `checks`. Pure: no I/O. `failures` are the names of the
 * failing checks, sorted deterministically, and `report` holds one line
 * per check in the same sorted order with each `detail` preserved; an
 * empty `checks` list is not drift.
 */
export function liveDriftReport(checks: LiveDriftCheck[]): LiveDriftReport {
	const sorted = [...checks].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
	const failures = sorted.filter((check) => !check.ok).map((check) => check.name);
	const report = sorted.map((check) => {
		const detail = check.detail !== undefined && check.detail !== "" ? `: ${check.detail}` : "";
		return `${check.ok ? "pass" : "fail"} ${check.name}${detail}`;
	});
	return { ok: failures.length === 0, failures, report };
}

export interface LiveDriftDeps {
	checks?: LiveDriftCheck[] | (() => LiveDriftCheck[] | Promise<LiveDriftCheck[]>);
	stdout?: (line: string) => void;
	stderr?: (line: string) => void;
}

async function resolveChecks(deps: LiveDriftDeps): Promise<LiveDriftCheck[]> {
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
export async function main(argv: readonly string[], deps: LiveDriftDeps = {}): Promise<number> {
	const stdout = deps.stdout ?? ((line: string) => console.log(line));
	const stderr = deps.stderr ?? ((line: string) => console.error(line));
	let json = false;
	for (const arg of argv) {
		if (arg === "--help" || arg === "-h") {
			stdout(HELP);
			return 0;
		}
		if (arg === "--version") {
			stdout(`graph-drift-live ${VERSION}`);
			return 0;
		}
		if (arg === "--json") {
			json = true;
		} else {
			stderr(USAGE);
			return 2;
		}
	}
	let checks: LiveDriftCheck[];
	try {
		checks = await resolveChecks(deps);
	} catch (error) {
		stderr(error instanceof Error ? error.message : `drift checks failed: ${String(error)}`);
		return 2;
	}
	const report = liveDriftReport(checks);
	if (json) {
		stdout(JSON.stringify({ ok: report.ok, failures: report.failures, report: report.report }));
	} else if (report.report.length === 0) {
		stdout("clean: no checks (nothing to check is not drift)");
	} else {
		for (const line of report.report) {
			stdout(line);
		}
	}
	return report.ok ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
