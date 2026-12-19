/**
 * Semantic phase retrieval (Substrate 40 F37, SPE-51555): past phases found by meaning, so a proven phase is reused instead of reinvented.
 *
 * A "past phase" has no record of its own in the fabric: graph nodes and loop transitions hold ids and states, no text. What does carry a phase's substance is
 * what programmes leave behind: promoted blackboard entries (F2: subject `bb:<programme>:<subject>`, or a footer naming the board for a subject-less one) and
 * planning-doc sections (F18: subject `planning-doc:<doc>#<section>`). `phase_find` is a read-only facade over the existing memory search (the index's lexical
 * leg and the Hindsight plane's semantic leg): it runs the ordinary search, which applies every existing gate, and keeps the results that are phase artefacts,
 * as cards. No new store, no new index, no migration.
 *
 * Programme and phase labels are descriptive only. A writer controls its own subject and footer text, so a label is never evidence that a board was closed or
 * that a programme owns an entry; access is decided by the entry's own scope and repo through the search's gates, never by a label.
 *
 * Pure: the input parse, the labelling, the card and the ranking test without a service.
 */
import { redact } from "./redact.ts";
import type { ParseOutcome } from "./repo-scope.ts";

export const SNIPPET_MAX = 600;
export const FIND_LIMIT_DEFAULT = 8;
export const FIND_LIMIT_MAX = 20;
const PROGRAMME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const BB_SUBJECT = /^bb:([a-z0-9][a-z0-9._-]{0,63}):/;
const FOOTER = /\[from blackboard graph:([a-zA-Z0-9][a-zA-Z0-9._-]{0,63}), entry /;
const PLANNING_SUBJECT = /^planning-doc:([a-z0-9][a-z0-9._-]{0,63})#([a-z0-9][a-z0-9._-]{0,63})$/;

export interface PhaseFindInput {
	query: string;
	programme: string | null;
	repo: string | null;
	scope: string | null;
	limit: number;
}

export function parsePhaseFindInput(input: { query?: unknown; programme?: unknown; repo?: unknown; scope?: unknown; limit?: unknown }): ParseOutcome<PhaseFindInput> {
	if (typeof input.query !== "string" || input.query.trim().length < 3 || input.query.trim().length > 500) return { ok: false, problem: "query must be 3 to 500 characters" };
	let programme: string | null = null;
	if (input.programme !== undefined) {
		const lowered = typeof input.programme === "string" ? input.programme.trim().toLowerCase() : "";
		if (!PROGRAMME.test(lowered)) return { ok: false, problem: "programme must be a programme id: lower-case letters, digits, dots, underscores or hyphens" };
		programme = lowered;
	}
	const text = (value: unknown): string | null | undefined => (value === undefined ? null : typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
	const repo = text(input.repo);
	const scope = text(input.scope);
	if (repo === undefined || scope === undefined) return { ok: false, problem: "repo and scope, when given, must be non-empty strings" };
	if (input.limit !== undefined && (typeof input.limit !== "number" || !Number.isSafeInteger(input.limit) || input.limit < 1 || input.limit > FIND_LIMIT_MAX)) return { ok: false, problem: `limit must be 1 to ${FIND_LIMIT_MAX}` };
	return { ok: true, value: { query: input.query.trim(), programme, repo, scope, limit: typeof input.limit === "number" ? input.limit : FIND_LIMIT_DEFAULT } };
}

export type ProgrammeFrom = "subject" | "footer" | "scope" | "graph_id";

export interface Labels {
	programme: string | null;
	programme_from: ProgrammeFrom | null;
	phase: string | null;
	/** Whether this is a phase artefact at all: a promoted board entry or a planning-doc section. */
	artefact: boolean;
}

/** What a memory entry or a derived hit says about its programme and phase. Descriptive only: a writer controls all of it. */
export function labelsOf(item: { subject?: string | undefined; text: string; scope?: string | undefined; graph_id?: string | undefined }): Labels {
	const subject = item.subject?.trim().toLowerCase();
	const planning = subject === undefined ? null : PLANNING_SUBJECT.exec(subject);
	const phase = planning === null ? null : `${planning[1]}#${planning[2]}`;
	const board = subject === undefined ? null : BB_SUBJECT.exec(subject);
	if (board?.[1] !== undefined) return { programme: board[1], programme_from: "subject", phase, artefact: true };
	const footer = FOOTER.exec(item.text);
	if (footer?.[1] !== undefined) return { programme: footer[1].toLowerCase(), programme_from: "footer", phase, artefact: true };
	const fromScope = item.scope?.startsWith("graph:") === true ? item.scope.slice("graph:".length).toLowerCase() : null;
	if (phase !== null) return { programme: fromScope ?? item.graph_id?.toLowerCase() ?? null, programme_from: fromScope !== null ? "scope" : item.graph_id !== undefined ? "graph_id" : null, phase, artefact: true };
	return { programme: null, programme_from: null, phase: null, artefact: false };
}

export interface Card {
	source: "entry" | "recall";
	programme: string | null;
	programme_from: ProgrammeFrom | null;
	phase: string | null;
	subject: string | null;
	kind: string | null;
	scope: string | null;
	repo: string | null;
	ref: string;
	snippet: string;
	score: number | null;
	writer: string | null;
	created: string | null;
	expired: boolean;
	/** True when the writer is the registered owner of the programme's board scope: stronger than a label, still not proof of a close-out. */
	corroborated: boolean;
}

/** The snippet is redacted before it is cut, so a cut cannot leave half a secret the pattern no longer matches. */
export function snippetOf(text: string): string {
	const clean = redact(text);
	return clean.length > SNIPPET_MAX ? `${clean.slice(0, SNIPPET_MAX)}…` : clean;
}

export interface CardSource {
	source: "entry" | "recall";
	id: string;
	subject?: string | undefined;
	kind?: string | undefined;
	text: string;
	scope?: string | undefined;
	repo?: string | undefined;
	graph_id?: string | undefined;
	writer?: string | undefined;
	created?: string | undefined;
	expired?: boolean | undefined;
	score?: number | undefined;
}

/** A card for a phase artefact, or null when the item is not one. `ownerOf` is the registered owner of `graph:<programme>`, when there is one. */
export function cardFrom(item: CardSource, ownerOf: (programme: string) => string | null): Card | null {
	const labels = labelsOf(item);
	if (!labels.artefact) return null;
	return {
		source: item.source,
		programme: labels.programme,
		programme_from: labels.programme_from,
		phase: labels.phase,
		subject: item.subject ?? null,
		kind: item.kind ?? null,
		scope: item.scope ?? null,
		repo: item.repo ?? null,
		ref: item.id,
		snippet: snippetOf(item.text),
		score: item.score ?? null,
		writer: item.writer ?? null,
		created: item.created ?? null,
		expired: item.expired === true,
		corroborated: labels.programme !== null && item.writer !== undefined && ownerOf(labels.programme) === item.writer,
	};
}

/** Entries keep the order the search ranked them in and come first (the governed index), then recalled hits; a repeat of one artefact (an entry and its plane document) keeps the first. Filtered by programme, capped. */
export function rankAndCap(cards: readonly Card[], programme: string | null, limit: number): Card[] {
	const seen = new Set<string>();
	const out: Card[] = [];
	for (const card of [...cards.filter((c) => c.source === "entry"), ...cards.filter((c) => c.source === "recall")]) {
		if (programme !== null && card.programme !== programme) continue;
		const key = `${card.scope ?? ""}|${card.subject ?? card.ref}|${card.snippet.slice(0, 120)}`;
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(card);
		if (out.length >= limit) break;
	}
	return out;
}
