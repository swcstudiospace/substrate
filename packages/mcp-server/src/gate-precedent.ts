/**
 * Gates as fabric objects (Substrate 40 F30): the HITL decisions already issued and ruled on the HTIL bus, kept as precedent that a future loop consults before it asks again.
 *
 * The bus (`loop-htil-bus.ts`) already records every question and its ruling: an answered question is a decision with an asker, a ruling, a ruler and a time, keyed by the question's shape
 * fingerprint (normalised header, question and option labels). This module turns those rulings into precedent: given a question about to be asked, it finds the answered questions of the same shape
 * (an *exact* match) or of a similar wording (a *similar* match, Jaccard over the content words), and says how settled the matter is.
 *
 * Confidence is deliberately strict. A ruling is `binding` only when the shape is identical, it has been ruled at least twice, every ruling agrees, the latest is recent, and the ruling is
 * one of the options the new question offers; anything weaker is `advisory`. The substrate never answers a question: it says `answer-from-precedent` only for a binding match and the runner
 * decides, and the use of a precedent is itself recorded (`gate.precedent.applied`) so a ruling's reach is auditable.
 *
 * Pure: the rows in, the matches out.
 */
import { envFlag } from "./env-flag.ts";
import { htilShapeFingerprint } from "./loop-htil-bus.ts";

export const PRECEDENT_APPLIED_ACTION = "gate.precedent.applied";
export const PRECEDENT_SESSION_PREFIX = "gate-precedent:";
export const PRECEDENT_MIN_SCORE = 0.6;
export const PRECEDENT_MAX_AGE_DAYS = 180;
export const PRECEDENT_MAX_MATCHES = 5;
export const PRECEDENT_MAX_RULINGS = 5;

/** `SUBSTRATE_GATE_PRECEDENT`: off unless an on spelling (`envFlag`). */
export function gatePrecedentFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

/** One answered question, as the bus stores it. */
export interface PrecedentRow {
	question_id: string;
	fingerprint: string;
	header: string;
	question: string;
	options: ReadonlyArray<{ label: string }>;
	answer: string;
	answered_by: string;
	answered_at: string;
	project: string;
	graph_id: string;
	severity: string;
}

export interface PrecedentQuery {
	header: string;
	question: string;
	options?: ReadonlyArray<{ label: string }> | undefined;
}

const STOP = new Set(["the", "and", "for", "are", "this", "that", "with", "should", "would", "could", "can", "will", "shall", "does", "did", "has", "have", "had", "was", "were", "been", "being", "our", "your", "their", "its", "from", "into", "onto", "about", "which", "what", "when", "where", "who", "whom", "how", "why", "not", "any", "all", "one", "you", "we", "they", "it", "of", "to", "in", "on", "at", "by", "or", "an", "is", "be", "do", "as", "if", "so"]);

/** The content words of a text: lowercase, alphanumeric, at least three characters, no stop words, each cut to a five-character stem so squash, squashed and squashing are one word. */
export function contentWords(text: string): Set<string> {
	return new Set(
		text
			.toLowerCase()
			.split(/[^a-z0-9]+/)
			.filter((word) => word.length >= 3 && !STOP.has(word))
			.map((word) => word.slice(0, 5)),
	);
}

/** Jaccard similarity of two word sets; 0 when either is empty. */
export function jaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
	if (a.size === 0 || b.size === 0) return 0;
	let shared = 0;
	for (const word of a) if (b.has(word)) shared += 1;
	return shared / (a.size + b.size - shared);
}

const norm = (text: string): string => text.trim().toLowerCase().replace(/\s+/g, " ").replace(/[.?!]+$/g, "").trim();

export interface Ruling {
	question_id: string;
	answer: string;
	answered_by: string;
	answered_at: string;
	project: string;
	graph_id: string;
	severity: string;
}

export interface PrecedentMatch {
	kind: "exact" | "similar";
	score: number;
	fingerprint: string;
	header: string;
	question: string;
	/** Rulings of this shape, newest first, at most {@link PRECEDENT_MAX_RULINGS}. */
	rulings: Ruling[];
	count: number;
	/** The most common ruling (ties go to the newest). */
	top_answer: string;
	/** The share of rulings that gave the top answer, from 0 to 1. */
	agreement: number;
	latest_at: string;
	/** Whether the top answer is one of the options the new question offers (always true when it offers none). */
	applicable: boolean;
	confidence: "binding" | "advisory";
}

export interface PrecedentResult {
	matches: PrecedentMatch[];
	/** `answer-from-precedent` only when a binding match exists; the substrate never answers, the runner decides. */
	recommendation: "answer-from-precedent" | "ask";
	best: PrecedentMatch | null;
}

/** Finds the precedent for a question about to be asked. Matches are best first: exact before similar, then by score, agreement, count, recency. */
export function findPrecedents(query: PrecedentQuery, rows: readonly PrecedentRow[], nowMs: number, policy: { minScore?: number; maxAgeDays?: number } = {}): PrecedentResult {
	const minScore = policy.minScore ?? PRECEDENT_MIN_SCORE;
	const maxAgeMs = (policy.maxAgeDays ?? PRECEDENT_MAX_AGE_DAYS) * 86_400_000;
	const fingerprint = htilShapeFingerprint({ header: query.header, question: query.question, options: query.options?.map((option) => ({ label: option.label })) ?? [] });
	const queryWords = contentWords(`${query.header} ${query.question}`);
	const groups = new Map<string, PrecedentRow[]>();
	for (const row of rows) (groups.get(row.fingerprint) ?? groups.set(row.fingerprint, []).get(row.fingerprint))?.push(row);
	const matches: PrecedentMatch[] = [];
	for (const [fp, group] of groups) {
		const sample = group[0] as PrecedentRow;
		const exact = fp === fingerprint;
		const score = exact ? 1 : jaccard(queryWords, contentWords(`${sample.header} ${sample.question}`));
		if (!exact && score < minScore) continue;
		const rulings = [...group].sort((a, b) => b.answered_at.localeCompare(a.answered_at));
		const tally = new Map<string, { count: number; newest: string; answer: string }>();
		for (const ruling of rulings) {
			const key = norm(ruling.answer);
			const seen = tally.get(key);
			if (seen === undefined) tally.set(key, { count: 1, newest: ruling.answered_at, answer: ruling.answer });
			else seen.count += 1;
		}
		const top = [...tally.values()].sort((a, b) => b.count - a.count || b.newest.localeCompare(a.newest))[0] as { count: number; newest: string; answer: string };
		const latest = (rulings[0] as PrecedentRow).answered_at;
		const offered = query.options ?? [];
		const applicable = offered.length === 0 || offered.some((option) => norm(option.label) === norm(top.answer));
		const agreement = top.count / rulings.length;
		const recent = Number.isFinite(Date.parse(latest)) && nowMs - Date.parse(latest) <= maxAgeMs;
		const binding = exact && rulings.length >= 2 && agreement === 1 && recent && applicable;
		matches.push({
			kind: exact ? "exact" : "similar",
			score: Math.round(score * 1000) / 1000,
			fingerprint: fp,
			header: sample.header,
			question: sample.question,
			rulings: rulings.slice(0, PRECEDENT_MAX_RULINGS).map((ruling) => ({ question_id: ruling.question_id, answer: ruling.answer, answered_by: ruling.answered_by, answered_at: ruling.answered_at, project: ruling.project, graph_id: ruling.graph_id, severity: ruling.severity })),
			count: rulings.length,
			top_answer: top.answer,
			agreement: Math.round(agreement * 1000) / 1000,
			latest_at: latest,
			applicable,
			confidence: binding ? "binding" : "advisory",
		});
	}
	matches.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "exact" ? -1 : 1) || b.score - a.score || b.agreement - a.agreement || b.count - a.count || b.latest_at.localeCompare(a.latest_at));
	const kept = matches.slice(0, PRECEDENT_MAX_MATCHES);
	const best = kept.find((match) => match.confidence === "binding") ?? null;
	return { matches: kept, recommendation: best === null ? "ask" : "answer-from-precedent", best };
}
