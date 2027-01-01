/**
 * The ledger's SQL text rules: the append-only statement guard with the structure
 * scanner it reads through, and string-literal quoting.
 */
import { GreptimeError } from "./greptime-errors.ts";

/** A statement the ledger client refuses to send. See `assertAppendOnly`. */
export class AppendOnlyViolation extends GreptimeError {}

/**
 * The statement's SQL structure under one reading of `\` inside a string literal (`backslashEscapes`): comments removed, and every
 * string literal and quoted identifier blanked to an empty placeholder of its own kind.
 *
 * `assertAppendOnly` has to reason about SQL structure, and an event summary is
 * arbitrary agent text: it may well contain a `;`, a `--` or an apostrophe. One
 * left-to-right pass decides what every character is, so a `'` inside a line
 * comment or a block comment never opens a literal, and a `"` or backtick
 * identifier that holds a `'` or `;` is never mistaken for a literal. Blanking
 * them first means the guard can neither be fooled by that text nor trip over
 * it and drop a legitimate event.
 */
function sqlStructure(statement: string, backslashEscapes: boolean): string {
	let out = "";
	let i = 0;
	while (i < statement.length) {
		const ch = statement[i];
		if (ch === "-" && statement[i + 1] === "-") {
			const newline = statement.indexOf("\n", i);
			i = newline === -1 ? statement.length : newline;
			out += " ";
		} else if (ch === "/" && statement[i + 1] === "*") {
			const close = statement.indexOf("*/", i + 2);
			i = close === -1 ? statement.length : close + 2;
			out += " ";
		} else if (ch === "'") {
			i = skipQuoted(statement, i, "'", backslashEscapes);
			out += "''";
		} else if (ch === '"' || ch === "`") {
			i = skipQuoted(statement, i, ch, false);
			out += ch + ch;
		} else {
			out += ch;
			i++;
		}
	}
	return out;
}

/**
 * The index just past the quote that closes the one at `start`. A doubled quote
 * is an escaped quote and does not close; a string literal also honours `\`
 * escapes, as the ledger's dialect does, while an identifier does not.
 */
function skipQuoted(statement: string, start: number, quote: string, backslashEscapes: boolean): number {
	let i = start + 1;
	while (i < statement.length) {
		const ch = statement[i];
		if (backslashEscapes && ch === "\\") {
			i += 2;
		} else if (ch === quote) {
			if (statement[i + 1] !== quote) return i + 1;
			i += 2;
		} else {
			i++;
		}
	}
	return statement.length;
}

/**
 * The only verbs this client will send.
 *
 * Deny-by-default rather than a list of dangerous words: the point is that no
 * future code path — nor any SQL that reaches here from a tool argument — can
 * rewrite or remove a row that is already in the ledger. `create` is needed by
 * `migrate`, and is safe because every DDL here is `IF NOT EXISTS`.
 */
const APPEND_ONLY_VERBS = new Set(["select", "insert", "create", "show", "describe", "explain", "with"]);

/** Reject anything that could mutate the ledger, or smuggle a second statement past the verb check. */
export function assertAppendOnly(statement: string): void {
	// Whether `\` escapes inside a literal depends on the server's dialect, which is not known here. The two readings disagree on a
	// backslash before a quote: `'a\'; DELETE …` is one literal under escapes, and a closed literal then a `;` without. Each reading
	// must pass, so the guard is not fooled by the one it did not check.
	for (const backslashEscapes of [true, false]) {
		const structure = sqlStructure(statement, backslashEscapes).trim();
		// Greptime's HTTP API accepts `;`-separated batches, so a single trailing
		// semicolon is all that may follow the one statement we are sending.
		if (structure.replace(/;\s*$/, "").includes(";")) {
			throw new AppendOnlyViolation("refusing a batched statement: the ledger takes one statement per call");
		}
		const verb = structure.match(/^[a-zA-Z]+/)?.[0].toLowerCase() ?? "";
		if (!APPEND_ONLY_VERBS.has(verb)) {
			throw new AppendOnlyViolation(`refusing ${verb || "an empty statement"}: the event ledger is append-only`);
		}
	}
}

/**
 * SQL string literal. Greptime's HTTP API takes no bind parameters, so quoting
 * is ours to get right.
 *
 * `backslashEscapes` says whether the server reads `\` inside a literal as an
 * escape character; `GreptimeClient.probeDialect` asks it rather than guessing.
 * The default is the safe one: doubling a backslash against a server that does
 * not escape stores a wrong value, while failing to double it against one that
 * does leaves a way out of the literal.
 */
export function quote(value: string | number | null, backslashEscapes = true): string {
	if (value === null) return "NULL";
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
	const escaped = backslashEscapes ? value.replace(/\\/g, "\\\\") : value;
	return `'${escaped.replace(/'/g, "''")}'`;
}
