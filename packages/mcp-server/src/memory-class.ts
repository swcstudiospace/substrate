/**
 * Memory classification on retain (v1.18 phase 121, NF16). A deterministic, rule-based class for one memory entry:
 * `decision`, `gotcha`, `preference` or `fact`. The Hindsight bank stays the writer's (bank = owner, ADR for phase 101), so the
 * class travels as a `class:<name>` tag on the retained item: it makes recall and consolidation filterable by class without
 * moving a single document between banks.
 *
 * `SUBSTRATE_RETAIN_CLASS`: off adds nothing; shadow classifies and counts disagreements between the kind's class and the text's
 * class, adding nothing to the item; enforce adds the tag.
 */
import { type PlaneMode, parsePlaneMode } from "./planes/plane-kit.ts";

export const MEMORY_CLASSES = ["decision", "gotcha", "preference", "fact"] as const;
export type MemoryClass = (typeof MEMORY_CLASSES)[number];

/** The class a kind implies: a `decision` is a decision, a `warning` a gotcha; every other kind is a fact until its text says more. */
export function classByKind(kind: string): MemoryClass {
	if (kind === "decision") return "decision";
	if (kind === "warning") return "gotcha";
	return "fact";
}

const PREFERENCE = /\b(prefer(s|red)?|always use|please always|i (like|want) )\b|^preference:/i;
const GOTCHA = /\b(gotcha|beware|careful|footgun|pitfall|watch out|never (use|run|set|call)|do not (use|run|set|call)|don't (use|run|set|call)|breaks?|silently)\b/i;
const DECISION = /\b(we (decided|chose|will use)|decision:|decided to|owner decision)\b/i;

/** The class the words imply, or null when they imply none. Order: decision, preference, gotcha. */
export function classByText(text: string, subject?: string | null): MemoryClass | null {
	const probe = `${subject ?? ""}\n${text}`;
	if (DECISION.test(probe)) return "decision";
	if (PREFERENCE.test(probe)) return "preference";
	if (GOTCHA.test(probe)) return "gotcha";
	return null;
}

export interface ClassVerdict {
	class: MemoryClass;
	byKind: MemoryClass;
	byText: MemoryClass | null;
	/** True when the words imply a class that differs from the kind's. */
	disagrees: boolean;
}

/**
 * The entry's class: a kind that already names a class (`decision`, `warning`) wins; otherwise the text decides, and with no
 * signal in the text the kind's class stands.
 */
export function classifyMemory(entry: { kind: string; text: string; subject?: string | null | undefined }): ClassVerdict {
	const byKind = classByKind(entry.kind);
	const byText = classByText(entry.text, entry.subject);
	const named = entry.kind === "decision" || entry.kind === "warning";
	const cls = named ? byKind : (byText ?? byKind);
	return { class: cls, byKind, byText, disagrees: byText !== null && byText !== byKind };
}

export const classTag = (cls: MemoryClass): string => `class:${cls}`;

export function parseRetainClassMode(raw: string | undefined): PlaneMode {
	return parsePlaneMode("SUBSTRATE_RETAIN_CLASS", raw);
}

/** Counts a shadow or enforce run keeps. */
export class ClassTally {
	counts: Record<MemoryClass, number> = { decision: 0, gotcha: 0, preference: 0, fact: 0 };
	disagreements = 0;
	total = 0;
	note(verdict: ClassVerdict): void {
		this.total += 1;
		this.counts[verdict.class] += 1;
		if (verdict.disagrees) this.disagreements += 1;
	}
}
