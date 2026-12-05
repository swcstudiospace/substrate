#!/usr/bin/env bun
/**
 * Tool-driven mutation runner for the loop core modules
 * (`bun scripts/loop-mutation.ts`).
 *
 * This supersedes `docs/loop-mutation-report.md`'s hand-applied mutants: the
 * four hand mutants (M1-M4) join the run as named regressions, and systematic
 * mutants (conditional negation, off-by-one, return-constant, operand swap)
 * are generated from the source — no hand edits.
 *
 * Each mutant is applied to one module at a time (backup + restore in a
 * `finally`, with a byte-compare after the module run, so the tree is never
 * left dirty), the module's test file is run, and the mutant is `killed`
 * when the run fails, `survived` when it passes. Survivors are triaged:
 * `add-test` (killed-by-new-test work) or `justify-equivalent` (listed in
 * the floors file's `equivalentMutants`, needing written justification).
 *
 * Floors live in `scripts/loop-floors.json`: a named-regression floor
 * (M1-M4 always killed) plus per-module mutation floors. Floors are
 * ratchet-only — a floor may rise by PR; lowering one fails
 * `--ratchet-check` unless the PR body names it (owner-visible act).
 * Per-module coverage floors already live in
 * `docs/loop-coverage-baseline.json` and are enforced by
 * `loop-coverage-check.ts` / `loop-realm-check.ts` (Realm template,
 * `docs/realm-loop-template.md`); this file does not duplicate them.
 *
 * `scripts/verify.ts` is deliberately NOT extended: `scripts/verify.test.ts`
 * locks its gate steps to the CI workflow, so a CI step belongs in a change
 * that also edits `.github/workflows/ci.yml`. `scripts/code-ratchet.ts` is
 * not a floor store either — it counts risky patterns whose baseline must
 * fall, a different ratchet. Run this script directly until CI picks it up.
 *
 * Exit codes: 0 clean (or at/above floors with `--check-floors`), 1 below a
 * floor / a named regression survived, 2 usage, baseline, or restore
 * failure. The run itself never leaves a mutated file behind.
 */
// ratchet-entrypoint
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A named regression: the hand mutants from `docs/loop-mutation-report.md`. */
export interface NamedMutant {
	id: string;
	module: string;
	/** Exact text that must occur once in the module. */
	find: string;
	/** Replacement text. */
	replace: string;
}

/** One mutant: `before` must occur exactly once in the module source. */
export interface Mutant {
	id: string;
	module: string;
	operator: string;
	before: string;
	after: string;
}

/**
 * The four hand mutants from the report, as named regressions. M1/M2 target
 * `frontier.ts` (`packages/graph/src/frontier.ts`), M3/M4 `loop-event.ts`.
 */
export const NAMED_MUTANTS: readonly NamedMutant[] = [
	{
		id: "M1",
		module: "packages/graph/src/frontier.ts",
		find: "if (isTerminalState(node.state)) {",
		replace: "if (!isTerminalState(node.state)) {",
	},
	{
		id: "M2",
		module: "packages/graph/src/frontier.ts",
		find: "if (!byId.has(edge.from) || !byId.has(edge.to)) continue;",
		replace: "",
	},
	{
		id: "M3",
		module: "packages/mcp-server/src/loop-event.ts",
		find: "seq: z.number().int().min(0),",
		replace: "seq: z.number().int().min(-1),",
	},
	{
		id: "M4",
		module: "packages/mcp-server/src/loop-event.ts",
		find: 'if (rec["action"] !== undefined && rec["action"] !== LOOP_TRANSITION_ACTION) {',
		replace: 'if (rec["action"] !== undefined && rec["action"] === LOOP_TRANSITION_ACTION) {',
	},
];

/** Core modules mutated by default: loop-event, projection/frontier, transition executor. */
export const DEFAULT_MODULES: readonly string[] = [
	"packages/mcp-server/src/loop-event.ts",
	"packages/graph/src/frontier.ts",
	"packages/mcp-server/src/loop-transition-executor.ts",
	"packages/mcp-server/src/loop-projection.ts",
];

/** The floors file when `--floors` is absent. */
export const DEFAULT_FLOORS_PATH = join(import.meta.dir, "loop-floors.json");

/** Per-module mutant cap (named regressions are never capped out). */
export const DEFAULT_MAX_MUTANTS = 120;

const USAGE = "usage: bun scripts/loop-mutation.ts [--module <path>]... [--floors <path>] [--check-floors] [--max-mutants <n>] [--json] | bun scripts/loop-mutation.ts --ratchet-check <old-floors.json> <new-floors.json> --pr-body-file <path>";

/** A mutant's outcome in one module run. */
export interface MutantOutcome {
	id: string;
	operator: string;
	status: "killed" | "survived" | "skipped";
	detail?: string;
	/** Survivor triage: test-adding work, or written justification for equivalent/unreachable mutants. */
	triage?: "add-test" | "justify-equivalent";
}

/** One module's mutation score: `{ total, killed, survived }` plus the survivors. */
export interface ModuleScore {
	module: string;
	testFile: string;
	baselinePassing: boolean;
	total: number;
	killed: number;
	survived: MutantOutcome[];
	skipped: MutantOutcome[];
	/** Killed share in percent; null when the unmutated baseline does not pass. */
	scorePct: number | null;
}

export interface MutationReport {
	modules: ModuleScore[];
	totals: { total: number; killed: number; survived: number };
}

/** The floors file: versioned JSON, ratchet-only by convention. */
export interface FloorsFile {
	version: number;
	mutation: {
		namedRegressionFloorPct: number;
		modules: Record<string, { mutationFloorPct: number; namedMutants: string[] }>;
	};
	equivalentMutants: string[];
}

/** A mutant id the floors file lists as equivalent/unreachable needs justification, not a new test. */
export function triageOf(mutantId: string, equivalentIds: readonly string[]): "add-test" | "justify-equivalent" {
	return equivalentIds.includes(mutantId) ? "justify-equivalent" : "add-test";
}

/** The test file for a module: `foo.ts` -> `foo.test.ts`. */
export function testFileFor(modulePath: string): string {
	return modulePath.endsWith(".ts") ? `${modulePath.slice(0, -3)}.test.ts` : `${modulePath}.test.ts`;
}

const QUOTED_LINE = /["'`]/;
const COMMENT_LINE = /^\s*(?:\/\/|\*|\/\*)/;

/** Lines systematic operators never touch: comments, imports, type declarations. */
function isSkippableLine(line: string): boolean {
	const trimmed = line.trim();
	return (
		trimmed.length === 0 ||
		COMMENT_LINE.test(line) ||
		QUOTED_LINE.test(line) ||
		trimmed.startsWith("import ") ||
		trimmed.startsWith("export interface") ||
		trimmed.startsWith("export type") ||
		trimmed.startsWith("export declare")
	);
}

/** 1-based per-operator mutant ids: `conditional-negation@120`. */
function mutantId(operator: string, lineNumber: number): string {
	return `${operator}@${lineNumber}`;
}

/** Conditional negation: `if (cond)` -> `if (!(cond))` (same for `while`). */
function conditionalMutants(lines: string[], module: string, out: Mutant[]): void {
	const keyword = /\b(if|while)\s*\(/;
	lines.forEach((line, index) => {
		if (isSkippableLine(line)) return;
		const match = keyword.exec(line);
		if (match === null) return;
		const open = line.indexOf("(", match.index);
		let depth = 0;
		let close = -1;
		for (let i = open; i < line.length; i++) {
			if (line[i] === "(") depth++;
			if (line[i] === ")") {
				depth--;
				if (depth === 0) {
					close = i;
					break;
				}
			}
		}
		if (close === -1) return;
		const before = line.slice(match.index, close + 1);
		const after = `${match[1]} (!(${line.slice(open + 1, close)}))`;
		out.push({
			id: mutantId("conditional-negation", index + 1),
			module,
			operator: "conditional-negation",
			before,
			after,
		});
	});
}

/** Off-by-one: each bare integer literal on a quote-free line becomes itself + 1. */
function offByOneMutants(lines: string[], module: string, out: Mutant[]): void {
	const literal = /(?<![$\w.])(\d+)(?![\w$.])/g;
	lines.forEach((line, index) => {
		if (isSkippableLine(line)) return;
		for (const match of line.matchAll(literal)) {
			const value = match[1];
			if (value === undefined) continue;
			const at = match.index ?? -1;
			if (at < 0) continue;
			const after = `${line.slice(0, at)}${Number(value) + 1}${line.slice(at + value.length)}`;
			out.push({ id: mutantId("off-by-one", index + 1), module, operator: "off-by-one", before: line, after });
		}
	});
}

/** Operand swap: `a op b` -> `b op a` for comparison/arithmetic operators. */
function operandSwapMutants(lines: string[], module: string, out: Mutant[]): void {
	const operand = "[A-Za-z_$][\\w$]*(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*|\\s*\\([^()]*\\))?";
	const binary = new RegExp(`(${operand}|\\d+)\\s*(<=|>=|<|>|\\+|-|\\*)\\s*(${operand}|\\d+)`, "g");
	lines.forEach((line, index) => {
		if (isSkippableLine(line)) return;
		for (const match of line.matchAll(binary)) {
			const left = match[1];
			const operator = match[2];
			const right = match[3];
			if (left === undefined || operator === undefined || right === undefined) continue;
			const at = match.index ?? -1;
			if (at < 0) continue;
			const after = `${line.slice(0, at)}${right} ${operator} ${left}${line.slice(at + match[0].length)}`;
			out.push({ id: mutantId("operand-swap", index + 1), module, operator: "operand-swap", before: line, after });
		}
	});
}

/** Return-constant: `return <expr>;` -> `return false;`. */
function returnConstantMutants(lines: string[], module: string, out: Mutant[]): void {
	const ret = /\breturn\s+[^;]+;/;
	lines.forEach((line, index) => {
		if (isSkippableLine(line)) return;
		const match = ret.exec(line);
		if (match === null) return;
		const at = match.index;
		const after = `${line.slice(0, at)}return false;${line.slice(at + match[0].length)}`;
		if (after !== line) out.push({ id: mutantId("return-constant", index + 1), module, operator: "return-constant", before: line, after });
	});
}

/**
 * Every mutant for a module: the named regressions first (never capped),
 * then systematic ones in operator order, capped at `maxMutants`.
 * Pure: no I/O.
 */
export function generateMutants(source: string, module: string, maxMutants: number = DEFAULT_MAX_MUTANTS): Mutant[] {
	const named: Mutant[] = NAMED_MUTANTS.filter((m) => m.module === module).map((m) => ({
		id: m.id,
		module,
		operator: "named-regression",
		before: m.find,
		after: m.replace,
	}));
	const lines = source.split("\n");
	const systematic: Mutant[] = [];
	conditionalMutants(lines, module, systematic);
	offByOneMutants(lines, module, systematic);
	operandSwapMutants(lines, module, systematic);
	returnConstantMutants(lines, module, systematic);
	const seen = new Set<string>();
	const unique = systematic.filter((m) => {
		const key = `${m.before} -> ${m.after}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
	return [...named, ...unique.slice(0, Math.max(0, maxMutants - named.length))];
}

/** Apply one mutant; the `before` text must occur exactly once. */
export function applyMutant(source: string, mutant: Mutant): { ok: true; source: string } | { ok: false; detail: string } {
	const count = source.split(mutant.before).length - 1;
	if (count !== 1) return { ok: false, detail: `find text occurs ${count} times, expected 1` };
	return { ok: true, source: source.replace(mutant.before, mutant.after) };
}

export interface MutationDeps {
	root?: string;
	readFile?: (path: string) => string;
	writeFile?: (path: string, text: string) => void;
	/** Run the module's test file; returns the exit code (0 = pass). */
	runTests?: (testFile: string) => number;
	equivalentMutants?: readonly string[];
	maxMutants?: number;
}

function defaultReadFile(root: string) {
	return (path: string): string => readFileSync(join(root, path), "utf8");
}

function defaultWriteFile(root: string) {
	return (path: string, text: string): void => {
		writeFileSync(join(root, path), text);
	};
}

function defaultRunTests(root: string) {
	return (testFile: string): number => {
		const proc = Bun.spawnSync(["bun", "test", testFile], { cwd: root });
		return proc.exitCode ?? 1;
	};
}

/**
 * Run the mutation pass over one module. The original bytes are restored in
 * a `finally` after every mutant and byte-compared at the end; a restore
 * mismatch throws (the caller maps it to exit 2), never leaving the tree
 * dirty.
 */
export function runModuleMutation(module: string, deps: MutationDeps = {}): ModuleScore {
	const root = deps.root ?? join(import.meta.dir, "..");
	const readFile = deps.readFile ?? defaultReadFile(root);
	const writeFile = deps.writeFile ?? defaultWriteFile(root);
	const runTests = deps.runTests ?? defaultRunTests(root);
	const equivalent = deps.equivalentMutants ?? [];
	const testFile = testFileFor(module);
	const original = readFile(module);
	const baselinePassing = runTests(testFile) === 0;
	if (baselinePassing === false) {
		return { module, testFile, baselinePassing, total: 0, killed: 0, survived: [], skipped: [], scorePct: null };
	}
	const mutants = generateMutants(original, module, deps.maxMutants ?? DEFAULT_MAX_MUTANTS);
	const survived: MutantOutcome[] = [];
	const skipped: MutantOutcome[] = [];
	let killed = 0;
	try {
		for (const mutant of mutants) {
			const applied = applyMutant(original, mutant);
			if (applied.ok === false) {
				skipped.push({ id: mutant.id, operator: mutant.operator, status: "skipped", detail: applied.detail });
				continue;
			}
			try {
				writeFile(module, applied.source);
				const exitCode = runTests(testFile);
				if (exitCode === 0) {
					survived.push({ id: mutant.id, operator: mutant.operator, status: "survived", triage: triageOf(mutant.id, equivalent) });
				} else {
					killed++;
				}
			} finally {
				writeFile(module, original);
			}
		}
	} finally {
		if (readFile(module) !== original) writeFile(module, original);
	}
	if (readFile(module) !== original) {
		throw new Error(`mutation runner failed to restore ${module} to its original bytes`);
	}
	const total = mutants.length - skipped.length;
	return {
		module,
		testFile,
		baselinePassing,
		total,
		killed,
		survived,
		skipped,
		scorePct: total === 0 ? 100 : (killed / total) * 100,
	};
}

/** Run every module and roll the scores up. */
export function runMutationReport(modules: readonly string[] = DEFAULT_MODULES, deps: MutationDeps = {}): MutationReport {
	const scored = modules.map((module) => runModuleMutation(module, deps));
	const total = scored.reduce((sum, m) => sum + m.total, 0);
	const killed = scored.reduce((sum, m) => sum + m.killed, 0);
	return { modules: scored, totals: { total, killed, survived: total - killed } };
}

/** Parse and validate a floors file; throws on a bad shape (mapped to exit 2 by `main`). */
export function loadFloors(text: string, displayPath: string): FloorsFile {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (error) {
		throw new Error(`floors ${displayPath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
	}
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`floors ${displayPath} must be a JSON object`);
	const o = raw as Record<string, unknown>;
	if (o["version"] !== 1) throw new Error(`floors ${displayPath} has version ${JSON.stringify(o["version"])}, expected 1`);
	const mutation = o["mutation"] as Record<string, unknown> | undefined;
	const namedFloor = mutation?.["namedRegressionFloorPct"];
	if (typeof namedFloor !== "number" || Number.isNaN(namedFloor) || namedFloor < 0 || namedFloor > 100) {
		throw new Error(`floors ${displayPath} mutation.namedRegressionFloorPct must be a number in [0, 100]`);
	}
	const modules = mutation?.["modules"] as Record<string, unknown> | undefined;
	if (typeof modules !== "object" || modules === null || Array.isArray(modules)) {
		throw new Error(`floors ${displayPath} mutation.modules must be an object keyed by module path`);
	}
	for (const [path, entry] of Object.entries(modules)) {
		const row = entry as Record<string, unknown> | null;
		const floor = row?.["mutationFloorPct"];
		if (typeof floor !== "number" || Number.isNaN(floor) || floor < 0 || floor > 100) {
			throw new Error(`floors ${displayPath} mutation.modules.${path}.mutationFloorPct must be a number in [0, 100]`);
		}
	}
	const equivalent = o["equivalentMutants"];
	if (equivalent !== undefined && (!Array.isArray(equivalent) || equivalent.some((v) => typeof v !== "string"))) {
		throw new Error(`floors ${displayPath} equivalentMutants must be an array of mutant ids`);
	}
	return {
		version: 1,
		mutation: {
			namedRegressionFloorPct: namedFloor,
			modules: Object.fromEntries(
				Object.entries(modules).map(([path, entry]) => {
					const row = entry as Record<string, unknown>;
					return [path, { mutationFloorPct: row["mutationFloorPct"] as number, namedMutants: (row["namedMutants"] as string[] | undefined) ?? [] }];
				}),
			),
		},
		equivalentMutants: (equivalent as string[] | undefined) ?? [],
	};
}

/**
 * The floor verdict: per-module shortfalls and any surviving named
 * regression. Empty when at/above every floor. Pure: no I/O.
 */
export function checkMutationFloors(report: MutationReport, floors: FloorsFile): string[] {
	const breaches: string[] = [];
	for (const scored of report.modules) {
		const floor = floors.mutation.modules[scored.module];
		if (floor === undefined) continue;
		if (scored.scorePct === null) {
			breaches.push(`${scored.module}: baseline tests do not pass, mutation score unknown (floor ${floor.mutationFloorPct.toFixed(2)})`);
		} else if (scored.scorePct < floor.mutationFloorPct) {
			breaches.push(`${scored.module}: mutation ${scored.scorePct.toFixed(2)} below floor ${floor.mutationFloorPct.toFixed(2)}`);
		}
	}
	for (const named of NAMED_MUTANTS) {
		const scored = report.modules.find((m) => m.module === named.module);
		const outcome = scored?.survived.find((s) => s.id === named.id);
		if (outcome !== undefined) {
			breaches.push(`${named.module}: named regression ${named.id} survived (named floor ${floors.mutation.namedRegressionFloorPct.toFixed(2)})`);
		}
	}
	return breaches;
}

/** Flatten numeric leaves to `dot.path` keys for the ratchet diff. */
function flattenNumbers(value: unknown, prefix: string, out: Map<string, number>): void {
	if (typeof value === "number" && Number.isFinite(value)) {
		out.set(prefix, value);
		return;
	}
	if (typeof value !== "object" || value === null || Array.isArray(value)) return;
	for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
		flattenNumbers(child, prefix === "" ? key : `${prefix}.${key}`, out);
	}
}

/**
 * Ratchet check on a floors change: every floor that falls (or is removed)
 * is `lowered`; the change passes only when every lowered floor is named in
 * the PR body (the owner-visible act). Raising floors always passes. Pure.
 */
export function checkFloorRatchet(previousText: string, nextText: string, prBody: string): { ok: boolean; lowered: string[]; unnamed: string[] } {
	const previous = new Map<string, number>();
	const next = new Map<string, number>();
	flattenNumbers(JSON.parse(previousText), "", previous);
	flattenNumbers(JSON.parse(nextText), "", next);
	const lowered: string[] = [];
	for (const [path, oldValue] of previous) {
		const newValue = next.get(path);
		if (newValue === undefined || newValue < oldValue) lowered.push(path);
	}
	const unnamed = lowered.filter((path) => prBody.includes(path.split("mutation.modules.")[1]?.split(".")[0] ?? path) === false);
	return { ok: unnamed.length === 0, lowered, unnamed };
}

/** The human report: one line per module, survivors named with their triage. */
export function formatReport(report: MutationReport): string {
	const lines = report.modules.map((m) => {
		const head = m.scorePct === null ? `${m.module}: baseline failing, score unknown` : `${m.module}: ${m.killed}/${m.total} killed (${m.scorePct.toFixed(2)}%)`;
		const survivors = m.survived.map((s) => `  survived ${s.id} [${s.triage ?? "add-test"}]`);
		return [head, ...survivors].join("\n");
	});
	return [`mutation ${report.totals.killed}/${report.totals.total} killed, ${report.totals.survived} survived`, ...lines].join("\n");
}

export interface MutationMainDeps {
	root?: string;
	readFile?: (path: string) => string;
	writeFile?: (path: string, text: string) => void;
	runTests?: (testFile: string) => number;
	out?: (text: string) => void;
	err?: (text: string) => void;
}

export async function main(argv: readonly string[], deps: MutationMainDeps = {}): Promise<number> {
	const out = deps.out ?? ((text: string) => process.stdout.write(text));
	const err = deps.err ?? ((text: string) => process.stderr.write(text));
	const readFile = deps.readFile ?? ((path: string) => readFileSync(path, "utf8"));
	let modules: string[] = [...DEFAULT_MODULES];
	let floorsPath = DEFAULT_FLOORS_PATH;
	let checkFloors = false;
	let json = false;
	let maxMutants: number | undefined;
	let ratchetCheck: [string, string] | null = null;
	let prBodyFile: string | null = null;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--module" && i + 1 < argv.length) {
			modules.push(argv[++i] as string);
			if (modules.length === DEFAULT_MODULES.length + 1) modules = modules.slice(DEFAULT_MODULES.length);
		} else if (arg === "--floors" && i + 1 < argv.length) {
			floorsPath = argv[++i] as string;
		} else if (arg === "--check-floors") {
			checkFloors = true;
		} else if (arg === "--json") {
			json = true;
		} else if (arg === "--max-mutants" && i + 1 < argv.length) {
			maxMutants = Number(argv[++i]);
			if (Number.isNaN(maxMutants) || maxMutants < 0) {
				err(`${USAGE}\n`);
				return 2;
			}
		} else if (arg === "--ratchet-check" && i + 2 < argv.length) {
			ratchetCheck = [argv[i + 1] as string, argv[i + 2] as string];
			i += 2;
		} else if (arg === "--pr-body-file" && i + 1 < argv.length) {
			prBodyFile = argv[++i] as string;
		} else {
			err(`${USAGE}\n`);
			return 2;
		}
	}
	if (ratchetCheck !== null) {
		if (prBodyFile === null) {
			err(`--ratchet-check needs --pr-body-file with the PR body\n${USAGE}\n`);
			return 2;
		}
		let verdict: { ok: boolean; lowered: string[]; unnamed: string[] };
		try {
			verdict = checkFloorRatchet(readFile(ratchetCheck[0]), readFile(ratchetCheck[1]), readFile(prBodyFile));
		} catch (error) {
			err(`ratchet check failed: ${error instanceof Error ? error.message : String(error)}\n`);
			return 2;
		}
		if (json) out(`${JSON.stringify(verdict)}\n`);
		else out(verdict.ok ? "clean: floors only rose\n" : `floor lowered without the PR naming it as an owner-visible act (${verdict.unnamed.join(", ")})\n`);
		return verdict.ok ? 0 : 1;
	}
	let floors: FloorsFile | null = null;
	if (checkFloors) {
		try {
			floors = loadFloors(readFile(floorsPath), floorsPath);
		} catch (error) {
			err(`${error instanceof Error ? error.message : String(error)}\n`);
			return 2;
		}
	}
	let report: MutationReport;
	try {
		report = runMutationReport(modules, {
			...(deps.root === undefined ? {} : { root: deps.root }),
			...(deps.readFile === undefined ? {} : { readFile: deps.readFile }),
			...(deps.writeFile === undefined ? {} : { writeFile: deps.writeFile }),
			...(deps.runTests === undefined ? {} : { runTests: deps.runTests }),
			...(maxMutants === undefined ? {} : { maxMutants }),
			...(floors?.equivalentMutants === undefined ? {} : { equivalentMutants: floors.equivalentMutants }),
		});
	} catch (error) {
		err(`mutation run failed: ${error instanceof Error ? error.message : String(error)}\n`);
		return 2;
	}
	if (json) {
		out(`${JSON.stringify(report)}\n`);
	} else {
		out(`${formatReport(report)}\n`);
	}
	if (floors !== null) {
		const breaches = checkMutationFloors(report, floors);
		if (breaches.length > 0) {
			if (json === false) out(`mutation below floor:\n${breaches.join("\n")}\n`);
			return 1;
		}
	}
	return 0;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
