/**
 * The corpus file-identity drift kernel (v1.11 phase 92, unit U3-core): recomputes a file's identity from its bytes and
 * compares it with the recorded (stored) identity. Pure: no I/O, no clock beyond the caller-supplied `now`, and it never
 * throws for bad input — every unusable input answers a closed reason instead.
 *
 * A file's identity is its content checksum plus its transition sequence number. A checksum mismatch means the bytes
 * changed under the recorded identity; a transition-seq regression (the observed sequence is below the stored one) means
 * an older revision reappeared. Either is a drift finding that carries only redacted prefixes: at most 12 checksum
 * characters, never a full hash and never file content. A newer sequence is a normal advance, never drift.
 *
 * Files without a header predate identity tracking: their class stays `legacy` with no findings, so a backfill never
 * reports the whole archive as drifted on day one. The header format itself belongs to the header unit; this kernel takes
 * already-parsed values (or raw unknowns it narrows itself) and judges only the comparison.
 *
 * Check order is fixed, so one bad input has one answer: ids, readability, emptiness, clock, header presence, then shape.
 */
import { createHash } from "node:crypto";
import { isRecord } from "./validate.ts";

/** Why a comparison could not run. Closed: callers switch on these, and the tests pin them. */
export const DRIFT_REASONS = ["empty", "unreadable", "malformed", "future-dated"] as const;
export type DriftReason = (typeof DRIFT_REASONS)[number];

/** True for exactly the closed reason strings, so wiring can narrow an unknown without importing the tuple. */
export function isDriftReason(value: unknown): value is DriftReason {
	return typeof value === "string" && (DRIFT_REASONS as readonly string[]).includes(value);
}

/** The manifest key of the file under judgment, echoed into every finding so one verdict stays attributable. */
export interface DriftIds {
	repo: string;
	path: string;
}

/** Which half of the identity drifted. Closed: a new comparison dimension is a contract change. */
export const DRIFT_FIELDS = ["checksum", "transition-seq"] as const;
export type DriftField = (typeof DRIFT_FIELDS)[number];

/**
 * One drifted dimension. Prefixes are redacted by construction: a checksum contributes at most 12 characters
 * (`checksumPrefix`), and a sequence contributes its decimal form, which is a counter, never content or a hash.
 */
export interface DriftFinding {
	ids: DriftIds;
	field: DriftField;
	expectedPrefix: string;
	actualPrefix: string;
}

/** `legacy` files predate headers and are never judged; `current` files carry an identity that was (or failed to be) compared. */
export type DriftClass = "current" | "legacy";

/**
 * The verdict for one file. `legacy` carries no findings and no reason; an unusable input carries a reason and no
 * findings; a judged file carries its findings, possibly none.
 */
export interface DriftVerdict {
	class: DriftClass;
	findings: DriftFinding[];
	reason?: DriftReason | undefined;
}

/** The recorded identity: what the manifest (or any store) last filed for the file. */
export interface DriftStored {
	checksum: unknown;
	transitionSeq?: unknown;
}

/** The fresh observation: current bytes, the header's sequence when the file has one, and when it was seen. */
export interface DriftObserved {
	content: unknown;
	transitionSeq?: unknown;
	observedAt?: unknown;
}

/** How many checksum characters one finding may carry. A full SHA-256 hex digest never leaves this module. */
export const CHECKSUM_PREFIX_LENGTH = 12;

/** The redacted form of a checksum for findings and logs: at most 12 leading characters, never the full hash. */
export function checksumPrefix(checksum: string): string {
	return checksum.slice(0, CHECKSUM_PREFIX_LENGTH);
}

/** Recomputes a file's content identity: the SHA-256 hex digest of its UTF-8 bytes. Pure. */
export function fingerprintContent(content: string): string {
	return createHash("sha256").update(content, "utf8").digest("hex");
}

function checksumOf(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (trimmed.length === 0 || !/^[0-9a-fA-F]+$/.test(trimmed)) return null;
	return trimmed;
}

function seqOf(value: unknown): number | null {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Accepts the camelCase and snakeCase spellings (`seq` included) so header and manifest shapes both fit. */
function readSeq(record: Record<string, unknown>): { present: boolean; value: unknown } {
	for (const key of ["transitionSeq", "transition_seq", "seq"] as const) {
		if (key in record) return { present: true, value: record[key] };
	}
	return { present: false, value: undefined };
}

function idsOf(value: unknown): DriftIds | null {
	if (!isRecord(value)) return null;
	const { repo, path } = value;
	return typeof repo === "string" && typeof path === "string" ? { repo, path } : null;
}

function clockOf(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
}

/**
 * Recomputes the observed file's identity and compares it with the stored one. Never throws: bad input of any shape —
 * including a call with the wrong arity narrowed through `unknown` — answers `{ class: "current", findings: [], reason }`.
 *
 * Findings come in a fixed order (`checksum` before `transition-seq`) and each carries the file's ids. Sequence advance
 * (observed above stored) and equality are not drift; only a regression is.
 */
export function detectDrift(ids: unknown, stored: unknown, observed: unknown, options?: { now?: number }): DriftVerdict {
	const at = idsOf(ids);
	if (at === null) return { class: "current", findings: [], reason: "malformed" };

	if (observed === null || observed === undefined) return { class: "current", findings: [], reason: "unreadable" };
	if (!isRecord(observed)) return { class: "current", findings: [], reason: "malformed" };
	if (!("content" in observed) || observed["content"] === null || observed["content"] === undefined) {
		return { class: "current", findings: [], reason: "unreadable" };
	}
	if (typeof observed["content"] !== "string") return { class: "current", findings: [], reason: "malformed" };
	const content: string = observed["content"];
	if (content.length === 0) return { class: "current", findings: [], reason: "empty" };

	const now = clockOf(options?.now);
	if ("observedAt" in observed && observed["observedAt"] !== null && observed["observedAt"] !== undefined) {
		const seen = observed["observedAt"];
		if (typeof seen !== "number" || !Number.isFinite(seen)) return { class: "current", findings: [], reason: "malformed" };
		if (seen > now) return { class: "current", findings: [], reason: "future-dated" };
	}

	if (stored === null || stored === undefined) return { class: "legacy", findings: [] };
	if (typeof stored === "string") {
		if (stored.trim().toLowerCase() === "legacy") return { class: "legacy", findings: [] };
		return { class: "current", findings: [], reason: "malformed" };
	}
	if (!isRecord(stored)) return { class: "current", findings: [], reason: "malformed" };
	if (isRecord(stored) && stored["legacy"] === true) return { class: "legacy", findings: [] };

	const observedSeq = readSeq(observed);
	if (!observedSeq.present || observedSeq.value === null || observedSeq.value === undefined) {
		return { class: "legacy", findings: [] };
	}

	if (!("checksum" in stored)) return { class: "current", findings: [], reason: "malformed" };
	const storedChecksum = checksumOf(stored["checksum"]);
	if (storedChecksum === null) {
		return {
			class: "current",
			findings: [],
			reason: typeof stored["checksum"] === "string" && (stored["checksum"] as string).trim().length === 0 ? "empty" : "malformed",
		};
	}
	const storedSeq = readSeq(stored);
	if (!storedSeq.present) return { class: "current", findings: [], reason: "malformed" };
	const storedSeqNo = seqOf(storedSeq.value);
	if (storedSeqNo === null) return { class: "current", findings: [], reason: "malformed" };
	const observedSeqNo = seqOf(observedSeq.value);
	if (observedSeqNo === null) return { class: "current", findings: [], reason: "malformed" };

	const findings: DriftFinding[] = [];
	const recomputed = fingerprintContent(content);
	if (recomputed.toLowerCase() !== storedChecksum.toLowerCase()) {
		findings.push({
			ids: at,
			field: "checksum",
			expectedPrefix: checksumPrefix(storedChecksum),
			actualPrefix: checksumPrefix(recomputed),
		});
	}
	if (observedSeqNo < storedSeqNo) {
		findings.push({
			ids: at,
			field: "transition-seq",
			expectedPrefix: String(storedSeqNo),
			actualPrefix: String(observedSeqNo),
		});
	}
	return { class: "current", findings };
}
