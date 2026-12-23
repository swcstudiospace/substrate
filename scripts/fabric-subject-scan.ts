/**
 * The reader behind the fabric subject lint gate (v1.19 phase 129, XFD-04).
 *
 * `scanSubjectLiterals` returns every string or template literal in a TypeScript source text that begins with `fabric.`,
 * so `packages/mcp-server/src/fabric/subjects.test.ts` can demand that each one resolves to the registry
 * (`literalAllowed`). It tokenizes with the TypeScript scanner, the way `code-ratchet.ts` reads code, so comments, regular
 * expression literals and template text can never be mistaken for strings or for each other.
 *
 * What is reported:
 * - a string or no-substitution template literal that begins with `fabric.`, whole;
 * - a template literal that begins with `fabric.` and has a placeholder, up to the first `${` (so
 *   `fabric.ledger.event.${kind}` reports the family `fabric.ledger.event.`);
 * - the bare prefix `fabric.` only when it is completed dynamically: a template placeholder or a following `+`. A plain
 *   `"fabric."` is a prefix guard (a `startsWith` check or a prefix constant), not a subject, and is skipped.
 *
 * Side-effect-free.
 */
import * as ts from "typescript";

const PREFIX = "fabric.";

export interface SubjectLiteral {
	literal: string;
	line: number;
}

/** Tokens after which a `/` starts a regular expression rather than a division. */
function regexMayFollow(previous: ts.SyntaxKind | null): boolean {
	if (previous === null) return true;
	switch (previous) {
		case ts.SyntaxKind.Identifier:
		case ts.SyntaxKind.NumericLiteral:
		case ts.SyntaxKind.BigIntLiteral:
		case ts.SyntaxKind.StringLiteral:
		case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
		case ts.SyntaxKind.TemplateTail:
		case ts.SyntaxKind.RegularExpressionLiteral:
		case ts.SyntaxKind.CloseParenToken:
		case ts.SyntaxKind.CloseBracketToken:
		case ts.SyntaxKind.CloseBraceToken:
		case ts.SyntaxKind.ThisKeyword:
		case ts.SyntaxKind.SuperKeyword:
		case ts.SyntaxKind.TrueKeyword:
		case ts.SyntaxKind.FalseKeyword:
		case ts.SyntaxKind.NullKeyword:
		case ts.SyntaxKind.PlusPlusToken:
		case ts.SyntaxKind.MinusMinusToken:
			return false;
		default:
			return true;
	}
}

export function scanSubjectLiterals(text: string): SubjectLiteral[] {
	const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, text);
	const found: SubjectLiteral[] = [];
	const lineStarts: number[] = [0];
	for (let i = 0; i < text.length; i++) if (text[i] === "\n") lineStarts.push(i + 1);
	const lineOf = (pos: number): number => {
		let lo = 0;
		let hi = lineStarts.length - 1;
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if ((lineStarts[mid] as number) <= pos) lo = mid;
			else hi = mid - 1;
		}
		return lo + 1;
	};
	/** Brace depth at each open template placeholder, so the matching `}` is rescanned as template continuation. */
	const templateDepths: number[] = [];
	/** Head text of each open template, parallel to `templateDepths`: a prefix-var placeholder only completes a subject when the head is empty or itself starts with the prefix. */
	const templateHeads: string[] = [];
	let depth = 0;
	let previous: ts.SyntaxKind | null = null;
	/** A bare `"fabric."` string waiting to see whether a `+` follows it. */
	let pendingBare: number | null = null;
	/** Identifiers assigned the bare prefix (`const P = "fabric."`): a later `P + x` completes it dynamically just as `"fabric." + x` does, and must be flagged too. */
	const prefixVars = new Set<string>();
	let assignTarget: string | null = null;
	let awaitingPrefixValue = false;
	let pendingPrefixVar: number | null = null;

	for (let kind = scanner.scan(); kind !== ts.SyntaxKind.EndOfFileToken; kind = scanner.scan()) {
		if (kind === ts.SyntaxKind.SlashToken || kind === ts.SyntaxKind.SlashEqualsToken) {
			if (regexMayFollow(previous)) kind = scanner.reScanSlashToken();
		}
		if (kind === ts.SyntaxKind.CloseBraceToken && templateDepths.length > 0 && templateDepths[templateDepths.length - 1] === depth) {
			kind = scanner.reScanTemplateToken(false);
			if (kind === ts.SyntaxKind.TemplateTail) templateDepths.pop();
		} else if (kind === ts.SyntaxKind.OpenBraceToken) {
			depth += 1;
		} else if (kind === ts.SyntaxKind.CloseBraceToken) {
			depth -= 1;
		}

		if (pendingBare !== null) {
			if (kind === ts.SyntaxKind.PlusToken) found.push({ literal: PREFIX, line: lineOf(pendingBare) });
			pendingBare = null;
		}
		if (pendingPrefixVar !== null) {
			// `P + suffix`, `P += suffix`, and a subject-building placeholder `${P}...` (closed by TemplateTail/TemplateMiddle)
			// all complete the prefix dynamically; the template head/tail text does not contain P. The one exception
			// is `${P}>`: completed only by `>` it is the exempt stream wildcard `fabric.>`, not a bare-prefix subject.
			// A placeholder in prose (head neither empty nor starting with the prefix, e.g. an error message naming
			// the prefix) builds no subject and is not flagged.
			const head = templateHeads[templateHeads.length - 1];
			const subjectTemplate = head === undefined || head === "" || head.startsWith(PREFIX);
			const streamWildcardTail = kind === ts.SyntaxKind.TemplateTail && scanner.getTokenValue() === ">";
			const completes = kind === ts.SyntaxKind.PlusToken || kind === ts.SyntaxKind.PlusEqualsToken || ((kind === ts.SyntaxKind.TemplateTail || kind === ts.SyntaxKind.TemplateMiddle) && subjectTemplate);
			if (!streamWildcardTail && completes) found.push({ literal: PREFIX, line: lineOf(pendingPrefixVar) });
			pendingPrefixVar = null;
		}
		if (kind === ts.SyntaxKind.Identifier && previous === ts.SyntaxKind.ColonToken) {
			// A type name after `:` (`const P: Foo = "fabric."`): not the assignment target, keep the declared name.
			awaitingPrefixValue = false;
		} else if (kind === ts.SyntaxKind.Identifier) {
			const name = scanner.getTokenValue();
			assignTarget = name;
			awaitingPrefixValue = false;
			if (prefixVars.has(name)) pendingPrefixVar = scanner.getTokenStart();
		} else if (kind === ts.SyntaxKind.EqualsToken && assignTarget !== null) {
			awaitingPrefixValue = true;
		} else {
			if (awaitingPrefixValue && (kind === ts.SyntaxKind.StringLiteral || kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) && scanner.getTokenValue() === PREFIX && assignTarget !== null) prefixVars.add(assignTarget);
			awaitingPrefixValue = false;
			// Keep the target across a `: string` (or other keyword type) annotation so a typed prefix
			// constant (`const P: string = "fabric."; P + suffix`) is tracked like the untyped case.
			if (kind !== ts.SyntaxKind.EqualsToken && kind !== ts.SyntaxKind.ColonToken && !(kind === ts.SyntaxKind.StringKeyword && previous === ts.SyntaxKind.ColonToken)) assignTarget = null;
		}

		const start = scanner.getTokenStart();
		if (kind === ts.SyntaxKind.StringLiteral || kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral) {
			const value = scanner.getTokenValue();
			if (value === PREFIX) pendingBare = start;
			else if (value.startsWith(PREFIX)) found.push({ literal: value, line: lineOf(start) });
		} else if (kind === ts.SyntaxKind.TemplateHead) {
			templateDepths.push(depth);
			const value = scanner.getTokenValue();
			templateHeads.push(value);
			if (value.startsWith(PREFIX)) found.push({ literal: value, line: lineOf(start) });
		}
		if (kind === ts.SyntaxKind.TemplateTail) templateHeads.pop();
		previous = kind;
	}
	return found;
}
