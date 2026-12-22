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
 *
 * R5  A plane implementation file lives in `packages/mcp-server/src/planes/`.
 *     "Plane implementation" is anchored to the `DataPlane` contract in
 *     `planes/plane-kit.ts` (`implements DataPlane`, `extends PlaneCore`, or a
 *     `DataPlane` annotation): a non-test file under
 *     `packages/mcp-server/src/` outside `planes/` is flagged only when it
 *     actually implements a plane AND its stem carries a
 *     `plane`/`planes`/`dataplane` token or equals a `planes/` stem (a second
 *     `nats.ts` outside the folder). A stem or token alone never flags a file,
 *     so adding `planes/cache.ts` cannot flag the unrelated `src/cache.ts`.
 *     Existing exceptions are listed with their reason; a new flagged file
 *     fails, but a stale exception (rename/removal) does not.
 *     (R4 — the xstate server-import ban — is owned by phase 134, not here.)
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

/** The basename stem of a repo-relative path (`.../nats.ts` -> `nats`). */
function stemOf(rel: string): string {
	const base = rel.split("/").pop() ?? rel;
	return base.endsWith(".ts") ? base.slice(0, -3) : base;
}

/** Markers that a file actually implements the DataPlane contract (planes/plane-kit.ts). */
const PLANE_IMPL_MARKERS = [/\bimplements\s+DataPlane\b/, /\bextends\s+PlaneCore\b/, /:\s*DataPlane\b/];

function implementsDataPlane(path: string): boolean {
	const text = readFileSync(path, "utf8");
	return PLANE_IMPL_MARKERS.some((marker) => marker.test(text));
}

/**
 * R5 predicate: is this repo-relative path a plane implementation file
 * outside `planes/`? `planeStems` are the stems of the non-test files inside
 * `planes/` today, so the predicate follows the tree as planes are added.
 * `implementsPlane` anchors the stem/token branches to files that actually
 * implement a plane, so mere stem reuse outside `planes/` is not flagged.
 */
function isPlaneImplementationOutsidePlanes(rel: string, planeStems: ReadonlySet<string>, implementsPlane: boolean): boolean {
	if (!rel.startsWith("packages/mcp-server/src/")) return false;
	if (rel.startsWith("packages/mcp-server/src/planes/")) return false;
	if (rel.includes("/__fixtures__/")) return false;
	if (!implementsPlane) return false;
	const stem = stemOf(rel);
	if (planeStems.has(stem)) return true;
	return /(^|-)(plane|planes|dataplane)(-|$)/.test(stem);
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

	test("R5: plane implementation files live in planes/, except the listed controllers and adapters", () => {
		const planeStems = new Set(sourceFiles(PLANES, []).map((file) => stemOf(relPath(file))));
		// Planted violations: the predicate catches a new plane file outside
		// planes/ by token and by stem, accepts the same names inside it, and
		// does not flag a stem/token match that implements no plane.
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/kafka-plane.ts", planeStems, true)).toBe(true);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/planes/kafka.ts", planeStems, true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/nats.ts", planeStems, true)).toBe(true);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/planes/nats.ts", planeStems, true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/cli/src/kafka-plane.ts", planeStems, true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/cache.ts", planeStems, false)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/cache.ts", new Set(["cache"]), false)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/kafka-plane.ts", planeStems, false)).toBe(false);
		const found: string[] = [];
		for (const file of files) {
			const rel = relPath(file);
			const implementsPlane =
				rel.startsWith("packages/mcp-server/src/") && !rel.startsWith("packages/mcp-server/src/planes/") && implementsDataPlane(file);
			if (isPlaneImplementationOutsidePlanes(rel, planeStems, implementsPlane)) found.push(rel);
		}
		// Each exception predates R5 and is kept beside the code it serves; a
		// new plane client must be created inside planes/ instead.
		const allowed = [
			// Router selecting a plane per data class; owns no transport.
			"packages/mcp-server/src/dataplane-router.ts",
			// Recording docs-plane fake (test double) for rehearsal and client tests.
			"packages/mcp-server/src/docs-plane-fake.ts",
			// v1.18 plane controller composing the Qdrant/Redpanda/ClickHouse planes.
			"packages/mcp-server/src/extra-planes.ts",
			// Analytics side of the extra planes, held apart from the controller.
			"packages/mcp-server/src/extra-planes-analytics.ts",
			// Forget-to-Hindsight-delete adapter, kept beside pure memory-forget.ts.
			"packages/mcp-server/src/memory-forget-plane.ts",
		];
		// Subset, not equality: a new flagged file fails, but a legitimate
		// plane addition or a rename/removal of a listed exception does not.
		expect(found.filter((rel) => !allowed.includes(rel))).toEqual([]);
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
});
