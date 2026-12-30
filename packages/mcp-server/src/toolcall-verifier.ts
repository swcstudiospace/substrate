/**
 * SI Redeploy W6 (SUBSTRATE-403/404/405): the tool-call / skill-call verifier core.
 *
 * One verifier for the one pipe every call flows through. It canonicalises a
 * call's JSON envelope, checks the call against its descriptor (the caller's
 * authority surface: class + decision + required/typed arguments), hashes the
 * canonical call into a hash chain, records the response exactly as returned,
 * and issues a proof-carrying receipt — the chain entry itself, whose hash
 * links it to every entry before it. The reader (`verifyVerifierChain`)
 * re-derives the whole chain and names the first gap, edit or reorder; handed
 * an expected head (the anchoring leg's view), it also names a truncation.
 *
 * The descriptor and skill checks are a conformance TWIN of the Rattle
 * programmes in the Cosmo kernel (`core/tool_call`, `core/skill_call` —
 * untracked work-in-progress in that tree at build time, proof check re-run
 * 2026-12-29, see the W6 build record). They are named a twin wherever they
 * appear: the proofs cover the Rattle code, not this module. This module's
 * verdicts are pinned to the kernel modules' rules and test vectors so a
 * later swap to the programme itself serving does not change verdicts.
 *
 * Canonicalisation here is this module's own deterministic form, pinned by
 * its tests. No canonicalisation original exists in the kernel tree (the
 * Elixir `canonical.ex` cites one that is absent from the checkout), so no
 * byte-identity with a Rattle canonical form is claimed.
 *
 * What a receipt proves — and what it does not. It proves provenance and
 * integrity: this exact call, with these exact arguments, by this principal,
 * in this order, with no gaps and no after-the-fact edits; the recorded
 * response is the response that returned; a skill artefact is bit-for-bit
 * the registered SKILL.json. It does NOT prove the tool did its work rightly
 * behind the envelope. The chain is unsigned until the anchoring leg
 * (SUBSTRATE-406, gated) covers it: on its own it proves internal
 * consistency, and a truncation is detectable only against an expected head
 * held elsewhere — which is what anchoring provides. This is hash-chain
 * verification; it is not zero-knowledge proofing, and nothing here may be
 * described as that.
 *
 * Pure but for the injected chain store; no environment, no clock — the
 * caller hands `recorded_at` in. Wiring follows the memory-receipts pattern
 * (`memory-receipts.ts`): absent or disabled wiring makes no store call.
 */
import { createHash } from "node:crypto";
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, writeSync } from "node:fs";

/** The most bytes of a tool's name (kernel `MAX_NAME`). */
export const MAX_TOOL_NAME = 128;
/** The most bytes of a skill's id (kernel `MAX_ID`). */
export const MAX_SKILL_ID = 256;
/** The most required names, and the most typed members, of a descriptor (kernel `MAX_ARGUMENTS`). */
export const MAX_ARGUMENTS = 256;
/** The most bytes of an envelope text — the kernel port frame bound (1 MiB). */
export const MAX_ENVELOPE_BYTES = 1_048_576;
/** The deepest nesting an envelope or a canonicalised value may have. */
export const MAX_DEPTH = 128;
/** The chain's genesis link: the `prev_hash` of entry 0. */
export const GENESIS_HASH = "0".repeat(64);

const SHA256_HEX = /^[0-9a-f]{64}$/;

export function sha256Hex(data: string | Uint8Array): string {
	return createHash("sha256").update(data).digest("hex");
}

/** A kernel label: non-empty, at most `max` UTF-8 bytes, no control characters. */
export function isLabel(value: unknown, max: number): value is string {
	if (typeof value !== "string" || value.length === 0) return false;
	if (Buffer.byteLength(value, "utf8") > max) return false;
	for (const ch of value) {
		const code = ch.codePointAt(0) as number;
		if (code <= 0x1f || code === 0x7f) return false;
	}
	return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const proto: unknown = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

/** Set a member without ever touching a prototype: `__proto__` becomes an own data property. */
function setMember(obj: Record<string, unknown>, key: string, value: unknown): void {
	if (key === "__proto__") {
		Object.defineProperty(obj, key, { value, enumerable: true, writable: true, configurable: true });
	} else {
		obj[key] = value;
	}
}

/* ------------------------------------------------------------------ */
/* Strict JSON envelope parsing (repeated keys refused, as the kernel  */
/* evidence module refuses them) + canonicalisation.                   */
/* ------------------------------------------------------------------ */

export class EnvelopeParseError extends Error {
	readonly position: number;
	constructor(message: string, position: number) {
		super(`${message} at ${position}`);
		this.position = position;
	}
}

/**
 * Parse JSON text strictly: a repeated object key is an error (the kernel's
 * evidence module answers a repeated key `Bad` after unescaping), trailing
 * data is an error, an unpaired surrogate escape is an error, and the
 * grammar is JSON's own — nothing wider. Bounded: at most
 * `MAX_ENVELOPE_BYTES` of text and `MAX_DEPTH` of nesting, so a crafted
 * envelope cannot exhaust the stack of whatever path runs the verifier.
 */
export function parseEnvelope(text: string): unknown {
	if (Buffer.byteLength(text, "utf8") > MAX_ENVELOPE_BYTES) {
		throw new EnvelopeParseError(`envelope over ${MAX_ENVELOPE_BYTES} bytes`, 0);
	}
	let at = 0;
	const fail = (message: string): never => {
		throw new EnvelopeParseError(message, at);
	};
	const skipWs = (): void => {
		while (at < text.length && (text[at] === " " || text[at] === "\t" || text[at] === "\n" || text[at] === "\r")) at++;
	};
	function parseString(): string {
		// text[at] === '"'
		at++;
		let out = "";
		for (;;) {
			if (at >= text.length) fail("unterminated string");
			const ch = text[at] as string;
			if (ch === '"') {
				at++;
				return out;
			}
			if (ch === "\\") {
				at++;
				const esc = text[at];
				if (esc === '"' || esc === "\\" || esc === "/") {
					out += esc;
					at++;
				} else if (esc === "b") {
					out += "\b";
					at++;
				} else if (esc === "f") {
					out += "\f";
					at++;
				} else if (esc === "n") {
					out += "\n";
					at++;
				} else if (esc === "r") {
					out += "\r";
					at++;
				} else if (esc === "t") {
					out += "\t";
					at++;
				} else if (esc === "u") {
					const hex = text.slice(at + 1, at + 5);
					if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("bad unicode escape");
					const unit = parseInt(hex, 16);
					at += 5;
					if (unit >= 0xd800 && unit <= 0xdbff) {
						// A high surrogate must be followed by its low half; the pair unescapes together.
						if (text[at] !== "\\" || text[at + 1] !== "u") fail("unpaired surrogate escape");
						const lowHex = text.slice(at + 2, at + 6);
						if (!/^[0-9a-fA-F]{4}$/.test(lowHex)) fail("bad unicode escape");
						const low = parseInt(lowHex, 16);
						if (low < 0xdc00 || low > 0xdfff) fail("unpaired surrogate escape");
						out += String.fromCharCode(unit, low);
						at += 6;
					} else if (unit >= 0xdc00 && unit <= 0xdfff) {
						fail("unpaired surrogate escape");
					} else {
						out += String.fromCharCode(unit);
					}
				} else {
					fail("bad escape");
				}
				continue;
			}
			if ((ch.codePointAt(0) as number) < 0x20) fail("control character in string");
			out += ch;
			at++;
		}
	}
	const numberRe = /-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/y;
	function parseNumber(): number {
		numberRe.lastIndex = at;
		const match = numberRe.exec(text);
		if (match === null) throw new EnvelopeParseError("bad number", at);
		at += match[0].length;
		const value = Number(match[0]);
		if (!Number.isFinite(value)) fail("number out of range");
		// A non-zero token that underflows to 0 would canonicalise as 0, colliding with a true 0: refuse it.
		if (value === 0 && /[1-9]/.test(match[0])) fail("number underflows to 0");
		return value;
	}
	function parseValue(depth: number): unknown {
		if (depth > MAX_DEPTH) fail(`nesting over ${MAX_DEPTH}`);
		skipWs();
		const ch = text[at];
		if (ch === "{") {
			at++;
			const obj: Record<string, unknown> = {};
			skipWs();
			if (text[at] === "}") {
				at++;
				return obj;
			}
			for (;;) {
				skipWs();
				if (text[at] !== '"') fail("object key must be a string");
				const key = parseString();
				if (Object.hasOwn(obj, key)) fail(`repeated key ${JSON.stringify(key)}`);
				skipWs();
				if (text[at] !== ":") fail("expected ':'");
				at++;
				setMember(obj, key, parseValue(depth + 1));
				skipWs();
				if (text[at] === ",") {
					at++;
					continue;
				}
				if (text[at] === "}") {
					at++;
					return obj;
				}
				fail("expected ',' or '}'");
			}
		}
		if (ch === "[") {
			at++;
			const arr: unknown[] = [];
			skipWs();
			if (text[at] === "]") {
				at++;
				return arr;
			}
			for (;;) {
				arr.push(parseValue(depth + 1));
				skipWs();
				if (text[at] === ",") {
					at++;
					continue;
				}
				if (text[at] === "]") {
					at++;
					return arr;
				}
				fail("expected ',' or ']'");
			}
		}
		if (ch === '"') return parseString();
		if (text.startsWith("true", at)) {
			at += 4;
			return true;
		}
		if (text.startsWith("false", at)) {
			at += 5;
			return false;
		}
		if (text.startsWith("null", at)) {
			at += 4;
			return null;
		}
		return parseNumber();
	}
	const value = parseValue(0);
	skipWs();
	if (at !== text.length) fail("trailing data");
	return value;
}

/**
 * The canonical form a call is hashed under: object keys sorted (UTF-16
 * code-unit order), arrays in order, no whitespace, strings JSON-escaped,
 * integers plain, other finite numbers in shortest round-trip form, -0 as 0.
 * The same value always canonicalises to the same bytes, whoever built it.
 * Nesting beyond `MAX_DEPTH` is refused — which also refuses a cyclic
 * value, whose nesting never ends.
 */
export function canonicaliseJson(value: unknown): string {
	return canonicaliseAt(value, 0);
}

function canonicaliseAt(value: unknown, depth: number): string {
	if (depth > MAX_DEPTH) throw new Error(`canonicaliseJson: nesting over ${MAX_DEPTH}`);
	if (value === null) return "null";
	if (value === true) return "true";
	if (value === false) return "false";
	if (typeof value === "number") {
		if (!Number.isFinite(value)) throw new Error("canonicaliseJson: non-finite number");
		if (Object.is(value, -0)) return "0";
		return JSON.stringify(value);
	}
	if (typeof value === "string") return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map((item) => canonicaliseAt(item, depth + 1)).join(",")}]`;
	if (isPlainObject(value)) {
		const keys = Object.keys(value).sort();
		return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicaliseAt(value[key], depth + 1)}`).join(",")}}`;
	}
	throw new Error(`canonicaliseJson: unsupported type ${typeof value}`);
}

/** The hash a call or response is chained under: sha256 of its canonical form. */
export function hashOfValue(value: unknown): string {
	return sha256Hex(canonicaliseJson(value));
}

/* ------------------------------------------------------------------ */
/* Tool descriptor + call check (twin of kernel core/tool_call).       */
/* ------------------------------------------------------------------ */

export type ToolClass = "read" | "write" | "execute" | "external";
export type ToolDecision = "allow" | "ask" | "deny";
export type ExpectedKind = "string" | "integer" | "number" | "boolean" | "object" | "array" | "null" | "any";

/** A valid tool descriptor, as the kernel's `Tool`. */
export interface ToolDescriptor {
	name: string;
	class: ToolClass;
	decision: ToolDecision;
	required: string[];
	types: Record<string, ExpectedKind>;
}

const TOOL_CLASSES: readonly string[] = ["read", "write", "execute", "external"];
const TOOL_DECISIONS: readonly string[] = ["allow", "ask", "deny"];
const EXPECTED_KINDS: readonly string[] = ["string", "integer", "number", "boolean", "object", "array", "null", "any"];

function kindMatches(kind: ExpectedKind, value: unknown): boolean {
	switch (kind) {
		case "any":
			return true;
		case "string":
			return typeof value === "string";
		case "integer":
			return typeof value === "number" && Number.isInteger(value);
		case "number":
			return typeof value === "number" && Number.isFinite(value);
		case "boolean":
			return typeof value === "boolean";
		case "object":
			return isPlainObject(value);
		case "array":
			return Array.isArray(value);
		case "null":
			return value === null;
	}
}

/**
 * The descriptor made of these values, if it is valid — else null (the
 * kernel answers an invalid descriptor `Ok(None)`; the twin returns null).
 * Names are labels on both sides of the descriptor: a required name, and a
 * typed member's name, each at most `MAX_TOOL_NAME` bytes with no control
 * characters, and no name twice in `required`.
 */
export function parseToolDescriptor(value: unknown): ToolDescriptor | null {
	if (!isPlainObject(value)) return null;
	if (!isLabel(value.name, MAX_TOOL_NAME)) return null;
	if (typeof value.class !== "string" || !TOOL_CLASSES.includes(value.class)) return null;
	if (typeof value.decision !== "string" || !TOOL_DECISIONS.includes(value.decision)) return null;
	const required: string[] = [];
	if (value.required !== undefined) {
		if (!Array.isArray(value.required) || value.required.length > MAX_ARGUMENTS) return null;
		for (const name of value.required) {
			if (!isLabel(name, MAX_TOOL_NAME)) return null;
			if (required.includes(name)) return null;
			required.push(name);
		}
	}
	const types: Record<string, ExpectedKind> = {};
	if (value.types !== undefined) {
		if (!isPlainObject(value.types) || Object.keys(value.types).length > MAX_ARGUMENTS) return null;
		for (const [name, kind] of Object.entries(value.types)) {
			if (!isLabel(name, MAX_TOOL_NAME)) return null;
			if (typeof kind !== "string" || !EXPECTED_KINDS.includes(kind)) return null;
			setMember(types, name, kind as ExpectedKind);
		}
	}
	return { name: value.name, class: value.class as ToolClass, decision: value.decision as ToolDecision, required, types };
}

export type ToolCallRefusal =
	| "tool-mismatch"
	| "arguments-not-object"
	| "missing-argument"
	| "argument-kind";

export type ToolCallCheck =
	| { verdict: "verified"; decision: ToolDecision }
	| { verdict: "refused"; reason: ToolCallRefusal; detail: string };

/**
 * Check one call against its descriptor, failing with the FIRST failed
 * check, as the kernel's gate does. A verified call carries the
 * descriptor's decision — the authority answer the caller acts on.
 */
export function checkToolCall(descriptor: ToolDescriptor, tool: string, args: unknown): ToolCallCheck {
	if (tool !== descriptor.name) return { verdict: "refused", reason: "tool-mismatch", detail: tool };
	if (!isPlainObject(args)) return { verdict: "refused", reason: "arguments-not-object", detail: typeof args };
	for (const name of descriptor.required) {
		if (!Object.hasOwn(args, name)) {
			return { verdict: "refused", reason: "missing-argument", detail: name };
		}
	}
	for (const [name, kind] of Object.entries(descriptor.types)) {
		if (Object.hasOwn(args, name) && !kindMatches(kind, args[name])) {
			return { verdict: "refused", reason: "argument-kind", detail: name };
		}
	}
	return { verdict: "verified", decision: descriptor.decision };
}

/* ------------------------------------------------------------------ */
/* Skill manifest entry + artefact check (twin of kernel skill_call). */
/* ------------------------------------------------------------------ */

/** A valid manifest entry, as the kernel's `Skill`. */
export interface SkillManifestEntry {
	id: string;
	/** Always `<id>/SKILL.json`. */
	path: string;
	/** The file's size in bytes. */
	bytes: number;
	/** Lowercase hex sha256 of the file's bytes. */
	sha256: string;
}

/**
 * The manifest entry made of these values, if it is valid — else null.
 * One deliberate hardening past the kernel's label rule: an id carrying a
 * path segment (`/`, `\`, or a `.`/`..` segment) is refused, because the
 * entry's path is built from the id and a travelling id would name a file
 * outside the skill's own directory. The twin errs fail-closed here.
 */
export function parseSkillEntry(value: unknown): SkillManifestEntry | null {
	if (!isPlainObject(value)) return null;
	if (!isLabel(value.id, MAX_SKILL_ID)) return null;
	if (value.id.includes("/") || value.id.includes("\\") || value.id === "." || value.id === "..") return null;
	if (typeof value.path !== "string" || value.path !== `${value.id}/SKILL.json`) return null;
	if (typeof value.bytes !== "number" || !Number.isInteger(value.bytes) || value.bytes < 0 || value.bytes > 0xffffffff) return null;
	if (typeof value.sha256 !== "string" || !SHA256_HEX.test(value.sha256)) return null;
	return { id: value.id, path: value.path, bytes: value.bytes, sha256: value.sha256 };
}

export type SkillArtefactCheck = { verdict: "verified" } | { verdict: "refused"; reason: "length" | "digest" };

/**
 * Whether a file's bytes are the ones the manifest entry names: length
 * first, then digest — the kernel `load` order, and its reasons.
 */
export function checkSkillArtefact(entry: SkillManifestEntry, file: Uint8Array): SkillArtefactCheck {
	if (file.length !== entry.bytes) return { verdict: "refused", reason: "length" };
	if (sha256Hex(file) !== entry.sha256) return { verdict: "refused", reason: "digest" };
	return { verdict: "verified" };
}

/* ------------------------------------------------------------------ */
/* The hash chain: the verifier is the chain writer/reader (SUB-404).  */
/* ------------------------------------------------------------------ */

/**
 * One chained record of one call — and the proof-carrying receipt for it.
 * `entry_hash` is sha256 of the canonical form of every other field;
 * `prev_hash` is the previous entry's `entry_hash` (genesis at seq 0).
 * Anchoring (SUBSTRATE-406, gated) covers entries by hash later, as the
 * memory receipts' `anchor_period` is filled in after the fact.
 */
export interface VerifierChainEntry {
	seq: number;
	prev_hash: string;
	/** Who made the call. */
	principal: string;
	kind: "tool" | "skill";
	/** The tool or skill name the descriptor/entry was checked under. */
	name: string;
	/** The authority answer recorded for the call (a descriptor decision, or a skill verdict). */
	decision: string;
	/** sha256 of the canonical call envelope. */
	call_hash: string;
	/** sha256 of the canonical response exactly as returned, or null while no response is recorded. */
	response_hash: string | null;
	/** ISO timestamp, handed in by the caller (this module keeps no clock). */
	recorded_at: string;
	entry_hash: string;
}

/** Whether a value is shaped like a chain entry, with every field of the right kind. */
export function isChainEntry(value: unknown): value is VerifierChainEntry {
	if (!isPlainObject(value)) return false;
	return (
		typeof value.seq === "number" &&
		Number.isInteger(value.seq) &&
		value.seq >= 0 &&
		typeof value.prev_hash === "string" &&
		SHA256_HEX.test(value.prev_hash) &&
		typeof value.principal === "string" &&
		(value.kind === "tool" || value.kind === "skill") &&
		typeof value.name === "string" &&
		typeof value.decision === "string" &&
		typeof value.call_hash === "string" &&
		SHA256_HEX.test(value.call_hash) &&
		(value.response_hash === null || (typeof value.response_hash === "string" && SHA256_HEX.test(value.response_hash))) &&
		typeof value.recorded_at === "string" &&
		typeof value.entry_hash === "string" &&
		SHA256_HEX.test(value.entry_hash)
	);
}

/** A chain store that could not be read as a chain. The read fails closed; no content reaches the error. */
export class ChainStoreError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ChainStoreError";
	}
}

/** Where chain entries are kept. `list` returns them in append order. */
export interface VerifierChainStore {
	append(entry: VerifierChainEntry): Promise<void>;
	list(): Promise<VerifierChainEntry[]>;
	/**
	 * The identity records on this store serialise under, when two store
	 * objects can front the same chain (the JSONL store: its path). Two
	 * instances with the same key are one chain for serialisation, however
	 * many objects front it. Absent: the store object itself is the key.
	 */
	readonly serialisationKey?: string;
}

/** The chain store's in-memory twin, for tests and dry runs. */
export class InMemoryVerifierChainStore implements VerifierChainStore {
	readonly entries: VerifierChainEntry[] = [];
	async append(entry: VerifierChainEntry): Promise<void> {
		this.entries.push(entry);
	}
	async list(): Promise<VerifierChainEntry[]> {
		return [...this.entries];
	}
}

/**
 * The chain store over an append-only JSONL file: one canonical entry per
 * line, appended, never rewritten. Appends from this process are serialised
 * (a promise queue), so two calls in one process cannot read the same head
 * and fork the chain; writers in OTHER processes are out of scope — the
 * chain has one writer by deployment, as the audit gate has one server.
 * A line that does not parse strictly, or is not shaped like an entry,
 * fails the read closed: a damaged chain is a broken chain, not a shorter
 * one, and the error names no line's content.
 */
const jsonlTails = new Map<string, Promise<void>>();

export class JsonlVerifierChainStore implements VerifierChainStore {
	constructor(readonly path: string) {}
	get serialisationKey(): string {
		return `jsonl:${this.path}`;
	}
	async append(entry: VerifierChainEntry): Promise<void> {
		// Serialised per PATH, not per instance: two store objects fronting
		// one file are one chain, and their appends queue on the same tail.
		const tail = jsonlTails.get(this.path) ?? Promise.resolve();
		const run = tail.then(() => {
			// Appended and fsynced: a crash leaves the whole line or none of
			// it, never a torn tail the reader would have to judge.
			const fd = openSync(this.path, "a");
			try {
				writeSync(fd, `${canonicaliseJson(entry)}\n`, null, "utf8");
				fsyncSync(fd);
			} finally {
				closeSync(fd);
			}
		});
		jsonlTails.set(
			this.path,
			run.catch(() => {}),
		);
		return run;
	}
	async list(): Promise<VerifierChainEntry[]> {
		if (!existsSync(this.path)) return [];
		const out: VerifierChainEntry[] = [];
		for (const line of readFileSync(this.path, "utf8").split("\n")) {
			if (line.trim() === "") continue;
			let parsed: unknown;
			try {
				parsed = parseEnvelope(line);
			} catch {
				throw new ChainStoreError("chain line does not parse");
			}
			if (!isChainEntry(parsed)) throw new ChainStoreError("chain line is not an entry");
			out.push(parsed);
		}
		return out;
	}
}

export interface RecordCallInput {
	principal: string;
	kind: "tool" | "skill";
	name: string;
	decision: string;
	/** The call envelope, as a value (hashed under its canonical form). */
	call: unknown;
	/** The response exactly as returned, or null while none is recorded. */
	response: unknown;
	/** ISO timestamp for the entry. */
	recorded_at: string;
}

function entryHashOf(entry: Omit<VerifierChainEntry, "entry_hash">): string {
	// The hash covers exactly the receipt's nine fields, named — never a
	// spread of whatever a store handed back, whose extra members (an
	// undefined, a BigInt) could make the hash itself throw.
	return hashOfValue({
		seq: entry.seq,
		prev_hash: entry.prev_hash,
		principal: entry.principal,
		kind: entry.kind,
		name: entry.name,
		decision: entry.decision,
		call_hash: entry.call_hash,
		response_hash: entry.response_hash,
		recorded_at: entry.recorded_at,
	});
}

function deriveChain(entries: VerifierChainEntry[]): ChainVerification {
	let prevHash = GENESIS_HASH;
	for (let seq = 0; seq < entries.length; seq++) {
		const entry = entries[seq] as VerifierChainEntry;
		if (!isChainEntry(entry)) return { verdict: "broken", at_seq: seq, reason: "malformed" };
		if (entry.seq !== seq) return { verdict: "broken", at_seq: seq, reason: "seq-gap" };
		if (entry.prev_hash !== prevHash) return { verdict: "broken", at_seq: seq, reason: "prev-mismatch" };
		if (entryHashOf(entry) !== entry.entry_hash) return { verdict: "broken", at_seq: seq, reason: "hash-mismatch" };
		prevHash = entry.entry_hash;
	}
	return { verdict: "verified", count: entries.length };
}

/**
 * Append one verified call to the chain and return its receipt: the entry
 * itself. The chain is re-derived first and a broken chain is REFUSED —
 * the writer never silently extends a fork or an edit — then the new entry
 * links to the true head. A store that cannot be read or written throws,
 * and the wiring below answers that `failed`: a call whose receipt did not
 * land is never silently unrecorded where the wiring is on.
 */
const recordTails = new WeakMap<object, Promise<unknown>>();
const recordKeyTails = new Map<string, Promise<unknown>>();

export async function recordVerifiedCall(store: VerifierChainStore, input: RecordCallInput): Promise<VerifierChainEntry> {
	// Serialised per chain: the read-derive-append below spans awaits, and
	// two calls racing on one chain would otherwise read the same head and
	// fork it. The serialisation runs under the store's own key when it
	// offers one (the JSONL store: its path — two instances fronting one
	// file are one chain), else under the store object itself. One writer
	// per chain per process, by construction.
	const key = store.serialisationKey;
	if (key !== undefined) {
		const tail = recordKeyTails.get(key) ?? Promise.resolve();
		const run = tail.then(() => recordVerifiedCallOnce(store, input));
		recordKeyTails.set(
			key,
			run.catch(() => {}),
		);
		return run;
	}
	const tail = recordTails.get(store) ?? Promise.resolve();
	const run = tail.then(() => recordVerifiedCallOnce(store, input));
	recordTails.set(
		store,
		run.catch(() => {}),
	);
	return run;
}

async function recordVerifiedCallOnce(store: VerifierChainStore, input: RecordCallInput): Promise<VerifierChainEntry> {
	const existing = await store.list();
	const prior = deriveChain(existing);
	if (prior.verdict === "broken") {
		throw new ChainStoreError(`refusing to extend a broken chain (${prior.reason} at ${prior.at_seq})`);
	}
	const prev = existing[existing.length - 1];
	const base: Omit<VerifierChainEntry, "entry_hash"> = {
		seq: existing.length,
		prev_hash: prev === undefined ? GENESIS_HASH : prev.entry_hash,
		principal: input.principal,
		kind: input.kind,
		name: input.name,
		decision: input.decision,
		call_hash: hashOfValue(input.call),
		response_hash: input.response === null ? null : hashOfValue(input.response),
		recorded_at: input.recorded_at,
	};
	const entry: VerifierChainEntry = { ...base, entry_hash: entryHashOf(base) };
	await store.append(entry);
	return entry;
}

export type ChainVerification =
	| { verdict: "verified"; count: number }
	| { verdict: "broken"; at_seq: number; reason: "seq-gap" | "prev-mismatch" | "hash-mismatch" | "malformed" | "head-mismatch" };

/** The head an outside holder (the anchoring leg) last saw: how many entries, and the last entry's hash. */
export interface ExpectedHead {
	count: number;
	head_hash: string;
}

/**
 * Re-derive the whole chain: sequence with no gaps from 0, every
 * `prev_hash` the previous entry's hash, every `entry_hash` the hash of
 * its fields, every entry shaped like an entry. The first break is named
 * by seq and reason; an edit, a removal and a reorder each break it in a
 * named way. A chain on its own cannot prove it was not truncated — hand
 * `expectedHead` (what an outside holder last anchored) and a shorter
 * chain, or one ending at a different hash, is `head-mismatch`.
 */
export async function verifyVerifierChain(store: VerifierChainStore, expectedHead?: ExpectedHead): Promise<ChainVerification> {
	let entries: VerifierChainEntry[];
	try {
		entries = await store.list();
	} catch (err) {
		// A store that cannot be read as a chain (a damaged JSONL line, say)
		// is a broken chain with a named verdict, not an exception.
		if (err instanceof ChainStoreError) return { verdict: "broken", at_seq: 0, reason: "malformed" };
		throw err;
	}
	const derived = deriveChain(entries);
	if (derived.verdict === "broken") return derived;
	if (expectedHead !== undefined) {
		const head = entries[entries.length - 1];
		const headHash = head === undefined ? GENESIS_HASH : head.entry_hash;
		if (entries.length !== expectedHead.count || headHash !== expectedHead.head_hash) {
			return { verdict: "broken", at_seq: Math.min(entries.length, expectedHead.count), reason: "head-mismatch" };
		}
	}
	return derived;
}

/* ------------------------------------------------------------------ */
/* Wiring (the memory-receipts pattern): off makes no store call.      */
/* ------------------------------------------------------------------ */

/** The verifier wiring a call path is handed. Absent or `enabled: false` means no store call. */
export interface ToolcallVerifierWiring {
	/** `SUBSTRATE_TOOLCALL_VERIFIER`, already parsed. */
	enabled: boolean;
	store: VerifierChainStore;
}

export type RecordCallOutcome = "off" | "recorded" | "failed";

/**
 * Record one call's receipt through the wiring. Never throws: a store
 * error is `failed`, and a caller running the verifier in enforce mode
 * answers the call denied on it — never silently unrecorded. The error's
 * kind (its constructor name) rides along so a failure can be told from
 * another; no content reaches it — a call, a response and a store's row
 * are all content, and none is named.
 */
export async function recordCallReceipt(
	wiring: ToolcallVerifierWiring | undefined,
	input: RecordCallInput,
): Promise<{ outcome: RecordCallOutcome; receipt: VerifierChainEntry | null; error?: string }> {
	if (wiring === undefined || !wiring.enabled) return { outcome: "off", receipt: null };
	try {
		const receipt = await recordVerifiedCall(wiring.store, input);
		return { outcome: "recorded", receipt };
	} catch (err) {
		return { outcome: "failed", receipt: null, error: err instanceof Error ? err.name : "Error" };
	}
}
