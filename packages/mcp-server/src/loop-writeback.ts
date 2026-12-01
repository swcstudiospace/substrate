/**
 * GSPL verify/ship write-back (Phase 6, unit U2): a verified outcome, its
 * rework causes and its gate evidence become ONE lesson text, redacted
 * through the single memory-governance redactor before it is returned.
 *
 * `redact()` is the only redaction rule applied here: imported read-only,
 * never reimplemented. Every assembled string passes through it and the
 * returned lesson is never unredacted input.
 */
import { redact } from "./redact.ts";

/** Gate evidence attached to a write-back. */
export interface GateEvidence {
	gate: string;
	verdict: string;
}

/** Input to {@link buildWriteback}. */
export interface WritebackInput {
	nodeId: string;
	outcome: string;
	reworkCauses: string[];
	gateEvidence: GateEvidence;
}

/** A write-back lesson: the redacted lesson text and how many redactions it carries. */
export interface LessonWriteback {
	lesson: string;
	redactions: number;
}

/** The redaction markers `redact()` writes; used only to count them. */
const REDACTION_MARKER = /\[REDACTED(?:_PEM|_TSKEY)?\]/g;

function countMarkers(text: string): number {
	return text.match(REDACTION_MARKER)?.length ?? 0;
}

/**
 * Assemble ONE lesson text — outcome, then rework causes (when any), then
 * the gate verdict — and pass the full text through `redact()` before
 * returning it. `redactions` is the number of redaction markers the
 * redactor introduced (markers already present in the raw text are not
 * counted). The lesson never contains unredacted input.
 */
export function buildWriteback(input: WritebackInput): LessonWriteback {
	const parts = [`Node ${input.nodeId}: ${input.outcome}`];
	if (input.reworkCauses.length > 0) {
		parts.push(`Rework causes: ${input.reworkCauses.join("; ")}`);
	}
	parts.push(`Gate ${input.gateEvidence.gate}: ${input.gateEvidence.verdict}`);

	const raw = parts.join("\n");
	const lesson = redact(raw);
	return { lesson, redactions: Math.max(0, countMarkers(lesson) - countMarkers(raw)) };
}

/** Input to {@link shipChecklist}. */
export interface ShipChecklistInput {
	writebackPresent: boolean;
	recallPackPresent: boolean;
}

/** A ship-checklist result: `ok` only when nothing is `missing`. */
export interface ShipChecklist {
	ok: boolean;
	missing: string[];
}

/**
 * The ship checklist. Write-back is a required ship-checklist item: unless
 * both the write-back and the recall pack are present, the checklist is
 * not ok and names what is missing.
 */
export function shipChecklist(input: ShipChecklistInput): ShipChecklist {
	const missing: string[] = [];
	if (!input.writebackPresent) missing.push("writeback");
	if (!input.recallPackPresent) missing.push("recall-pack");
	return { ok: missing.length === 0, missing };
}
