/**
 * The contradiction court (Substrate 40 F5, SPE-51533, with F39 folded in): two claims that cannot both be true are filed as a case, ruled once by an
 * operator, and the ruling is stored as precedent that later agents consult before asking again.
 *
 * Nothing is deleted or overwritten. The standing entries stay in force; while a case is open the entries it names are marked `disputed_by` in search
 * results, so a reader knows the claim is contested. A ruling does not rewrite either claim: it is recorded as a `decision` (the precedent) at the same scope,
 * which recall and the brief already serve. Loop state is a scope of the same court: a ref may name a node's claimed state (`loop:<graph>#<node>=<state>`),
 * so two agents' conflicting claims about one node are ruled the same way (F39).
 *
 * A case is one memory `fact` at a scope, subject `court:case:<case_id>`, versioned (compare-and-set), its text a small JSON record. The case id is derived from the
 * scope, the refs and the question, so the same dispute filed twice is the same case. No migration.
 *
 * Pure: the id, the ref and outcome parse, the case record and the precedent text test without a service.
 */
import { createHash } from "node:crypto";
import type { ParseOutcome } from "./repo-scope.ts";

export const COURT_MODES = ["off", "shadow", "enforce"] as const;
export type CourtMode = (typeof COURT_MODES)[number];
export const CASE_SUBJECT_PREFIX = "court:case:";
export const PRECEDENT_SUBJECT_PREFIX = "court:precedent:";
export const COURT_MIN_REFS = 2;
export const COURT_MAX_REFS = 4;
export const QUESTION_MAX = 400;
export const REASON_MAX = 800;
const MEMORY_REF = /^memory:([A-Za-z0-9_.:-]{1,128})$/;
const LOOP_REF = /^loop:([A-Za-z0-9_.:-]{1,128})#([A-Za-z0-9_.:-]{1,128})=([a-z0-9_.-]{1,64})$/;

/** `SUBSTRATE_MEMORY_COURT`: off unless `shadow` or `enforce` (case- and space-insensitive). */
export function parseCourtMode(raw: string | undefined): CourtMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

export type CourtRef = { kind: "memory"; entry_id: string } | { kind: "loop"; graph_id: string; node_id: string; state: string };

export function parseRef(raw: unknown): ParseOutcome<CourtRef> {
	if (typeof raw !== "string") return { ok: false, problem: "a ref is memory:<entry id> or loop:<graph>#<node>=<claimed state>" };
	const memory = MEMORY_REF.exec(raw);
	if (memory?.[1] !== undefined) return { ok: true, value: { kind: "memory", entry_id: memory[1] } };
	const loop = LOOP_REF.exec(raw);
	if (loop?.[1] !== undefined && loop[2] !== undefined && loop[3] !== undefined) return { ok: true, value: { kind: "loop", graph_id: loop[1], node_id: loop[2], state: loop[3] } };
	return { ok: false, problem: "a ref is memory:<entry id> or loop:<graph>#<node>=<claimed state>" };
}

export function refText(ref: CourtRef): string {
	return ref.kind === "memory" ? `memory:${ref.entry_id}` : `loop:${ref.graph_id}#${ref.node_id}=${ref.state}`;
}

/** 2 to 4 distinct refs, in a stable order so the same dispute names the same case. */
export function parseRefs(raw: unknown): ParseOutcome<CourtRef[]> {
	if (!Array.isArray(raw) || raw.length < COURT_MIN_REFS || raw.length > COURT_MAX_REFS) return { ok: false, problem: `name ${COURT_MIN_REFS} to ${COURT_MAX_REFS} refs` };
	const refs: CourtRef[] = [];
	for (const item of raw) {
		const parsed = parseRef(item);
		if (!parsed.ok) return parsed;
		refs.push(parsed.value);
	}
	const texts = [...new Set(refs.map(refText))].sort();
	if (texts.length !== refs.length) return { ok: false, problem: "the refs must be distinct" };
	const sorted = texts.map((text) => refs.find((ref) => refText(ref) === text) as CourtRef);
	return { ok: true, value: sorted };
}

export function parseQuestion(raw: unknown): ParseOutcome<string> {
	if (typeof raw !== "string" || raw.trim() === "" || raw.trim().length > QUESTION_MAX) return { ok: false, problem: `question must be 1 to ${QUESTION_MAX} characters` };
	return { ok: true, value: raw.trim() };
}

/** The case id: the same scope, refs and question are the same case. */
export function caseId(scope: string, refs: readonly CourtRef[], question: string): string {
	const digest = createHash("sha256").update(JSON.stringify([scope, refs.map(refText), question])).digest("hex");
	return `ct_${digest.slice(0, 16)}`;
}

export function caseSubject(id: string): string {
	return `${CASE_SUBJECT_PREFIX}${id}`;
}

export function isCaseId(raw: unknown): raw is string {
	return typeof raw === "string" && /^ct_[0-9a-f]{16}$/.test(raw);
}

/** A ruling: uphold one ref (by its position in the case's sorted refs), merge, or dismiss. */
export type Outcome = { kind: "uphold"; ref_index: number } | { kind: "merge" } | { kind: "dismiss" };

export function parseOutcome(raw: unknown, refCount: number): ParseOutcome<Outcome> {
	if (raw === "merge") return { ok: true, value: { kind: "merge" } };
	if (raw === "dismiss") return { ok: true, value: { kind: "dismiss" } };
	const match = typeof raw === "string" ? /^uphold:(\d)$/.exec(raw) : null;
	const index = match?.[1] === undefined ? -1 : Number(match[1]);
	if (index >= 0 && index < refCount) return { ok: true, value: { kind: "uphold", ref_index: index } };
	return { ok: false, problem: `outcome is uphold:<0-${refCount - 1}> (the ref's position in the case), merge or dismiss` };
}

export function outcomeText(outcome: Outcome): string {
	return outcome.kind === "uphold" ? `uphold:${outcome.ref_index}` : outcome.kind;
}

export interface CaseRecord {
	v: 1;
	status: "open" | "ruled";
	question: string;
	refs: string[];
	filed_by: string;
	filed_at: string;
	ruling?: { outcome: string; reason: string; ruled_by: string; ruled_at: string };
}

export function encodeCase(record: CaseRecord): string {
	return JSON.stringify(record);
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Reads a stored case back; anything that is not a well-formed v1 record is null (a reader skips it, never trusts it). */
export function decodeCase(text: string): CaseRecord | null {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		return null;
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
	const row = parsed as Record<string, unknown>;
	if (row.v !== 1 || (row.status !== "open" && row.status !== "ruled") || !isString(row.question) || !isString(row.filed_by) || !isString(row.filed_at)) return null;
	if (!Array.isArray(row.refs) || !row.refs.every(isString)) return null;
	const record: CaseRecord = { v: 1, status: row.status, question: row.question, refs: row.refs, filed_by: row.filed_by, filed_at: row.filed_at };
	if (row.ruling !== undefined) {
		const ruling = row.ruling as Record<string, unknown> | null;
		if (ruling === null || typeof ruling !== "object" || !isString(ruling.outcome) || !isString(ruling.reason) || !isString(ruling.ruled_by) || !isString(ruling.ruled_at)) return null;
		record.ruling = { outcome: ruling.outcome, reason: ruling.reason, ruled_by: ruling.ruled_by, ruled_at: ruling.ruled_at };
	}
	return record;
}

/** The precedent a ruling leaves: a decision text a later agent can read in its brief. */
export function precedentText(id: string, record: CaseRecord, outcome: Outcome, reason: string): string {
	const refs = record.refs.map((ref, index) => `  [${index}] ${ref}`).join("\n");
	const what = outcome.kind === "uphold" ? `claim [${outcome.ref_index}] is upheld` : outcome.kind === "merge" ? "the claims are merged: both hold in part" : "the case is dismissed: neither claim is ruled on";
	return `Court ruling ${id}: ${what}.\nQuestion: ${record.question}\nClaims:\n${refs}\nReason: ${reason}`.slice(0, 3900);
}

/** The memory entry ids an open case names, for the `disputed_by` mark. Loop refs mark no memory entry. */
export function disputedEntryIds(record: CaseRecord): string[] {
	return record.refs.flatMap((ref) => {
		const parsed = parseRef(ref);
		return parsed.ok && parsed.value.kind === "memory" ? [parsed.value.entry_id] : [];
	});
}
