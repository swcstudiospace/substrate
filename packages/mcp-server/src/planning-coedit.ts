/**
 * Concurrent planning-doc co-editing (Substrate 40 F18, SPE-51532): several agents edit one planning document through the fabric without
 * overwriting each other.
 *
 * A planning document is a set of sections; each section is one versioned memory `fact` whose subject is `planning-doc:<doc>#<section>`. A write
 * names the version it replaces (`expected_version`); a stale one is a conflict that returns the current version and text, so the writer merges
 * and retries, never overwrites. This is compare-and-set on a section, not a CRDT: two agents editing different sections never conflict, and two
 * editing the same section are serialised by the version. The fabric is the source of truth; nothing is written back to a checkout's
 * `.planning` files. The `versioned` conflict strategy is the memory gate's own (the one a `decision` uses), opted into for this subject prefix
 * by the caller, so no other fact's behaviour changes.
 *
 * Pure: the id and text rules and the subject. The gates, the write and the read are the service's.
 */
import type { ParseOutcome } from "./repo-scope.ts";

export const PLANNING_DOC_PREFIX = "planning-doc:";
/** The memory gate's own text cap. A section over it is refused here rather than silently cut by the gate. */
export const PLANNING_SECTION_MAX_CHARS = 4000;
/** The most index pages one document listing reads. A document whose rows are mostly hidden stops here and is reported `truncated`, never scanned in full. */
export const PLANNING_LIST_MAX_PAGES = 10;
const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export interface SectionRef {
	doc: string;
	section: string;
	subject: string;
}

export function sectionSubject(doc: string, section: string): string {
	return `${PLANNING_DOC_PREFIX}${doc}#${section}`;
}

/** A document and section id are lower-case letters, digits, dots, underscores and hyphens, up to 64 characters. */
export function parseSectionRef(input: { doc?: unknown; section?: unknown }): ParseOutcome<SectionRef> {
	const { doc, section } = input;
	if (typeof doc !== "string" || !ID.test(doc)) return { ok: false, problem: "doc must be 1-64 lower-case letters, digits, dots, underscores or hyphens" };
	if (typeof section !== "string" || !ID.test(section)) return { ok: false, problem: "section must be 1-64 lower-case letters, digits, dots, underscores or hyphens" };
	return { ok: true, value: { doc, section, subject: sectionSubject(doc, section) } };
}

/** A section's text must be non-empty and within the cap; over it is refused, never cut. */
export function parseSectionText(text: unknown): ParseOutcome<string> {
	if (typeof text !== "string" || text.trim() === "") return { ok: false, problem: "text is missing" };
	if (text.length > PLANNING_SECTION_MAX_CHARS) return { ok: false, problem: `a section holds at most ${PLANNING_SECTION_MAX_CHARS} characters; this one is ${text.length}. Split it into two sections` };
	return { ok: true, value: text };
}

/** The section id of a planning-doc subject for `doc`, or null when the subject belongs to another document or namespace, or its section is not a valid id. */
export function sectionOfSubject(doc: string, subject: string | undefined): string | null {
	const prefix = `${PLANNING_DOC_PREFIX}${doc}#`;
	if (subject === undefined || !subject.startsWith(prefix)) return null;
	const section = subject.slice(prefix.length);
	return ID.test(section) ? section : null;
}
