/**
 * Architecture fitness rules, checked on the TypeScript AST of every non-test
 * source file. Each rule compares the violations it finds against an explicit
 * allowlist. The lists are ratchets: a new violation fails the test, and so does
 * a listed violation that no longer exists, so the lists only shrink.
 *
 * R1  Planes do not import cognition modules (`anda/`, `anda-*`, `memory-*`,
 *     `brief*`). The Anda plane is the cognition adapter, so it may import only
 *     the port contract and the FSM types.
 * R2  The CLI does not import mcp-server internals. Existing violations are
 *     listed as debt; new ones fail.
 * R3  A source file that calls `fetch` (or an injected `fetchImpl`) bounds the
 *     call in the same file with `AbortSignal.timeout`, `AbortController`, or
 *     `withDeadline`. Pass-through wrappers whose caller supplies the bound are
 *     listed with their reason.
 * R4  `xstate` (and `@xstate/*`) is UI-only (ADR 0025, XFD-51/XFD-58): any
 *     import outside a future `packages/ui/**` package fails in non-test
 *     source under `packages/`, `scripts/`, or `tools/`, and so does an
 *     `xstate`/`@xstate/*` entry in `dependencies`/`devDependencies` of the
 *     root or any package `package.json` outside `packages/ui/`. The
 *     allowlist is empty: no UI package exists yet, so the count is zero.
 */
import { describe, expect, test } from "bun:test";
import ts from "typescript";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const MCP_SRC = resolve(ROOT, "packages/mcp-server/src");
const CLI_SRC = resolve(ROOT, "packages/cli/src");
const PLANES = resolve(MCP_SRC, "planes");

const SKIPPED_DIRS: Record<string, true> = { node_modules: true, dist: true, coverage: true };

function sourceFiles(dir: string, out: string[]): string[] {
	for (const name of readdirSync(dir)) {
		if (name.startsWith(".") || SKIPPED_DIRS[name] === true) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			sourceFiles(path, out);
			continue;
		}
		if (!path.endsWith(".ts")) continue;
		if (path.endsWith(".d.ts") || path.endsWith(".test.ts") || path.endsWith(".test-support.ts")) continue;
		out.push(path);
	}
	return out;
}

function parse(path: string): ts.SourceFile {
	return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
}

function moduleSpecifiers(sf: ts.SourceFile): string[] {
	const specs: string[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) specs.push(node.moduleSpecifier.text);
		if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
			specs.push(node.moduleSpecifier.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return specs;
}

function callsFetch(sf: ts.SourceFile): boolean {
	let found = false;
	const visit = (node: ts.Node): void => {
		if (found) return;
		if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
			if (node.expression.text === "fetch" || node.expression.text === "fetchImpl") found = true;
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return found;
}

const BOUND_MARKERS = ["AbortSignal.timeout", "AbortController", "withDeadline"];

function boundedInFile(path: string): boolean {
	const text = readFileSync(path, "utf8");
	return BOUND_MARKERS.some((marker) => text.includes(marker));
}

function relPath(path: string): string {
	return relative(ROOT, path);
}

/** A relative specifier that resolves into `target` (an absolute directory). */
function resolvesInto(file: string, spec: string, target: string): boolean {
	if (!spec.startsWith(".")) return false;
	const resolved = resolve(dirname(file), spec);
	return resolved === target || resolved.startsWith(`${target}/`);
}

function sortedUnique(values: Iterable<string>): string[] {
	return [...new Set(values)].sort();
}

/** The XState package family: `xstate`, its subpaths, and `@xstate/*`. */
function isXStateSpecifier(spec: string): boolean {
	return spec === "xstate" || spec.startsWith("xstate/") || spec.startsWith("@xstate/");
}

/** The one path where XState may live (ADR 0025); the package does not exist yet. */
function isUiPackagePath(rel: string): boolean {
	const normalized = rel.split("\\").join("/");
	return normalized === "packages/ui" || normalized.startsWith("packages/ui/");
}

/** Every module specifier in a file, including dynamic `import("…")` calls. */
function allSpecifiers(sf: ts.SourceFile): string[] {
	const specs = moduleSpecifiers(sf);
	const visit = (node: ts.Node): void => {
		if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length === 1) {
			const arg = node.arguments[0];
			if (arg !== undefined && ts.isStringLiteral(arg)) specs.push(arg.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(sf);
	return specs;
}

function xstateImportViolations(entries: readonly { rel: string; specs: readonly string[] }[]): string[] {
	const found: string[] = [];
	for (const entry of entries) {
		if (isUiPackagePath(entry.rel)) continue;
		for (const spec of entry.specs) {
			if (isXStateSpecifier(spec)) found.push(`${entry.rel} -> ${spec}`);
		}
	}
	return sortedUnique(found);
}

function xstateDependencyViolations(entries: readonly { rel: string; manifest: unknown }[]): string[] {
	const found: string[] = [];
	for (const entry of entries) {
		if (isUiPackagePath(entry.rel)) continue;
		if (entry.manifest === null || typeof entry.manifest !== "object" || Array.isArray(entry.manifest)) continue;
		for (const field of ["dependencies", "devDependencies"]) {
			const deps = (entry.manifest as Record<string, unknown>)[field];
			if (deps === null || typeof deps !== "object" || Array.isArray(deps)) continue;
			for (const name of Object.keys(deps)) {
				if (isXStateSpecifier(name)) found.push(`${entry.rel} -> ${field}.${name}`);
			}
		}
	}
	return sortedUnique(found);
}

function manifestPaths(dir: string, out: string[]): string[] {
	for (const name of readdirSync(dir)) {
		if (name.startsWith(".") || SKIPPED_DIRS[name] === true) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			manifestPaths(path, out);
			continue;
		}
		if (name === "package.json") out.push(path);
	}
	return out;
}

describe("architecture fitness", () => {
	const files = sourceFiles(ROOT + "/packages", []).concat(sourceFiles(ROOT + "/scripts", []), sourceFiles(ROOT + "/tools", []));

	test("the scan sees the whole source tree, so an empty result means no violations", () => {
		expect(files.length).toBeGreaterThan(500);
	});

	test("R1: planes do not import cognition modules beyond the Anda plane's port and FSM types", () => {
		const found: string[] = [];
		for (const file of sourceFiles(PLANES, [])) {
			for (const spec of moduleSpecifiers(parse(file))) {
				if (/^\.\.\/(anda\/|anda-|memory-|brief)/.test(spec)) found.push(`${relPath(file)} -> ${spec}`);
			}
		}
		const allowed = ["packages/mcp-server/src/planes/anda.ts -> ../anda/fsm.ts", "packages/mcp-server/src/planes/anda.ts -> ../anda/port.ts"];
		expect(sortedUnique(found)).toEqual(sortedUnique(allowed));
	});

	test("R2: the CLI imports no mcp-server internals beyond the listed debt", () => {
		const found: string[] = [];
		for (const file of sourceFiles(CLI_SRC, [])) {
			for (const spec of moduleSpecifiers(parse(file))) {
				if (resolvesInto(file, spec, MCP_SRC)) found.push(`${relPath(file)} -> ${spec}`);
			}
		}
		const debt = [
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/blob-store.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/capsule.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/event.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/memory-record.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/memory-verify.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/redact.ts",
			"packages/cli/src/capsule.ts -> ../../mcp-server/src/types.ts",
			"packages/cli/src/corpus/eval.ts -> ../../../mcp-server/src/redact.ts",
			"packages/cli/src/docs/feedback.ts -> ../../../mcp-server/src/redact.ts",
			"packages/cli/src/docs/ingest-all.ts -> ../../../mcp-server/src/docs-allmarkdown.ts",
			"packages/cli/src/index.ts -> ../../mcp-server/src/blob-store.ts",
			"packages/cli/src/lessons.ts -> ../../mcp-server/src/lesson-content.ts",
			"packages/cli/src/lessons.ts -> ../../mcp-server/src/redact.ts",
			"packages/cli/src/migration-health.ts -> ../../mcp-server/src/index-store.ts",
			"packages/cli/src/migration-health.ts -> ../../mcp-server/src/migration-health.ts",
			"packages/cli/src/session/checkpoint.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/client.ts -> ../../../mcp-server/src/redact.ts",
			"packages/cli/src/session/client.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/command.ts -> ../../../mcp-server/src/redact.ts",
			"packages/cli/src/session/command.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/command.ts -> ../../../mcp-server/src/types.ts",
			"packages/cli/src/session/hook.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/omp-fork.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/pending.ts -> ../../../mcp-server/src/redact.ts",
			"packages/cli/src/session/pending.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/rollback.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/testkit.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/session/trigger-policy.ts -> ../../../mcp-server/src/session-events.ts",
			"packages/cli/src/skills.ts -> ../../mcp-server/src/skills/propose.ts",
			"packages/cli/src/worktree/command.ts -> ../../../mcp-server/src/types.ts",
			"packages/cli/src/worktree/command.ts -> ../../../mcp-server/src/worktree-registry.ts",
			"packages/cli/src/worktree/merge-back.ts -> ../../../mcp-server/src/types.ts",
			"packages/cli/src/worktree/scope.ts -> ../../../mcp-server/src/repo-scope.ts",
		];
		expect(sortedUnique(found)).toEqual(sortedUnique(debt));
	});

	test("R3: every source file that calls fetch bounds the call in the same file, except listed pass-throughs", () => {
		const found: string[] = [];
		for (const file of files) {
			const rel = relPath(file);
			const inScope = rel.startsWith("scripts/") || rel.startsWith("tools/") || (rel.startsWith("packages/") && rel.includes("/src/"));
			if (!inScope) continue;
			if (!callsFetch(parse(file))) continue;
			if (!boundedInFile(file)) found.push(rel);
		}
		const debt = [
			"packages/cli/src/corpus/index.ts",
			"packages/mcp-server/src/remote-tei-pool.ts",
			"scripts/docs-eval.ts",
			"scripts/host-smoke.ts",
			"scripts/ledger-read-eval/run.ts",
		];
		expect(sortedUnique(found)).toEqual(sortedUnique(debt));
	});

	test("R4: no xstate import outside a future packages/ui/** in non-test source (empty allowlist)", () => {
		const entries = files.map((file) => ({ rel: relPath(file), specs: allSpecifiers(parse(file)) }));
		expect(xstateImportViolations(entries)).toEqual([]);
	});

	test("R4 planted: an xstate import in a package or script source fails, one under packages/ui/** passes", () => {
		const planted = ts.createSourceFile("planted.ts", 'import { createMachine } from "xstate";\nconst ui = () => import("@xstate/react");\n', ts.ScriptTarget.Latest, true);
		expect(allSpecifiers(planted)).toEqual(["xstate", "@xstate/react"]);
		expect(
			xstateImportViolations([
				{ rel: "packages/mcp-server/src/planted.ts", specs: ["xstate"] },
				{ rel: "scripts/planted.ts", specs: ["xstate/react"] },
				{ rel: "packages/cli/src/planted.ts", specs: allSpecifiers(planted) },
				{ rel: "packages/ui/src/planted.ts", specs: ["xstate"] },
				{ rel: "packages/mcp-server/src/clean.ts", specs: ["typescript"] },
			]),
		).toEqual([
			"packages/cli/src/planted.ts -> @xstate/react",
			"packages/cli/src/planted.ts -> xstate",
			"packages/mcp-server/src/planted.ts -> xstate",
			"scripts/planted.ts -> xstate/react",
		]);
	});

	test("R4: no xstate dependency in the root or any package package.json outside packages/ui/**", () => {
		const paths = [join(ROOT, "package.json"), ...manifestPaths(resolve(ROOT, "packages"), [])];
		const entries = paths.map((path) => ({ rel: relPath(path), manifest: JSON.parse(readFileSync(path, "utf8")) as unknown }));
		expect(entries.length).toBeGreaterThan(10);
		expect(xstateDependencyViolations(entries)).toEqual([]);
	});

	test("R4 planted: an xstate dependency outside packages/ui/** fails, inside it passes", () => {
		expect(
			xstateDependencyViolations([
				{ rel: "packages/mcp-server/package.json", manifest: { dependencies: { xstate: "^5.0.0" } } },
				{ rel: "package.json", manifest: { devDependencies: { "@xstate/react": "^5.0.0" } } },
				{ rel: "packages/ui/package.json", manifest: { dependencies: { xstate: "^5.0.0" } } },
				{ rel: "packages/cli/package.json", manifest: { dependencies: { typescript: "^5.9.3" } } },
			]),
		).toEqual(["package.json -> devDependencies.@xstate/react", "packages/mcp-server/package.json -> dependencies.xstate"]);
	});
});
