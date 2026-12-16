/**
 * Intent router for the recall fan-out (MF7).
 *
 * `classifyIntent` names what a query asks for from fixed keyword and regex
 * features: no model, no network, the same answer for the same text. The
 * fan-out takes a static source mix for that intent, and each source's share
 * sets how many of its hits the result budget asks for. A source whose share is
 * zero is not called at all.
 *
 * Owns the shared vocabulary: `RecallIntent`, `RecallSourceName` and
 * `RecallSourceMix` are defined only here.
 */

export const RECALL_INTENTS = ["factual", "episodic", "procedural", "causal", "doc", "relational"] as const;
export type RecallIntent = (typeof RECALL_INTENTS)[number];

export const RECALL_SOURCE_NAMES = ["hindsight", "lightrag", "anda", "databend", "greptime"] as const;
export type RecallSourceName = (typeof RECALL_SOURCE_NAMES)[number];

export type RecallSourceMix = Readonly<Record<RecallSourceName, number>>;

/** The result budget a routed search shares out when its caller gives no limit. */
export const DEFAULT_ROUTED_LIMIT = 10;
/** The wait for the source bandit's observed arms. A read that misses it serves the static mix, so the search never waits on the bandit. */
export const BANDIT_READ_MS = 50;

/** The tie-break order when two intents score the same: the earlier one wins. `factual` is the default when nothing matches. */
const PRIORITY: readonly RecallIntent[] = ["causal", "procedural", "doc", "episodic", "relational", "factual"];

const FEATURES: Readonly<Record<Exclude<RecallIntent, "factual">, readonly RegExp[]>> = {
	causal: [/\bwhy\b/i, /\bbecause\b/i, /\bcaus(?:e|es|ed|ing)\b/i, /\broot cause\b/i, /\b(?:led|lead|leads) to\b/i, /\bdue to\b/i, /\b(?:consequence|effect|outcome|impact)s?\b/i, /\breversed\b/i],
	procedural: [
		/\bhow (?:do|does|to|can|should|would|could)\b/i,
		/\bsteps?\b/i,
		/\bprocedure\b/i,
		/\binstructions?\b/i,
		/\bwalk me through\b/i,
		/\bcommand\b/i,
		/\b(?:set ?up|setting up|configure|configuring|install|deploy|rotate|restor(?:e|ing)|recover|enabl(?:e|ing)|bump|add a)\b/i,
		/\bto run\b/i,
	],
	doc: [/\bdoc(?:s|umentation|ument|uments|umented)?\b/i, /\b(?:readme|guide|reference|spec|specification|manual|runbook|changelog)\b/i, /\b(?:section|page)\b/i, /\blook up\b/i, /\bfind the\b/i],
	episodic: [
		/\b(?:yesterday|today|tonight|last night|earlier|previous|ago)\b/i,
		/\blast\b[^?.]*\b(?:run|deploy|session|week|night)\b/i,
		/\bwhen did\b/i,
		/\bdid (?:the|we|it|they|he|she)\b/i,
		/\bwhat (?:did|happened)\b/i,
		/\bhappened\b/i,
		/\b(?:incident|session|events?|said|decided|changed|failed|summari[sz]e)\b/i,
		/\b(?:january|february|march|april|june|july|august|september|october|november|december|\d+(?:st|nd|rd|th))\b/i,
	],
	relational: [
		/\brelat(?:e|es|ed|ion|ionship|ing)\b/i,
		/\bdepends?\b/i,
		/\b(?:connected|connects?|linked|links?|associated|associate)\b/i,
		/\b(?:belongs?|belong to|part of|member of)\b/i,
		/\b(?:imports?|owners?|owns|reviewed)\b/i,
		/\b(?:between|who|every)\b/i,
		/\bwhich (?:services|tools|repos|lanes|modules|tests)\b/i,
	],
};

const FACTUAL: readonly RegExp[] = [
	/\bwhat (?:is|are|was|were)\b/i,
	/\b(?:default|value|version|port|name|number|how many|how much)\b/i,
	/\b(?:where (?:is|are)|which|when (?:was|were)|is (?:the|it|there|this)|are (?:the|there))\b/i,
];

/** The static share of each source per intent. Each row sums to 1; a zero share means that source is not called. */
const MIXES: Readonly<Record<RecallIntent, RecallSourceMix>> = {
	factual: { hindsight: 0.3, lightrag: 0.2, anda: 0.2, databend: 0.2, greptime: 0.1 },
	episodic: { hindsight: 0.5, lightrag: 0, anda: 0.1, databend: 0.1, greptime: 0.3 },
	procedural: { hindsight: 0.1, lightrag: 0.5, anda: 0.2, databend: 0.1, greptime: 0.1 },
	causal: { hindsight: 0.2, lightrag: 0, anda: 0.5, databend: 0.1, greptime: 0.2 },
	doc: { hindsight: 0, lightrag: 0.7, anda: 0.2, databend: 0.1, greptime: 0 },
	relational: { hindsight: 0.25, lightrag: 0.15, anda: 0.25, databend: 0.25, greptime: 0.1 },
};

/** The intent of `query` and a confidence in [0, 1]: the winning intent's share of all matched features. Nothing matched is `factual` at 0. */
export function classifyIntent(query: string): { intent: RecallIntent; confidence: number } {
	const scores = new Map<RecallIntent, number>();
	let total = 0;
	for (const intent of PRIORITY) {
		const patterns = intent === "factual" ? FACTUAL : FEATURES[intent];
		const score = patterns.filter((pattern) => pattern.test(query)).length;
		scores.set(intent, score);
		total += score;
	}
	let best: RecallIntent = "factual";
	let bestScore = 0;
	for (const intent of PRIORITY) {
		const score = scores.get(intent) ?? 0;
		if (score > bestScore) {
			best = intent;
			bestScore = score;
		}
	}
	if (total === 0) return { intent: "factual", confidence: 0 };
	return { intent: best, confidence: Math.round((bestScore / total) * 100) / 100 };
}

/** The fixed source mix for an intent. */
export function staticSourceMix(intent: RecallIntent): RecallSourceMix {
	return MIXES[intent];
}

/**
 * How many hits a source's share asks for out of a result budget of `limit`: zero when the share is zero (the source is not
 * called), otherwise the share of the budget rounded up, and at least one.
 */
export function shareLimit(share: number, limit: number): number {
	if (share <= 0) return 0;
	return Math.max(1, Math.ceil(share * Math.max(1, limit)));
}
