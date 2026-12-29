/**
 * Architecture fitness rules, checked on the TypeScript AST of every non-test
 * source file. Each rule compares the violations it finds against an explicit
 * allowlist. The lists are ratchets: a new violation fails the test, and so does
 * a listed violation that no longer exists, so the lists only shrink.
 *
 * R1  Planes do not import cognition modules (`anda/`, `anda-*`, `memory-*`,
 *     `brief*`). The Anda plane (`anda.ts`, `anda-brain.ts`) is the cognition
 *     adapter, so it may import only the port contract and the FSM types.
 * R2  The CLI does not import mcp-server internals. Existing violations are
 *     listed as debt; new ones fail.
 * R3  A source file that calls `fetch` (or an injected `fetchImpl`) bounds the
 *     call in the same file with `AbortSignal.timeout`, `AbortController`, or
 *     `withDeadline`. Pass-through wrappers whose caller supplies the bound are
 *     listed with their reason.
 * R4  `xstate` (and `@xstate/*`) is confined to its two homes (ADR 0025,
 *     XFD-51/XFD-58, as narrowed by ADR 0028 for the vendored continuum
 *     kernel): any statically known import outside `packages/ui/**` and
 *     the kernel's own `packages/continuum-kernel/src/**`,
 *     `packages/continuum-kernel/test/**` and
 *     `packages/continuum-kernel/package.json` (exempted by `isXstateHome`;
 *     pinned by the "R4 planted: only the continuum kernel's src, test and
 *     manifest may use xstate; the rest of its tree, its consumers and
 *     look-alike packages may not" test) fails in any JS/TS source (`.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/
 *     `.mjs`/`.cjs`/`.d.ts`, test files included) anywhere in the tree —
 *     `packages/`, `scripts/`, `tools/`, the repo root, any other
 *     top-level package, and hidden (dot-prefixed) directories — except
 *     `node_modules/` and VCS metadata (`.git`/`.hg`/`.svn`) — and so
 *     does an `xstate`/`@xstate/*` entry in any dependency field
 *     (`dependencies`, `devDependencies`, `peerDependencies`,
 *     `optionalDependencies`, `bundledDependencies`, `bundleDependencies`,
 *     `overrides`, `pnpm.overrides`, `resolutions`, `catalog`, `catalogs`,
 *     `workspaces.catalog(s)`) of any `package.json` in the tree, or in
 *     `catalog`/`catalogs`/`overrides` of any `pnpm-workspace.yaml`,
 *     outside the two homes. Statically known covers
 *     literal/concatenated/template specifiers, specifiers held by an
 *     in-scope `const` or never-reassigned `let`/`var`, unshadowed
 *     `require` (including `const`/`let` aliases of it), and direct
 *     `createRequire(…)(…)` calls (bare `createRequire`, or one imported
 *     directly from `node:module`/`module`; a `createRequire` re-exported
 *     through another module is not tracked). It does not cover
 *     parameter-derived, reassigned, or otherwise computed/member-expression
 *     specifiers, so R4 is a gate on statically resolvable forms, not a
 *     proof against deliberately obfuscated dynamic loading. Outside the
 *     two homes the count is zero: no UI package exists yet.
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
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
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

const R4_SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];

/**
 * R4 skips only `node_modules` and VCS metadata. Hidden (dot-prefixed)
 * directories and `dist`/`coverage` are scanned, so they cannot hide an
 * import; symlinked directories are visited once per (real path,
 * `packages/ui/**` membership), so an alias under `packages/ui/**` cannot
 * hide the same real directory outside it (or vice versa).
 */
const R4_SKIPPED_DIRS: Record<string, true> = { node_modules: true, ".git": true, ".hg": true, ".svn": true };

/** R4 scans every JS/TS extension, test files and `.d.ts` included. */
function isR4SourcePath(path: string): boolean {
	const lower = path.toLowerCase();
	return R4_SOURCE_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Real path of `path`, or undefined when it cannot be resolved. */
function tryRealpath(path: string): string | undefined {
	try {
		return realpathSync(path);
	} catch {
		return undefined;
	}
}

/** Dedup key for a traversed directory: real path plus XState-home membership of the logical path. */
function realSeenKey(path: string, real: string): string {
	const rel = relPath(path);
	const normalized = path.split("\\").join("/");
	const allowed = rel.startsWith("..") ? XSTATE_HOME_ANYWHERE.test(normalized) : isXstateHome(rel);
	return `${real}\0${allowed}`;
}

/** Every R4-scanned source file in the tree, from the repo root down. */
function r4SourceFiles(dir: string, out: string[], seen: Set<string> = new Set()): string[] {
	if (seen.size === 0) {
		const root = tryRealpath(dir);
		if (root !== undefined) seen.add(realSeenKey(dir, root));
	}
	for (const name of readdirSync(dir)) {
		if (R4_SKIPPED_DIRS[name] === true) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			const real = tryRealpath(path);
			if (real !== undefined) {
				const key = realSeenKey(path, real);
				if (seen.has(key)) continue;
				seen.add(key);
			}
			r4SourceFiles(path, out, seen);
			continue;
		}
		if (isR4SourcePath(path)) out.push(path);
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

/**
 * The XState package family: `xstate`, its subpaths, and `@xstate/*`, in
 * bare, URL-encoded (`xstate%2f…`), query/hash-carrying, or
 * `node_modules`-relative (`./node_modules/xstate`,
 * `../node_modules/@xstate/react`) forms. A plain relative `./xstate` is
 * not matched: it names a local file, and a re-export shim is caught at
 * the shim's own import site instead.
 */
function isXStateSpecifier(spec: string): boolean {
	// Decode repeatedly (double-encoded forms) and split backslashes after
	// each decode, so `%5c` becomes a path separator it can match on.
	let normalized = spec;
	for (let i = 0; i < 5; i++) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(normalized);
		} catch {
			decoded = normalized.replace(/%2f/gi, "/").replace(/%5c/gi, "/");
		}
		decoded = decoded.split("\\").join("/");
		if (decoded === normalized) break;
		normalized = decoded;
	}
	const core = normalized.split(/[?#]/)[0] ?? normalized;
	if (core === "xstate" || core.startsWith("xstate/") || core.startsWith("@xstate/")) return true;
	const segments = core.split("/");
	for (let i = 0; i + 1 < segments.length; i++) {
		if (segments[i] !== "node_modules") continue;
		if (segments[i + 1] === "xstate") return true;
		if (segments[i + 1] === "@xstate" && segments[i + 2] !== undefined && segments[i + 2] !== "") return true;
	}
	return false;
}

/**
 * Where XState may live: `packages/ui/**` (ADR 0025; no such package yet) and the vendored continuum kernel's
 * `src/`, `test/` and `package.json` (ADR 0028). Anything else under `packages/continuum-kernel/` is not a home.
 */
const XSTATE_HOME_BODY = String.raw`packages\/(?:ui(?:\/|$)|continuum-kernel\/(?:(?:src|test)(?:\/|$)|package\.json$))`;
const XSTATE_HOME = new RegExp(`^${XSTATE_HOME_BODY}`);
/** The same homes matched anywhere in an absolute path, for logical paths that resolve outside the root. */
const XSTATE_HOME_ANYWHERE = new RegExp(String.raw`\/${XSTATE_HOME_BODY}`);

function isXstateHome(rel: string): boolean {
	const normalized = rel.split("\\").join("/").replace(/^\.\//, "");
	return XSTATE_HOME.test(normalized);
}

/**
 * One lexical scope: a name maps to its statically known binding — a
 * `const` (or never-reassigned `let`/`var`) string value, the CommonJS
 * `require` function, or `createRequire` — or to `unknown` when bound but
 * not statically known (parameter, reassigned `let`/`var`, import,
 * destructured binding, ...). An `unknown` entry shadows any outer
 * binding of the same name, so a specifier (or a `require` call) through
 * it resolves to nothing instead of to an unrelated outer binding. No
 * entry at all means the name is unbound in every enclosing scope.
 */
type Binding = { readonly kind: "string"; readonly value: string } | { readonly kind: "unknown" } | { readonly kind: "require" } | { readonly kind: "createRequire" };
const UNKNOWN_BINDING: Binding = { kind: "unknown" };
type Scope = ReadonlyMap<string, Binding>;

function lookupScoped(scopes: readonly Scope[], name: string): Binding | undefined {
	for (let i = scopes.length - 1; i >= 0; i--) {
		const scope = scopes[i];
		if (scope?.has(name)) return scope.get(name);
	}
	return undefined;
}

/** True when the binding is `require`: an alias, or bare unbound `require`. */
function bindingIsRequire(binding: Binding | undefined, name: string): boolean {
	return binding?.kind === "require" || (binding === undefined && name === "require");
}

/** True when the binding is `createRequire`: an alias/import, or bare unbound `createRequire`. */
function bindingIsCreateRequire(binding: Binding | undefined, name: string): boolean {
	return binding?.kind === "createRequire" || (binding === undefined && name === "createRequire");
}

/**
 * Statically known string value of a specifier expression, if any.
 * Identifiers resolve only to an in-scope known string binding (`const`,
 * or a `let`/`var` proven never reassigned in its scope); parameters and
 * reassigned bindings never resolve.
 */
function staticString(node: ts.Node, scopes: readonly Scope[]): string | undefined {
	if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
	if (ts.isIdentifier(node)) {
		const binding = lookupScoped(scopes, node.text);
		return binding?.kind === "string" ? binding.value : undefined;
	}
	if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node)) return staticString(node.expression, scopes);
	if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
		const left = staticString(node.left, scopes);
		const right = staticString(node.right, scopes);
		return left === undefined || right === undefined ? undefined : left + right;
	}
	if (ts.isTemplateExpression(node)) {
		let out = node.head.text;
		for (const span of node.templateSpans) {
			const value = staticString(span.expression, scopes);
			if (value === undefined) return undefined;
			out += value + span.literal.text;
		}
		return out;
	}
	return undefined;
}

function collectBindingNames(name: ts.BindingName, out: string[]): void {
	if (ts.isIdentifier(name)) {
		out.push(name.text);
		return;
	}
	for (const element of name.elements) {
		if (ts.isBindingElement(element)) collectBindingNames(element.name, out);
	}
}

function placeholderNames(list: ts.VariableDeclarationList, scope: Map<string, Binding>): void {
	for (const decl of list.declarations) {
		const names: string[] = [];
		collectBindingNames(decl.name, names);
		for (const name of names) {
			if (!scope.has(name)) scope.set(name, UNKNOWN_BINDING);
		}
	}
}

function collectPatternIdentifiers(expr: ts.Node, out: Set<string>): void {
	if (ts.isIdentifier(expr)) {
		out.add(expr.text);
		return;
	}
	if (ts.isBinaryExpression(expr) && expr.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && expr.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
		collectPatternIdentifiers(expr.left, out);
		return;
	}
	if (ts.isObjectLiteralExpression(expr)) {
		for (const el of expr.properties) {
			if (ts.isShorthandPropertyAssignment(el)) out.add(el.name.text);
			else if (ts.isPropertyAssignment(el)) collectPatternIdentifiers(el.initializer, out);
			else if (ts.isSpreadAssignment(el)) collectPatternIdentifiers(el.expression, out);
		}
	} else if (ts.isArrayLiteralExpression(expr)) {
		for (const el of expr.elements) collectPatternIdentifiers(el, out);
	}
}

/** True for a `var` declaration list (neither `let` nor `const`). */
function isVarDeclarationList(list: ts.VariableDeclarationList): boolean {
	return (list.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let)) === 0;
}

/** Names bound directly by a statement list; `var` names only when `includeVar`. */
function declaredNamesFromStatements(statements: readonly ts.Statement[], includeVar: boolean): Set<string> {
	const out = new Set<string>();
	const addName = (name: ts.DeclarationName | undefined): void => {
		if (name !== undefined && ts.isIdentifier(name)) out.add(name.text);
	};
	for (const stmt of statements) {
		if (ts.isVariableStatement(stmt)) {
			if (!includeVar && isVarDeclarationList(stmt.declarationList)) continue;
			for (const decl of stmt.declarationList.declarations) {
				const names: string[] = [];
				collectBindingNames(decl.name, names);
				for (const name of names) out.add(name);
			}
		} else if (
			ts.isFunctionDeclaration(stmt) ||
			ts.isClassDeclaration(stmt) ||
			ts.isEnumDeclaration(stmt) ||
			ts.isInterfaceDeclaration(stmt) ||
			ts.isTypeAliasDeclaration(stmt)
		) {
			addName(stmt.name);
		} else if (ts.isImportDeclaration(stmt) && stmt.importClause !== undefined) {
			addName(stmt.importClause.name);
			const bindings = stmt.importClause.namedBindings;
			if (bindings !== undefined && ts.isNamespaceImport(bindings)) addName(bindings.name);
			else if (bindings !== undefined && ts.isNamedImports(bindings)) for (const element of bindings.elements) addName(element.name);
		} else if (ts.isImportEqualsDeclaration(stmt)) {
			addName(stmt.name);
		}
	}
	return out;
}

/** `var` declaration lists under `roots`, without crossing function/class/static-block/namespace boundaries. */
function collectVarDeclarationLists(roots: Iterable<ts.Node>): ts.VariableDeclarationList[] {
	const lists: ts.VariableDeclarationList[] = [];
	const visit = (node: ts.Node): void => {
		if (ts.isFunctionLike(node) || ts.isClassDeclaration(node) || ts.isClassExpression(node) || ts.isClassStaticBlockDeclaration(node) || ts.isModuleDeclaration(node)) return;
		if (
			(ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) &&
			node.initializer !== undefined &&
			ts.isVariableDeclarationList(node.initializer) &&
			isVarDeclarationList(node.initializer)
		) {
			lists.push(node.initializer);
		}
		if (ts.isVariableStatement(node) && isVarDeclarationList(node.declarationList)) lists.push(node.declarationList);
		ts.forEachChild(node, visit);
	};
	for (const root of roots) visit(root);
	return lists;
}

function hoistedVarNames(roots: Iterable<ts.Node>): Set<string> {
	const out = new Set<string>();
	for (const list of collectVarDeclarationLists(roots)) {
		for (const decl of list.declarations) {
			const names: string[] = [];
			collectBindingNames(decl.name, names);
			for (const name of names) out.add(name);
		}
	}
	return out;
}

/** Names bound by the scope `node` itself introduces, for shadowing checks in `collectReassignedNames`. */
function scopeNamesForNode(node: ts.Node): Set<string> {
	if (ts.isSourceFile(node)) return new Set([...declaredNamesFromStatements(node.statements, true), ...hoistedVarNames(node.statements)]);
	if (ts.isModuleBlock(node)) return new Set([...declaredNamesFromStatements(node.statements, true), ...hoistedVarNames(node.statements)]);
	if (ts.isBlock(node)) return declaredNamesFromStatements(node.statements, false);
	if (ts.isClassStaticBlockDeclaration(node)) return new Set([...declaredNamesFromStatements(node.body.statements, true), ...hoistedVarNames(node.body.statements)]);
	if (ts.isCaseBlock(node)) return declaredNamesFromStatements(node.clauses.flatMap((clause) => [...clause.statements]), false);
	if (ts.isFunctionLike(node)) {
		const out = new Set<string>();
		if (ts.isFunctionExpression(node) && node.name !== undefined) out.add(node.name.text);
		for (const param of node.parameters) {
			const names: string[] = [];
			collectBindingNames(param.name, names);
			for (const name of names) out.add(name);
		}
		if ("body" in node && node.body !== undefined && ts.isBlock(node.body)) {
			for (const name of declaredNamesFromStatements(node.body.statements, true)) out.add(name);
			for (const name of hoistedVarNames(node.body.statements)) out.add(name);
		}
		return out;
	}
	if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && node.name !== undefined) return new Set([node.name.text]);
	if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
		const out = new Set<string>();
		const names: string[] = [];
		collectBindingNames(node.variableDeclaration.name, names);
		for (const name of names) out.add(name);
		return out;
	}
	if ((ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) && node.initializer !== undefined && ts.isVariableDeclarationList(node.initializer)) {
		// A `var` loop variable belongs to the enclosing function/module scope, not the loop.
		if (isVarDeclarationList(node.initializer)) return new Set();
		const out = new Set<string>();
		for (const decl of node.initializer.declarations) {
			const names: string[] = [];
			collectBindingNames(decl.name, names);
			for (const name of names) out.add(name);
		}
		return out;
	}
	return new Set();
}

/**
 * Names assigned under `roots` that resolve to a binding in the scope the
 * roots belong to. Assignments shadowed by an intervening declaration
 * (nested function/block/class/catch/loop scope) are excluded, while
 * assignments in nested blocks or closures without such a declaration
 * still count against the enclosing binding.
 */
function collectReassignedNames(roots: Iterable<ts.Node>): Set<string> {
	const out = new Set<string>();
	const shadowCounts = new Map<string, number>();
	const addAssigned = (expr: ts.Node): void => {
		const names = new Set<string>();
		collectPatternIdentifiers(expr, names);
		for (const name of names) if ((shadowCounts.get(name) ?? 0) === 0) out.add(name);
	};
	const visit = (node: ts.Node): void => {
		const scopeNames = scopeNamesForNode(node);
		for (const name of scopeNames) shadowCounts.set(name, (shadowCounts.get(name) ?? 0) + 1);
		if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
			addAssigned(node.left);
		}
		if (
			(ts.isPostfixUnaryExpression(node) || ts.isPrefixUnaryExpression(node)) &&
			(node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
		) {
			addAssigned(node.operand);
		}
		if ((ts.isForInStatement(node) || ts.isForOfStatement(node)) && node.initializer !== undefined && !ts.isVariableDeclarationList(node.initializer)) {
			addAssigned(node.initializer);
		}
		ts.forEachChild(node, visit);
		for (const name of scopeNames) {
			const count = (shadowCounts.get(name) ?? 1) - 1;
			if (count <= 0) shadowCounts.delete(name);
			else shadowCounts.set(name, count);
		}
	};
	for (const root of roots) visit(root);
	return out;
}

function bindingsEqual(a: Binding | undefined, b: Binding): boolean {
	if (a === undefined || a.kind !== b.kind) return false;
	return a.kind !== "string" || b.kind !== "string" || a.value === b.value;
}

/** Known binding for an initializer: string, `require` alias, or `createRequire(…)` factory result. */
function bindingForInitializer(init: ts.Expression, scopes: readonly Scope[]): Binding | undefined {
	if (ts.isIdentifier(init)) {
		const binding = lookupScoped(scopes, init.text);
		if (bindingIsRequire(binding, init.text)) return { kind: "require" };
		if (bindingIsCreateRequire(binding, init.text)) return { kind: "createRequire" };
	}
	if (ts.isCallExpression(init) && ts.isIdentifier(init.expression) && bindingIsCreateRequire(lookupScoped(scopes, init.expression.text), init.expression.text)) {
		return { kind: "require" };
	}
	const value = staticString(init, scopes);
	return value === undefined ? undefined : { kind: "string", value };
}

/** One pass filling in known values (`const`, plus never-reassigned `let`/`var`); true if anything changed. */
function fillKnownValues(list: ts.VariableDeclarationList, scope: Map<string, Binding>, enclosing: readonly Scope[], reassigned: ReadonlySet<string>): boolean {
	const isConstDecl = (list.flags & ts.NodeFlags.Const) !== 0;
	let changed = false;
	for (const decl of list.declarations) {
		if (!ts.isIdentifier(decl.name) || decl.initializer === undefined) continue;
		const name = decl.name.text;
		if (!isConstDecl && reassigned.has(name)) continue;
		const value = bindingForInitializer(decl.initializer, [...enclosing, scope]);
		if (value !== undefined && !bindingsEqual(scope.get(name), value)) {
			scope.set(name, value);
			changed = true;
		}
	}
	return changed;
}

/**
 * The scope formed by a statement list: every directly declared name is
 * bound (unknown unless a `const` string initializer is known), so inner
 * declarations shadow outer ones of the same name. With `hoistVars` (a
 * function, module, namespace, or static-block scope) `var` declarations
 * from nested blocks are bound here too, as JavaScript hoisting requires;
 * in a plain block they are left to that enclosing scope.
 */
function scopeFromStatements(statements: readonly ts.Statement[], enclosing: readonly Scope[], hoistVars = false): Map<string, Binding> {
	const scope = new Map<string, Binding>();
	const lists: ts.VariableDeclarationList[] = [];
	const bindUnknown = (name: string): void => {
		if (!scope.has(name)) scope.set(name, UNKNOWN_BINDING);
	};
	for (const stmt of statements) {
		if (ts.isVariableStatement(stmt)) {
			if (!hoistVars && isVarDeclarationList(stmt.declarationList)) continue;
			placeholderNames(stmt.declarationList, scope);
			lists.push(stmt.declarationList);
		} else if (
			(ts.isFunctionDeclaration(stmt) ||
				ts.isClassDeclaration(stmt) ||
				ts.isEnumDeclaration(stmt) ||
				ts.isInterfaceDeclaration(stmt) ||
				ts.isTypeAliasDeclaration(stmt)) &&
			stmt.name !== undefined
		) {
			bindUnknown(stmt.name.text);
		} else if (ts.isImportDeclaration(stmt) && stmt.importClause !== undefined) {
			const clause = stmt.importClause;
			const defaultName: string | undefined = clause.name?.text;
			if (defaultName !== undefined) bindUnknown(defaultName);
			const bindings = clause.namedBindings;
			if (bindings !== undefined && ts.isNamespaceImport(bindings)) {
				bindUnknown(bindings.name.text);
			} else if (bindings !== undefined && ts.isNamedImports(bindings)) {
				const mod = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : "";
				for (const element of bindings.elements) {
					const imported = element.propertyName?.text ?? element.name.text;
					if (imported === "createRequire" && (mod === "node:module" || mod === "module")) scope.set(element.name.text, { kind: "createRequire" });
					else bindUnknown(element.name.text);
				}
			}
		} else if (ts.isImportEqualsDeclaration(stmt)) {
			bindUnknown(stmt.name.text);
		}
	}
	if (hoistVars) {
		for (const list of collectVarDeclarationLists(statements)) {
			placeholderNames(list, scope);
			if (!lists.includes(list)) lists.push(list);
		}
	}
	const reassigned = collectReassignedNames(statements);
	// A multiply-declared (hoisted `var`) name collapses to reassigned once;
	// otherwise conflicting initializers would flip its binding every pass.
	const declarationCounts = new Map<string, number>();
	for (const list of lists) {
		for (const decl of list.declarations) {
			if (ts.isIdentifier(decl.name)) declarationCounts.set(decl.name.text, (declarationCounts.get(decl.name.text) ?? 0) + 1);
		}
	}
	for (const [name, count] of declarationCounts) if (count > 1) reassigned.add(name);
	// Fixpoint, so a binding chain resolves whatever the declaration order.
	let changed = true;
	while (changed) {
		changed = false;
		for (const list of lists) changed = fillKnownValues(list, scope, enclosing, reassigned) || changed;
	}
	return scope;
}

function scopeFromParameters(node: ts.SignatureDeclaration): Map<string, Binding> {
	const scope = new Map<string, Binding>();
	if (ts.isFunctionExpression(node) && node.name !== undefined) scope.set(node.name.text, UNKNOWN_BINDING);
	for (const param of node.parameters) {
		const names: string[] = [];
		collectBindingNames(param.name, names);
		for (const name of names) scope.set(name, UNKNOWN_BINDING);
	}
	return scope;
}

/**
 * Every module specifier in a file: static imports/exports, dynamic
 * `import("…")` (any arity, string/template/concatenated specifier, or a
 * specifier held by an in-scope `const` string), CommonJS `require("…")`,
 * `import x = require("…")`, and `import("…")` types.
 */
function allSpecifiers(sf: ts.SourceFile): string[] {
	const specs = moduleSpecifiers(sf);
	const visit = (node: ts.Node, scopes: readonly Scope[]): void => {
		let childScopes = scopes;
		const pushScope = (scope: Map<string, Binding>): void => {
			childScopes = [...scopes, scope];
		};
		if (ts.isSourceFile(node)) {
			pushScope(scopeFromStatements(node.statements, scopes, true));
		} else if (ts.isBlock(node) || ts.isModuleBlock(node)) {
			pushScope(scopeFromStatements(node.statements, scopes, ts.isModuleBlock(node) || ts.isFunctionLike(node.parent) || ts.isClassStaticBlockDeclaration(node.parent)));
		} else if (ts.isClassStaticBlockDeclaration(node)) {
			pushScope(scopeFromStatements(node.body.statements, scopes, true));
		} else if (ts.isCaseBlock(node)) {
			pushScope(scopeFromStatements(node.clauses.flatMap((clause) => [...clause.statements]), scopes));
		} else if (ts.isFunctionLike(node)) {
			pushScope(scopeFromParameters(node));
		} else if ((ts.isClassDeclaration(node) || ts.isClassExpression(node)) && node.name !== undefined) {
			pushScope(new Map<string, Binding>([[node.name.text, UNKNOWN_BINDING]]));
		} else if (ts.isCatchClause(node) && node.variableDeclaration !== undefined) {
			const scope = new Map<string, Binding>();
			const names: string[] = [];
			collectBindingNames(node.variableDeclaration.name, names);
			for (const name of names) scope.set(name, UNKNOWN_BINDING);
			pushScope(scope);
		} else if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node)) {
			const initializer = node.initializer;
			// A `var` loop variable is hoisted to the enclosing function/module scope, already in `scopes`.
			if (initializer !== undefined && ts.isVariableDeclarationList(initializer) && !isVarDeclarationList(initializer)) {
				const scope = new Map<string, Binding>();
				placeholderNames(initializer, scope);
				const parts: ts.Node[] = [initializer, node.statement];
				if (ts.isForStatement(node)) {
					if (node.condition !== undefined) parts.push(node.condition);
					if (node.incrementor !== undefined) parts.push(node.incrementor);
				} else {
					parts.push(node.expression);
				}
				const reassigned = collectReassignedNames(parts);
				let changed = true;
				while (changed) changed = fillKnownValues(initializer, scope, scopes, reassigned);
				pushScope(scope);
			}
		}
		if (ts.isCallExpression(node) && node.arguments.length >= 1) {
			const arg = node.arguments[0];
			const isDynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
			let isRequire = false;
			if (ts.isIdentifier(node.expression)) {
				isRequire = bindingIsRequire(lookupScoped(childScopes, node.expression.text), node.expression.text);
			} else if (ts.isCallExpression(node.expression) && ts.isIdentifier(node.expression.expression)) {
				// `createRequire(…)("…")` / alias-produced factory called inline.
				isRequire = bindingIsCreateRequire(lookupScoped(childScopes, node.expression.expression.text), node.expression.expression.text);
			}
			if (arg !== undefined && (isDynamicImport || isRequire)) {
				const value = staticString(arg, childScopes);
				if (value !== undefined) specs.push(value);
			}
		}
		if (ts.isImportTypeNode(node)) {
			const arg = ts.isLiteralTypeNode(node.argument) ? node.argument.literal : node.argument;
			if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) specs.push(arg.text);
		}
		if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
			const value = staticString(node.moduleReference.expression, childScopes);
			if (value !== undefined) specs.push(value);
		}
		ts.forEachChild(node, (child) => visit(child, childScopes));
	};
	visit(sf, []);
	return specs;
}

function xstateImportViolations(entries: readonly { rel: string; specs: readonly string[] }[]): string[] {
	const found: string[] = [];
	for (const entry of entries) {
		if (isXstateHome(entry.rel)) continue;
		for (const spec of entry.specs) {
			if (isXStateSpecifier(spec)) found.push(`${entry.rel} -> ${spec}`);
		}
	}
	return sortedUnique(found);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collectMapDeps(found: string[], rel: string, field: string, deps: unknown): void {
	if (!isRecord(deps)) return;
	for (const name of Object.keys(deps)) {
		if (isXStateSpecifier(name)) found.push(`${rel} -> ${field}.${name}`);
	}
}

function collectArrayDeps(found: string[], rel: string, field: string, deps: unknown): void {
	if (!Array.isArray(deps)) return;
	for (const name of deps) {
		if (typeof name === "string" && isXStateSpecifier(name)) found.push(`${rel} -> ${field}.${name}`);
	}
}

function collectOverrideDeps(found: string[], rel: string, field: string, value: unknown): void {
	if (Array.isArray(value)) {
		for (const item of value) collectOverrideDeps(found, rel, field, item);
		return;
	}
	if (!isRecord(value)) return;
	for (const [name, nested] of Object.entries(value)) {
		if (isXStateSpecifier(name)) found.push(`${rel} -> ${field}.${name}`);
		collectOverrideDeps(found, rel, field, nested);
	}
}

function collectCatalogDeps(found: string[], rel: string, field: string, catalogs: unknown): void {
	if (!isRecord(catalogs)) return;
	for (const [catalog, deps] of Object.entries(catalogs)) collectMapDeps(found, rel, `${field}.${catalog}`, deps);
}

/** Every manifest field that can declare a dependency, outside XState's homes. */
function xstateDependencyViolations(entries: readonly { rel: string; manifest: unknown }[]): string[] {
	const found: string[] = [];
	for (const entry of entries) {
		if (isXstateHome(entry.rel) || !isRecord(entry.manifest)) continue;
		const manifest = entry.manifest;
		for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) collectMapDeps(found, entry.rel, field, manifest[field]);
		for (const field of ["bundledDependencies", "bundleDependencies"]) collectArrayDeps(found, entry.rel, field, manifest[field]);
		collectOverrideDeps(found, entry.rel, "overrides", manifest.overrides);
		collectOverrideDeps(found, entry.rel, "resolutions", manifest.resolutions);
		if (isRecord(manifest.pnpm)) {
			collectOverrideDeps(found, entry.rel, "pnpm.overrides", manifest.pnpm.overrides);
			collectMapDeps(found, entry.rel, "pnpm.catalog", manifest.pnpm.catalog);
			collectCatalogDeps(found, entry.rel, "pnpm.catalogs", manifest.pnpm.catalogs);
		}
		collectMapDeps(found, entry.rel, "catalog", manifest.catalog);
		collectCatalogDeps(found, entry.rel, "catalogs", manifest.catalogs);
		if (isRecord(manifest.workspaces)) {
			collectMapDeps(found, entry.rel, "workspaces.catalog", manifest.workspaces.catalog);
			collectCatalogDeps(found, entry.rel, "workspaces.catalogs", manifest.workspaces.catalogs);
		}
	}
	return sortedUnique(found);
}

function unquoteYamlScalar(raw: string): string {
	const trimmed = raw.trim();
	if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
		try {
			return JSON.parse(trimmed) as string;
		} catch {
			return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
		}
	}
	if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1).replace(/''/g, "'");
	return trimmed;
}

/** Keys in a YAML flow fragment, with their brace/bracket depth; comments end the fragment. */
function yamlFlowScan(text: string, startDepth: number): { keys: { name: string; depth: number }[]; endDepth: number } {
	const keys: { name: string; depth: number }[] = [];
	let depth = startDepth;
	let i = 0;
	while (i < text.length) {
		const ch = text[i] as string;
		if (ch === "#") break;
		if (ch === "{" || ch === "[") {
			depth++;
			i++;
			continue;
		}
		if (ch === "}" || ch === "]") {
			depth = Math.max(0, depth - 1);
			i++;
			continue;
		}
		if (ch === "," || ch === " " || ch === "\t") {
			i++;
			continue;
		}
		if (ch === '"' || ch === "'") {
			let j = i + 1;
			let raw = "";
			while (j < text.length) {
				const c = text[j] as string;
				if (ch === '"' && c === "\\" && j + 1 < text.length) {
					raw += text[j + 1] as string;
					j += 2;
					continue;
				}
				if (c === ch) {
					if (ch === "'" && text[j + 1] === "'") {
						raw += "'";
						j += 2;
						continue;
					}
					break;
				}
				raw += c;
				j++;
			}
			let k = j + 1;
			while (k < text.length && (text[k] === " " || text[k] === "\t")) k++;
			if (text[k] === ":") keys.push({ name: raw, depth });
			i = text[k] === ":" ? k + 1 : j + 1;
			continue;
		}
		let j = i;
		while (j < text.length && !/[\s,{}[\]#:]/.test(text[j] as string)) j++;
		if (j === i) {
			i++;
			continue;
		}
		const token = text.slice(i, j);
		let k = j;
		while (k < text.length && (text[k] === " " || text[k] === "\t")) k++;
		if (text[k] === ":") keys.push({ name: token, depth });
		i = text[k] === ":" ? k + 1 : j;
	}
	return { keys, endDepth: depth };
}

const YAML_KEY_LINE = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^:\s#][^:#]*?)\s*:(.*)$/;

/**
 * `xstate`/`@xstate/*` keys under `catalog:`/`catalogs:`/`overrides:` in a
 * pnpm workspace file, in block or flow style, with quoted keys or space
 * before the colon.
 */
function xstatePnpmWorkspaceViolations(entries: readonly { rel: string; text: string }[]): string[] {
	const found: string[] = [];
	for (const entry of entries) {
		if (isXstateHome(entry.rel)) continue;
		let section: "catalog" | "catalogs" | "overrides" | undefined;
		let catalogIndent: number | undefined;
		let flowDepth = 0;
		let flowMode: "catalog" | "catalogs" | "overrides" | undefined;
		const recordFlow = (text: string, mode: "catalog" | "catalogs" | "overrides"): void => {
			const scanned = yamlFlowScan(text, flowDepth);
			for (const key of scanned.keys) {
				const isDep = mode === "overrides" ? key.depth >= 1 : mode === "catalog" ? key.depth === 1 : key.depth === 2;
				if (isDep && section !== undefined && isXStateSpecifier(key.name)) found.push(`${entry.rel} -> ${section}.${key.name}`);
			}
			flowDepth = scanned.endDepth;
			flowMode = flowDepth > 0 ? mode : undefined;
		};
		for (const line of entry.text.split("\n")) {
			const trimmed = line.trim();
			if (trimmed === "" || trimmed.startsWith("#")) continue;
			if (flowDepth > 0 && flowMode !== undefined) {
				recordFlow(line, flowMode);
				continue;
			}
			const indent = line.length - line.trimStart().length;
			if (indent === 0) {
				catalogIndent = undefined;
				const match = YAML_KEY_LINE.exec(trimmed);
				const key = match === null ? undefined : unquoteYamlScalar(match[1] as string);
				section = key === "catalog" || key === "catalogs" || key === "overrides" ? key : undefined;
				if (section === undefined || match === null) continue;
				const rest = (match[2] as string).trim();
				if (rest.startsWith("{") || rest.startsWith("[")) {
					flowDepth = 0;
					recordFlow(rest, section === "catalogs" ? "catalogs" : section);
				}
				continue;
			}
			if (section === undefined) continue;
			let content = trimmed;
			let isListItem = false;
			if (content.startsWith("- ") || content === "-") {
				isListItem = true;
				content = content.slice(1).trim();
			}
			const match = YAML_KEY_LINE.exec(content);
			if (match === null) {
				if (!isListItem) continue;
				const name = unquoteYamlScalar(content);
				if (!isXStateSpecifier(name)) continue;
				if (section === "catalogs") {
					if (catalogIndent === undefined) catalogIndent = indent;
					else if (indent > catalogIndent) found.push(`${entry.rel} -> ${section}.${name}`);
				} else found.push(`${entry.rel} -> ${section}.${name}`);
				continue;
			}
			const name = unquoteYamlScalar(match[1] as string);
			const rest = (match[2] as string).trim();
			if (section === "catalogs") {
				// Catalog names sit at the first indented level (any width,
				// tabs included); dependencies sit deeper than their name.
				if (catalogIndent === undefined) catalogIndent = indent;
				if (indent <= catalogIndent) {
					if (rest.startsWith("{") || rest.startsWith("[")) {
						flowDepth = 0;
						recordFlow(rest, "catalog");
					}
					continue;
				}
			}
			if (isXStateSpecifier(name)) found.push(`${entry.rel} -> ${section}.${name}`);
			if (rest.startsWith("{") || rest.startsWith("[")) {
				flowDepth = 0;
				recordFlow(rest, section === "overrides" ? "overrides" : "catalog");
			}
		}
	}
	return sortedUnique(found);
}

function treePathsNamed(dir: string, fileName: string, out: string[], seen: Set<string> = new Set()): string[] {
	if (seen.size === 0) {
		const root = tryRealpath(dir);
		if (root !== undefined) seen.add(realSeenKey(dir, root));
	}
	for (const name of readdirSync(dir)) {
		if (R4_SKIPPED_DIRS[name] === true) continue;
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			const real = tryRealpath(path);
			if (real !== undefined) {
				const key = realSeenKey(path, real);
				if (seen.has(key)) continue;
				seen.add(key);
			}
			treePathsNamed(path, fileName, out, seen);
			continue;
		}
		if (name === fileName) out.push(path);
	}
	return out;
}

function manifestPaths(dir: string, out: string[]): string[] {
	return treePathsNamed(dir, "package.json", out);
}
/** Markers that a file implements the DataPlane contract (planes/plane-kit.ts): a class, an annotated object, a
 * function or arrow returning one, or an object asserted to be one. A value merely typed against it
 * (`const plane: DataPlane = build()`, an interface member) is a consumer. */
const PLANE_IMPL_MARKERS = [
	/\bimplements\s+DataPlane\b/,
	/\bextends\s+PlaneCore\b/,
	/:\s*DataPlane\s*=\s*\{/,
	/\)\s*:\s*DataPlane\s*(?:\{|=>)/,
	/\b(?:satisfies|as)\s+DataPlane\b/,
];

function implementsDataPlane(path: string): boolean {
	const text = readFileSync(path, "utf8");
	return PLANE_IMPL_MARKERS.some((marker) => marker.test(text));
}

/**
 * R5 predicate: is this repo-relative path a plane implementation outside
 * `planes/`? Any source file under mcp-server that carries a DataPlane marker
 * counts, whatever its name; tests and fixtures may hold fakes.
 */
function isPlaneImplementationOutsidePlanes(rel: string, implementsPlane: boolean): boolean {
	if (!rel.startsWith("packages/mcp-server/src/")) return false;
	if (rel.startsWith("packages/mcp-server/src/planes/")) return false;
	if (rel.includes("/__fixtures__/") || rel.endsWith(".test.ts")) return false;
	return implementsPlane;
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
		const allowed = [
			"packages/mcp-server/src/planes/anda-brain.ts -> ../anda/port.ts",
			"packages/mcp-server/src/planes/anda.ts -> ../anda/fsm.ts",
			"packages/mcp-server/src/planes/anda.ts -> ../anda/port.ts",
		];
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
			"packages/cli/src/migration-health.ts -> ../../mcp-server/src/index-migrations.ts",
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

	test("R5: plane implementation files live in planes/", () => {
		// Planted: a new implementation outside planes/ is flagged under any name;
		// the same file inside planes/, a test fake and a non-implementation are not.
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/milvus.ts", true)).toBe(true);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/kafka-plane.ts", true)).toBe(true);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/planes/milvus.ts", true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/milvus.test.ts", true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/cli/src/milvus.ts", true)).toBe(false);
		expect(isPlaneImplementationOutsidePlanes("packages/mcp-server/src/cache.ts", false)).toBe(false);
		const marked = (source: string): boolean => PLANE_IMPL_MARKERS.some((marker) => marker.test(source));
		const implementations = ["class A implements DataPlane {", "class B extends PlaneCore {", "export const c: DataPlane = {", "function make(): DataPlane {", "export const make = (): DataPlane => ({", "return { name } satisfies DataPlane;", "return raw as DataPlane;"];
		expect(implementations.filter((source) => !marked(source))).toEqual([]);
		expect(["const plane: DataPlane = buildPlane();", "interface Door { plane: DataPlane; open(): DataPlane }"].filter(marked)).toEqual([]);
		const found: string[] = [];
		for (const file of files) {
			const rel = relPath(file);
			if (!rel.startsWith("packages/mcp-server/src/") || rel.startsWith("packages/mcp-server/src/planes/")) continue;
			if (isPlaneImplementationOutsidePlanes(rel, implementsDataPlane(file))) found.push(rel);
		}
		expect(found).toEqual([]);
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

	test("R4 planted: only the continuum kernel's src, test and manifest may use xstate; the rest of its tree, its consumers and look-alike packages may not", () => {
		const specs = ["xstate"];
		expect(xstateImportViolations([
			{ rel: "packages/continuum-kernel/src/x.ts", specs },
			{ rel: "packages/continuum-kernel/test/x.test.ts", specs },
			{ rel: "packages/continuum-kernel/server/x.ts", specs },
			{ rel: "packages/continuum-kernel/x.ts", specs },
			{ rel: "packages/continuum-kernel/srcx/x.ts", specs },
			{ rel: "packages/continuum-kernel-extra/src/x.ts", specs },
			{ rel: "packages/mcp-server/src/gpc/x.ts", specs },
		])).toEqual([
			"packages/continuum-kernel-extra/src/x.ts -> xstate",
			"packages/continuum-kernel/server/x.ts -> xstate",
			"packages/continuum-kernel/srcx/x.ts -> xstate",
			"packages/continuum-kernel/x.ts -> xstate",
			"packages/mcp-server/src/gpc/x.ts -> xstate",
		]);
		const manifest = { dependencies: { xstate: "5.33.5" } };
		const found = xstateDependencyViolations([
			{ rel: "packages/continuum-kernel/package.json", manifest },
			{ rel: "packages/continuum-kernel/server/package.json", manifest },
			{ rel: "packages/mcp-server/package.json", manifest },
		]);
		expect(found).toHaveLength(2);
		expect(found[0]).toContain("packages/continuum-kernel/server/package.json");
		expect(found[1]).toContain("packages/mcp-server/package.json");
	});

	test("R4: no xstate import outside XState's homes in any JS/TS source in the tree (empty allowlist)", () => {
		const r4Files = r4SourceFiles(ROOT, []);
		expect(r4Files.length).toBeGreaterThan(500);
		const entries = r4Files.map((file) => ({ rel: relPath(file), specs: allSpecifiers(parse(file)) }));
		expect(xstateImportViolations(entries)).toEqual([]);
	}, 60_000);

	test("R4 planted: an xstate import in a package or script source fails, one under packages/ui/** passes", () => {
		const planted = ts.createSourceFile(
			"planted.ts",
			[
				'import { createMachine } from "xstate";',
				'const ui = () => import("@xstate/react");',
				'const req = require("xstate");',
				"const tpl = () => import(`@xstate/vue`);",
				'const concat = () => import("x" + "state");',
				'const specName = "@xstate/react";',
				"const dynVar = () => import(specName);",
				'const dynOpts = () => import("xstate", {});',
				'const tplExpr = () => import(`x${"state"}`);',
				"const reqTpl = require(`xstate`);",
				'type T = import("xstate").Machine;',
				"",
			].join("\n"),
			ts.ScriptTarget.Latest,
			true,
		);
		expect(allSpecifiers(planted)).toEqual(["xstate", "@xstate/react", "xstate", "@xstate/vue", "xstate", "@xstate/react", "xstate", "xstate", "xstate", "xstate"]);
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
			"packages/cli/src/planted.ts -> @xstate/vue",
			"packages/cli/src/planted.ts -> xstate",
			"packages/mcp-server/src/planted.ts -> xstate",
			"scripts/planted.ts -> xstate/react",
		]);
	});

	test("R4 planted: variable specifiers resolve only to an in-scope const, shadowed bindings win", () => {
		const scoped = ts.createSourceFile(
			"planted-scoped.ts",
			[
				'function shadowed() { const s = "xstate"; return import(s); }',
				'const s = "typescript";',
				"const outerUse = () => import(s);",
				'const p = "xstate";',
				"function paramShadow(p: string) { return import(p); }",
				"const pUse = () => import(p);",
				'let reassigned = "typescript";',
				'reassigned = "xstate";',
				"const reassignedUse = () => import(reassigned);",
				'const outerConst = "xstate";',
				'function letShadow() { let outerConst = "typescript"; return import(outerConst); }',
				"const outerConstUse = () => import(outerConst);",
				'let destrArr = "typescript"; [destrArr = "xstate"] = ["y"]; const destrArrUse = () => import(destrArr);',
				'let destrObj = "xstate"; ({p: destrObj = "typescript"} = {p: "y"}); const destrObjUse = () => import(destrObj);',
				'var dupSpec = "typescript"; var dupSpec = "xstate"; const dupSpecUse = () => import(dupSpec);',
				"",
			].join("\n"),
			ts.ScriptTarget.Latest,
			true,
		);
		// Inner const wins over the outer one, the parameter and the inner
		// `let` shadow their outer consts, a never-reassigned `let` resolves,
		// and a reassigned `let` never resolves.
		expect(allSpecifiers(scoped)).toEqual(["xstate", "typescript", "xstate", "typescript", "xstate"]);
		expect(xstateImportViolations([{ rel: "packages/cli/src/planted.ts", specs: allSpecifiers(scoped) }])).toEqual(["packages/cli/src/planted.ts -> xstate"]);
	});

	test("R4: no xstate dependency in any package.json in the tree outside XState's homes", () => {
		const paths = manifestPaths(ROOT, []);
		const entries = paths.map((path) => ({ rel: relPath(path), manifest: JSON.parse(readFileSync(path, "utf8")) as unknown }));
		expect(entries.length).toBeGreaterThan(10);
		expect(xstateDependencyViolations(entries)).toEqual([]);
		const yamlEntries = treePathsNamed(ROOT, "pnpm-workspace.yaml", []).map((path) => ({ rel: relPath(path), text: readFileSync(path, "utf8") }));
		expect(xstatePnpmWorkspaceViolations(yamlEntries)).toEqual([]);
	});

	test("R4 planted: an xstate dependency outside packages/ui/** fails, inside it passes", () => {
		expect(
			xstateDependencyViolations([
				{ rel: "packages/mcp-server/package.json", manifest: { dependencies: { xstate: "^5.0.0" } } },
				{ rel: "package.json", manifest: { devDependencies: { "@xstate/react": "^5.0.0" } } },
				{ rel: "scripts/package.json", manifest: { dependencies: { xstate: "^5.0.0" } } },
				{ rel: "tools/example/package.json", manifest: { devDependencies: { "@xstate/react": "^5.0.0" } } },
				{ rel: "new-top-level/package.json", manifest: { dependencies: { xstate: "^5.0.0" } } },
				{ rel: "packages/cli/package.json", manifest: { peerDependencies: { xstate: "^5.0.0" } } },
				{ rel: "packages/cli/package.json", manifest: { optionalDependencies: { "@xstate/react": "^5.0.0" } } },
				{ rel: "tools/x/package.json", manifest: { bundledDependencies: ["xstate"] } },
				{ rel: "tools/y/package.json", manifest: { bundleDependencies: ["@xstate/vue"] } },
				{ rel: "package.json", manifest: { overrides: { foo: { xstate: "^5.0.0" } } } },
				{ rel: "package.json", manifest: { resolutions: { xstate: "5" } } },
				{ rel: "package.json", manifest: { pnpm: { overrides: { "@xstate/react": "^5.0.0" } } } },
				{ rel: "package.json", manifest: { catalog: { xstate: "^5.0.0" } } },
				{ rel: "package.json", manifest: { catalogs: { default: { "@xstate/react": "^5.0.0" } } } },
				{ rel: "package.json", manifest: { workspaces: { packages: ["packages/*"], catalog: { xstate: "^5.0.0" } } } },
				{ rel: "packages/ui/package.json", manifest: { dependencies: { xstate: "^5.0.0" }, peerDependencies: { xstate: "^5.0.0" }, catalog: { xstate: "^5.0.0" } } },
				{ rel: "packages/cli/package.json", manifest: { workspaces: ["packages/*"], dependencies: { typescript: "^5.9.3" } } },
			]),
		).toEqual([
			"new-top-level/package.json -> dependencies.xstate",
			"package.json -> catalog.xstate",
			"package.json -> catalogs.default.@xstate/react",
			"package.json -> devDependencies.@xstate/react",
			"package.json -> overrides.xstate",
			"package.json -> pnpm.overrides.@xstate/react",
			"package.json -> resolutions.xstate",
			"package.json -> workspaces.catalog.xstate",
			"packages/cli/package.json -> optionalDependencies.@xstate/react",
			"packages/cli/package.json -> peerDependencies.xstate",
			"packages/mcp-server/package.json -> dependencies.xstate",
			"scripts/package.json -> dependencies.xstate",
			"tools/example/package.json -> devDependencies.@xstate/react",
			"tools/x/package.json -> bundledDependencies.xstate",
			"tools/y/package.json -> bundleDependencies.@xstate/vue",
		]);
		expect(
			xstatePnpmWorkspaceViolations([
				{ rel: "pnpm-workspace.yaml", text: ["packages:", "  - 'packages/*'", "catalog:", "  xstate: ^5.0.0", "catalogs:", "  default:", "    @xstate/react: ^5.0.0", "overrides:", "  foo:", "    xstate: ^5.0.0", ""].join("\n") },
				{ rel: "packages/ui/pnpm-workspace.yaml", text: "catalog:\n  xstate: ^5.0.0\n" },
				// Non-4-space indents (3-space deps, tab-indented catalogs) still flag.
				{ rel: "pnpm-workspace.yaml", text: "catalogs:\n  default:\n   xstate: ^5.0.0\n" },
				{ rel: "pnpm-workspace.yaml", text: "catalogs:\n\tdefault:\n\t\t@xstate/react: ^5.0.0\n" },
			]),
		).toEqual([
			"pnpm-workspace.yaml -> catalog.xstate",
			"pnpm-workspace.yaml -> catalogs.@xstate/react",
			"pnpm-workspace.yaml -> catalogs.xstate",
			"pnpm-workspace.yaml -> overrides.xstate",
		]);
	});

	test("R4 planted: shadowed require is not CommonJS; require aliases, createRequire, and never-reassigned let specifiers are caught", () => {
		const src = ts.createSourceFile(
			"planted-require.ts",
			[
				'function shadowedParam(require: (s: string) => string) { return require("xstate"); }',
				'function shadowedLocal() { const require = (s: string) => s; return require("xstate"); }',
				'function shadowedFn() { function require() { return "x"; } return require("xstate"); }',
				'const r = require; const viaAlias = () => r("xstate");',
				'const cr = createRequire(import.meta.url); const viaFactory = () => cr("xstate");',
				'const viaDirect = () => createRequire(import.meta.url)("xstate");',
				'import { createRequire as cr2 } from "node:module";',
				'const viaImported = () => cr2(import.meta.url)("xstate");',
				'let aliasLet = require; const viaLetAlias = () => aliasLet("xstate");',
				'let reassignedAlias = require; reassignedAlias = (s: string) => s; const viaReassigned = () => reassignedAlias("xstate");',
				'let dynSpec = "xstate"; const viaLetSpec = () => import(dynSpec);',
				'let dynReassigned = "typescript"; dynReassigned = "xstate"; const viaReassignedSpec = () => import(dynReassigned);',
				"",
			].join("\n"),
			ts.ScriptTarget.Latest,
			true,
		);
		expect(allSpecifiers(src)).toEqual(["node:module", "xstate", "xstate", "xstate", "xstate", "xstate", "xstate"]);
	});

	test("R4 planted: encoded and node_modules-relative specifiers match, local relative shims do not", () => {
		for (const spec of ["xstate%2freact", "@xstate%2freact", "xstate%252freact", "@xstate%252freact", "node_modules%5cxstate", "./node_modules/xstate", "node_modules/xstate", "../node_modules/@xstate/react", "..\\node_modules\\xstate", "xstate?query"]) {
			expect(isXStateSpecifier(spec)).toBe(true);
		}
		for (const spec of ["./xstate", "./shim", "xstateish", "@xstate", "typescript"]) {
			expect(isXStateSpecifier(spec)).toBe(false);
		}
		expect(xstateImportViolations([{ rel: "packages/ui/src/x.js", specs: ["./node_modules/xstate"] }, { rel: "packages/cli/src/x.ts", specs: ["./node_modules/xstate"] }])).toEqual([
			"packages/cli/src/x.ts -> ./node_modules/xstate",
		]);
	});

	test("R4 planted: enumeration covers every JS/TS extension at the root and in new top-level packages", () => {
		for (const path of ["a.ts", "a.tsx", "a.mts", "a.cts", "a.js", "a.jsx", "a.mjs", "a.cjs", "deep/b.js"]) expect(isR4SourcePath(path)).toBe(true);
		for (const path of ["a.d.ts", "deep/b.d.ts"]) expect(isR4SourcePath(path)).toBe(true);
		for (const path of ["a.json", "a.md", "a.yaml"]) expect(isR4SourcePath(path)).toBe(false);
		expect(
			xstateImportViolations([
				{ rel: "new-top-level/src/x.js", specs: ["xstate"] },
				{ rel: "root-file.mjs", specs: ["@xstate/react"] },
				{ rel: "packages/ui/src/x.tsx", specs: ["xstate"] },
			]),
		).toEqual(["new-top-level/src/x.js -> xstate", "root-file.mjs -> @xstate/react"]);
	});
});
