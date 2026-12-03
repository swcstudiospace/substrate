#!/usr/bin/env bun
/**
 * Runtime flag-flip planner (`bun scripts/loop-flag-flip.ts …`): builds the
 * ordered, one-flag-at-a-time flip plan that moves a set of flags from
 * `current` to `target`, with a trailing rollback step.
 *
 * `planFlip` is pure: it only considers flags named in `target` (a flag
 * absent from `current` starts from off), emits one `set` step per flag
 * whose value changes in sorted flag-name order, and always ends with a
 * `rollback` step restoring the `current` snapshot at `rollbackPct` percent.
 *
 * The CLI is a planner, never a live applier: the default mode is an
 * explicit `--dry-run`, which prints the plan as JSON; `--apply` prints the
 * same plan marked applied but mutates nothing, and is refused without
 * `--confirm`.
 */

export type FlagMap = Record<string, boolean>;

/** One ordered step of a flip plan: a single flag change, or the trailing rollback. */
export type FlipStep =
	| { kind: "set"; flag: string; from: boolean; to: boolean }
	| { kind: "rollback"; pct: number; restore: FlagMap };

/**
 * The ordered flip plan from `current` to `target`: one `set` step per flag
 * named in `target` whose value changes, in sorted flag-name order, then a
 * final `rollback` step restoring a copy of `current` at `rollbackPct`
 * percent. Flags present only in `current` are left untouched. Pure: no I/O,
 * no mutation of the inputs.
 */
export function planFlip(current: FlagMap, target: FlagMap, rollbackPct: number): FlipStep[] {
	const steps: FlipStep[] = [];
	for (const flag of Object.keys(target).sort()) {
		const from = current[flag] ?? false;
		const to = target[flag] ?? false;
		if (from !== to) steps.push({ kind: "set", flag, from, to });
	}
	steps.push({ kind: "rollback", pct: rollbackPct, restore: { ...current } });
	return steps;
}

export interface FlipIo {
	stdout: (line: string) => void;
	stderr: (line: string) => void;
}

export interface FlipOptions {
	current: FlagMap;
	target: FlagMap;
	rollbackPct: number;
	apply: boolean;
	dryRun: boolean;
}

const USAGE = "usage: bun scripts/loop-flag-flip.ts [--dry-run|--apply --confirm] --current <json> --target <json> [--rollback-pct <0-100>]";

/** Parse one `--current`/`--target` JSON argument into a flag map, or null when malformed. */
function parseFlagMap(raw: string | undefined): FlagMap | null {
	if (raw === undefined) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
	for (const value of Object.values(parsed)) {
		if (typeof value !== "boolean") return null;
	}
	return parsed as FlagMap;
}
/** The value following flag `name`, or undefined when the flag is absent or has no value. */
function argValue(argv: readonly string[], name: string): string | undefined {
	const index = argv.indexOf(name);
	return index >= 0 ? argv[index + 1] : undefined;
}

/** Parse CLI arguments into options; null on any usage error. */
export function parseArgs(argv: readonly string[]): FlipOptions | null {
	const apply = argv.includes("--apply");
	if (apply && !argv.includes("--confirm")) return null;
	const current = parseFlagMap(argValue(argv, "--current"));
	const target = parseFlagMap(argValue(argv, "--target"));
	if (current === null || target === null) return null;
	const rawPct = argValue(argv, "--rollback-pct");
	const rollbackPct = rawPct === undefined ? 100 : Number(rawPct);
	if (!Number.isFinite(rollbackPct) || rollbackPct < 0 || rollbackPct > 100) return null;
	return { current, target, rollbackPct, apply, dryRun: !apply };
}
export function main(argv: readonly string[], io: FlipIo): number {
	const options = parseArgs(argv);
	if (options === null) {
		io.stderr(`${USAGE}\n`);
		io.stderr("--apply requires --confirm\n");
		return 2;
	}
	const steps = planFlip(options.current, options.target, options.rollbackPct);
	io.stdout(`${JSON.stringify({ dryRun: options.dryRun, applied: options.apply, steps }, null, 2)}\n`);
	return 0;
}

if (import.meta.main) {
	process.exit(
		main(process.argv.slice(2), {
			stdout: (line) => process.stdout.write(line),
			stderr: (line) => process.stderr.write(line),
		}),
	);
}
