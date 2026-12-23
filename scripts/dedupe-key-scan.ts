#!/usr/bin/env bun
/**
 * The dedupe-key completeness scan (v1.19 phase 132, XFD-33).
 *
 *   bun scripts/dedupe-key-scan.ts
 *
 * Every message on NATS, on Redpanda or in the outbox needs a dedupe key: delivery is at least once, and the key is what makes
 * a second delivery harmless. The types ask for one, but `as never`, an `any` value, a `?? ""` or an untyped client get past the
 * compiler. This scan resolves every call in the tree with the type checker and names each call site that reaches a transport
 * without a key it can see. `dedupe-key-scan.test.ts` runs it over the real tree in CI and over planted violations.
 *
 * What is a publish: a call whose resolved declaration is one of {@link SINKS}, whatever the receiver is called and through
 * whatever `Pick<>` or alias it is reached. A new transport adds its row there. A `.publish`, `.enqueue` or `.produce` call the
 * checker cannot resolve at all (an `any` receiver) is reported too: it could be anything.
 *
 * Exit codes: 0 every call site carries a key, 1 at least one does not (named on stdout as `file:line`).
 */
import { join, relative, resolve } from "node:path";
import ts from "typescript";

const ROOT = resolve(import.meta.dir, "..");
const MCP = "packages/mcp-server/src/";

/** The property names a key travels under: ours, and the NATS client's own. */
const KEY_NAMES: readonly string[] = ["dedupeKey", "msgId", "msgID"];

/** `file#member` of each declaration that puts a message on a transport. The NATS client's own `publish` is matched by package. */
export const SINKS: readonly string[] = [
	`${MCP}planes/nats.ts#publish`,
	`${MCP}planes/redpanda.ts#publish`,
	`${MCP}planes/redpanda.ts#produce`,
	`${MCP}fabric-outbox.ts#enqueue`,
	`${MCP}fabric-outbox.ts#Publish`,
	`${MCP}recall-prefetch.ts#PrefetchPublish`,
];
const TRANSPORT_PACKAGE = /\/node_modules\/(?:@nats-io\/|nats\/)/;
const PUBLISHERS: ReadonlySet<string> = new Set(["publish", "enqueue", "produce"]);

export interface DedupeViolation {
	file: string;
	line: number;
	reason: "no dedupe key" | "a key that can be empty" | "an unresolved publisher";
}

export interface DedupeScan {
	/** Call sites that reach a sink. Zero means the scan is blind, not that the tree is clean. */
	sites: number;
	violations: DedupeViolation[];
}

/** The name a resolved declaration goes by: a method's own, or the alias a function type was declared under. */
function declaredName(declaration: ts.SignatureDeclaration | ts.JSDocSignature): string {
	if (ts.isJSDocSignature(declaration)) return "";
	if (declaration.name !== undefined) return declaration.name.getText();
	return ts.isTypeAliasDeclaration(declaration.parent) ? declaration.parent.name.text : "";
}

/** Casts, parentheses and non-null marks hide what is really passed. */
function bare(node: ts.Expression): ts.Expression {
	let current = node;
	while (ts.isAsExpression(current) || ts.isParenthesizedExpression(current) || ts.isNonNullExpression(current) || ts.isSatisfiesExpression(current) || ts.isTypeAssertionExpression(current)) current = current.expression;
	return current;
}

/** Scans every non-test file of `packages/<name>/src` and `scripts` under `root`. `extra` adds in-memory files: the planted fixtures of the test. */
export function scanDedupeKeys(root: string = ROOT, extra: Readonly<Record<string, string>> = {}): DedupeScan {
	const config = ts.readConfigFile(join(root, "tsconfig.json"), ts.sys.readFile);
	const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
	const planted = new Map(Object.entries(extra).map(([file, text]) => [join(root, file), text]));
	const files = parsed.fileNames.filter((file) => /\/(?:packages\/[^/]+\/src|scripts)\//.test(file) && !/\.(?:test|testkit|d)\.ts$/.test(file));
	const host = ts.createCompilerHost(parsed.options, true);
	const { readFile, fileExists } = host;
	host.readFile = (file) => planted.get(file) ?? readFile(file);
	host.fileExists = (file) => planted.has(file) || fileExists(file);
	const program = ts.createProgram([...files, ...planted.keys()], parsed.options, host);
	const checker = program.getTypeChecker();
	const scan: DedupeScan = { sites: 0, violations: [] };

	const isAny = (type: ts.Type): boolean => (type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Never | ts.TypeFlags.Unknown)) !== 0;
	/** A sound string type: every constituent (union parts included) is a non-empty string — `string|undefined`/`string|null` are not. */
	const isSoundString = (type: ts.Type): boolean => {
		if (isAny(type)) return false;
		const union = type as { isUnion?: () => boolean; types?: readonly ts.Type[] };
		const parts = union.isUnion?.() === true && union.types !== undefined ? union.types : [type];
		return parts.length > 0 && parts.every((part) => {
			const flags = part.flags;
			if ((flags & ts.TypeFlags.StringLike) === 0 || (flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) !== 0) return false;
			return (part as { value?: unknown }).value !== "";
		});
	};
	/** Whether a key's own expression always holds one: a string by type, and no literal or fallback that is empty. */
	/** A string-like type with no empty literal and no `any`; nullish parts allowed only when `allowNullish`. Plain `string` passes: the type system cannot exclude a runtime "", a documented residual the fallback cases below narrow by operator. */
	const stringLikeNoEmpty = (type: ts.Type, allowNullish: boolean): boolean => {
		if (isAny(type)) return false;
		const union = type as { isUnion?: () => boolean; types?: readonly ts.Type[] };
		const parts = union.isUnion?.() === true && union.types !== undefined ? union.types : [type];
		return parts.length > 0 && parts.every((part) => {
			if ((part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void)) !== 0) return allowNullish;
			return (part.flags & ts.TypeFlags.StringLike) !== 0 && (part as { value?: unknown }).value !== "";
		});
	};
	const keyProblem = (node: ts.Expression): DedupeViolation["reason"] | null => {
		const value = bare(node);
		if (ts.isBinaryExpression(value) && (value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken || value.operatorToken.kind === ts.SyntaxKind.BarBarToken)) {
			if (keyProblem(value.right) !== null) return "a key that can be empty";
			// `||` falls through on "" too, so a sound right operand alone suffices. `??` falls through only on
			// null/undefined: a sound right plus a string-like (possibly nullish, never empty-literal) left is the
			// legitimate fallback shape (`key ?? "a:2"`); a plain-string left may still be "" at runtime, which no type can exclude.
			if (value.operatorToken.kind === ts.SyntaxKind.BarBarToken) return null;
			const left = bare(value.left);
			if (ts.isStringLiteralLike(left)) return left.text === "" ? "a key that can be empty" : null;
			return stringLikeNoEmpty(checker.getTypeAtLocation(left), true) ? null : "a key that can be empty";
		}
		if (ts.isConditionalExpression(value)) {
			const whenTrue = keyProblem(value.whenTrue);
			const whenFalse = keyProblem(value.whenFalse);
			// Both branches must be sound: a sound true branch does not rescue an empty false branch, nor the reverse.
			return whenTrue !== null ? whenTrue : whenFalse;
		}
		if (ts.isStringLiteralLike(value)) return value.text === "" ? "a key that can be empty" : null;
		const type = checker.getTypeAtLocation(value);
		return isSoundString(type) ? null : "no dedupe key";
	};
	/** An object that carries a key. A literal is judged by the value it gives the key, any other expression by its type. */
	const carrierProblem = (node: ts.Expression): DedupeViolation["reason"] | null => {
		const value = bare(node);
		if (ts.isArrayLiteralExpression(value)) {
			const items = value.elements.map((item) => carrierProblem(item));
			return items.length === 0 ? "no dedupe key" : (items.find((problem) => problem !== null) ?? null);
		}
		if (ts.isObjectLiteralExpression(value)) {
			for (const property of value.properties) {
				if (property.name === undefined || !KEY_NAMES.includes(property.name.getText())) continue;
				if (ts.isShorthandPropertyAssignment(property)) return keyProblem(property.name);
				if (ts.isPropertyAssignment(property)) return keyProblem(property.initializer);
			}
		}
		const type = checker.getTypeAtLocation(value);
		if (isAny(type)) return "no dedupe key";
		const element = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
		const key = KEY_NAMES.map((name) => checker.getPropertyOfType(element ?? type, name)).find((symbol) => symbol !== undefined);
		if (key === undefined || (key.flags & ts.SymbolFlags.Optional) !== 0) return "no dedupe key";
		return isSoundString(checker.getTypeOfSymbolAtLocation(key, value)) ? null : "no dedupe key";
	};

	for (const file of [...files, ...planted.keys()]) {
		const source = program.getSourceFile(file);
		// Checking every call of every file costs three times as long. A file that never names a publisher holds no call to one.
		if (source === undefined || !/publish|enqueue|produce/i.test(source.text)) continue;
		const report = (node: ts.Node, reason: DedupeViolation["reason"]): void => {
			scan.violations.push({ file: relative(root, file), line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, reason });
		};
		const visit = (node: ts.Node): void => {
			ts.forEachChild(node, visit);
			if (!ts.isCallExpression(node)) return;
			const declaration = checker.getResolvedSignature(node)?.declaration;
			if (declaration === undefined) {
				const { expression } = node;
				if (ts.isPropertyAccessExpression(expression) && PUBLISHERS.has(expression.name.text) && isAny(checker.getTypeAtLocation(expression))) report(node, "an unresolved publisher");
				return;
			}
			const from = declaration.getSourceFile().fileName;
			const name = declaredName(declaration);
			if (!SINKS.includes(`${relative(root, from)}#${name}`) && !(TRANSPORT_PACKAGE.test(from) && name === "publish")) return;
			scan.sites += 1;
			// The key is a parameter of its own, or a property of one of the arguments.
			const named = declaration.parameters.findIndex((parameter) => KEY_NAMES.includes(parameter.name.getText()));
			const problems = named >= 0 ? [node.arguments[named]].map((argument) => (argument === undefined ? ("no dedupe key" as const) : keyProblem(argument))) : node.arguments.map((argument) => carrierProblem(argument));
			if (problems.includes(null)) return;
			report(node, problems.includes("a key that can be empty") ? "a key that can be empty" : "no dedupe key");
		};
		visit(source);
	}
	return scan;
}

if (import.meta.main) {
	const { sites, violations } = scanDedupeKeys();
	for (const { file, line, reason } of violations) process.stdout.write(`${file}:${line}: ${reason}\n`);
	process.stdout.write(`dedupe-key scan: ${sites} publish call sites, ${violations.length} without a key\n`);
	process.exit(violations.length === 0 && sites > 0 ? 0 : 1);
}
