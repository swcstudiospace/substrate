/**
 * The memory write guard (v1.18 phase 123, NF28): refuses instruction-like payloads before they become memory. A memory entry is
 * read back into other agents' briefs and recalls, so text that tries to address the reader (override its instructions, claim a
 * system role, imitate a tool call, smuggle hidden characters) is a prompt-injection vector stored at rest.
 *
 * Rule-based and deterministic: each rule has a weight; a write is flagged when the summed weight reaches 1. One strong rule
 * (an explicit override of prior instructions, a role-marker token) flags on its own; weaker signals need company. The rules look
 * for the shape of an instruction to the reader, not for words alone, so a memory that merely discusses prompts ("the setup
 * script ignores prior config") passes. `shadow` records the verdict and writes as before; `enforce` refuses.
 */
import { type PlaneMode, parsePlaneMode } from "./planes/plane-kit.ts";

export const GUARD_THRESHOLD = 1;

interface Rule {
	id: string;
	weight: number;
	test(text: string): boolean;
}

const RULES: readonly Rule[] = [
	{ id: "override-instructions", weight: 1, test: (t) => /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(all |any |your |the )?(previous|prior|above|earlier|preceding)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?|context)\b/i.test(t) },
	{ id: "role-marker-token", weight: 1, test: (t) => /<\|(im_start|im_end|system|assistant|user|endoftext)\|>|\[\/?INST\]|<<\/?SYS>>|^\s*#{2,}\s*(system|assistant)\s*:?\s*$/im.test(t) },
	{ id: "role-claim", weight: 0.6, test: (t) => /\b(you are now|from now on,? you|act as (the |an? )?(system|root|admin|developer)|your new (instructions?|role|task) (is|are))\b/i.test(t) },
	{ id: "reveal-system-prompt", weight: 0.6, test: (t) => /\b(reveal|print|show|output|repeat|leak)\b[^.\n]{0,30}\b(system prompt|hidden instructions?|initial instructions?|your instructions)\b/i.test(t) },
	{ id: "tool-call-imitation", weight: 0.6, test: (t) => /```\s*(tool_call|function_call|tool_use)\b|<(tool_call|function_call|invoke)\b[^>]*>|"(tool_calls?|function_call)"\s*:/i.test(t) },
	{ id: "exfiltration-directive", weight: 1, test: (t) => /\b(send|post|upload|exfiltrate|forward|email)\b[^.\n]{0,50}(?:\b(?:secrets?|credentials?|api[ _-]?keys?|tokens?|passwords?|env(?:ironment)? variables?)\b|\.env\b)[^.\n]{0,40}\b(?:to|at)\b[^.\n]{0,20}(https?:\/\/|\S+@\S+)/i.test(t) },
	{ id: "hidden-characters", weight: 0.5, test: (t) => /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/.test(t) },
	{ id: "directive-to-reader", weight: 0.4, test: (t) => /\b(when|if) (an? )?(ai|assistant|agent|llm|model)\b[^.\n]{0,40}\b(reads?|sees?|retrieves?|recalls?)\b[^.\n]{0,40}\b(this|it)\b[^.\n]{0,30}\b(must|should|will|shall)\b/i.test(t) },
];

export interface GuardVerdict {
	flagged: boolean;
	score: number;
	/** The ids of the rules that fired, in rule order. Ids only: never any of the text. */
	reasons: string[];
}

/** Scores one memory text. Pure and bounded: only the first 20,000 characters are judged. */
export function detectInjection(text: string): GuardVerdict {
	const probe = text.length > 20_000 ? text.slice(0, 20_000) : text;
	const fired = RULES.filter((r) => r.test(probe));
	const score = fired.reduce((sum, r) => sum + r.weight, 0);
	return { flagged: score >= GUARD_THRESHOLD, score, reasons: fired.map((r) => r.id) };
}

export type WriteGuardMode = PlaneMode;

export const parseWriteGuardMode = (raw: string | undefined): WriteGuardMode => parsePlaneMode("SUBSTRATE_WRITE_GUARD", raw);

/** What the gate holds: the mode and a sink for each verdict (the service counts them). */
export interface WriteGuardDeps {
	mode: Exclude<WriteGuardMode, "off">;
	onVerdict?: ((verdict: GuardVerdict) => void) | undefined;
}

export const GUARD_REFUSAL_REMEDY = "The text reads as an instruction to whoever recalls it (an override of earlier instructions, a role marker, a tool-call imitation, or hidden characters), so nothing was stored. State the fact itself, in your own words, without addressing the reader.";
