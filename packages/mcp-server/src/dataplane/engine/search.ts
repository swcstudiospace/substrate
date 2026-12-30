/**
 * Finding a data plane feature by what it is for (ADR 0033). The catalogue is too large to list to an agent, so
 * `dataplane_describe` takes plain words and answers with the few features that match. Lexical and deterministic: no
 * store, no model, no network, and the same question always ranks the same way.
 */

/** How many matches a search answers with when the caller does not say. */
export const DEFAULT_SEARCH_LIMIT = 8;
export const MAX_SEARCH_LIMIT = 25;
export const MAX_SEARCH_CHARS = 256;

/** A whole number of matches from 1 to {@link MAX_SEARCH_LIMIT}; anything that is not a number is the default. */
export function searchLimit(asked: number | undefined): number {
	if (asked === undefined || Number.isNaN(asked)) return DEFAULT_SEARCH_LIMIT;
	return Math.min(MAX_SEARCH_LIMIT, Math.max(1, Math.trunc(asked)));
}

/** What a feature is searched by. The answer's matches are these, unchanged. */
export interface SearchableFeature {
	readonly id: string;
	readonly name: string;
	readonly surface: string;
	readonly problem: string;
	readonly actions: readonly string[];
	readonly queries: readonly string[];
	/** What an agent about to use it would say it wants to do. */
	readonly when?: readonly string[] | undefined;
}

/** Where a word can be found, and what finding it there is worth: the strongest field counts, once. */
const FIELDS: readonly { readonly weight: number; readonly text: (feature: SearchableFeature) => string }[] = [
	{ weight: 6, text: (feature) => feature.name },
	{ weight: 5, text: (feature) => feature.when?.join(" ") ?? "" },
	{ weight: 4, text: (feature) => [...feature.actions, ...feature.queries].join(" ") },
	{ weight: 3, text: (feature) => feature.surface },
	{ weight: 1.5, text: (feature) => feature.problem },
];

/** Words that say nothing about which feature is meant. */
const STOPWORDS: ReadonlySet<string> = new Set(
	"a about after all an and another any are as at be been before but by can cannot could did do does for from get has have how i if in into is it its know make me much my need no not now of on one or our out right same see should so some that the their them then there thing this to up us use want was we what when where which who why will with without would you your".split(" "),
);

/** A feature id as a question may name it, after upper-casing. */
const FEATURE_ID = /\bCF-[A-Z]+-\d+\b/g;

/** What each word shared with one intent phrase adds, on top of the words' own worth. */
const PHRASE_WEIGHT = 6;

/** A shorter word than this matches only itself: a prefix of it would match too much. */
const MIN_PREFIX_CHARS = 4;
/** What a word found only as the start of a longer one is worth, against the whole word. */
const PREFIX_SHARE = 0.5;

/** Enough stemming that "leases", "leasing" and "lease" meet. Question and catalogue go through the same one. */
function stem(word: string): string {
	let stemmed = word;
	if (stemmed.length > 4 && stemmed.endsWith("ies")) stemmed = `${stemmed.slice(0, -3)}y`;
	else if (stemmed.length > 5 && stemmed.endsWith("ing")) stemmed = stemmed.slice(0, -3);
	else if (stemmed.length > 4 && stemmed.endsWith("ed")) stemmed = stemmed.slice(0, -2);
	else if (stemmed.length > 3 && stemmed.endsWith("s") && !stemmed.endsWith("ss")) stemmed = stemmed.slice(0, -1);
	if (stemmed.length > 3 && stemmed.endsWith("e")) stemmed = stemmed.slice(0, -1);
	// "running" and "run": a consonant doubled before the suffix is dropped again.
	const last = stemmed.at(-1);
	if (stemmed.length > 3 && last !== undefined && last === stemmed.at(-2) && !"aeiouls".includes(last)) stemmed = stemmed.slice(0, -1);
	return stemmed;
}

/** camelCase, snake_case and kebab-case are split. */
function wordsOf(text: string): string[] {
	return text
		.replace(/([a-z0-9])([A-Z])/g, "$1 $2")
		.toLowerCase()
		.split(/[^a-z0-9]+/)
		.filter((word) => word !== "");
}

/** The searchable words of a text: split, stopwords dropped, the rest stemmed. */
export function searchTerms(text: string): string[] {
	return [...new Set(wordsOf(text).filter((word) => word.length > 1 && !STOPWORDS.has(word)).map(stem))];
}

/**
 * Neighbouring words written as one, so "roll back" finds "rollback". A pair never starts with a stopword or a single
 * letter ("a lease" is not "alease"); it may end in one, as "fan out" does.
 */
function joinedTerms(text: string): string[] {
	const words = wordsOf(text);
	const joined: string[] = [];
	for (const [at, second] of words.slice(1).entries()) {
		const first = words[at];
		if (first !== undefined && first.length > 1 && !STOPWORDS.has(first)) joined.push(stem(`${first}${second}`));
	}
	return [...new Set(joined)];
}

interface Indexed<F> {
	readonly feature: F;
	/** Each word of the feature, with the weight of the strongest field holding it. */
	readonly words: ReadonlyMap<string, number>;
	/** The words of each intent phrase, apart. */
	readonly phrases: readonly ReadonlySet<string>[];
}

export interface SearchIndex<F extends SearchableFeature> {
	/**
	 * The features matching `text`, best first; `among` narrows what is ranked. A feature id in the text puts that feature
	 * first. `matched` counts every feature that matched, not only those returned. `share` scales a feature's score.
	 */
	search(text: string, limit: number, among?: (feature: F) => boolean, share?: (feature: F) => number): { readonly matched: number; readonly features: readonly F[] };
}

export function createSearchIndex<F extends SearchableFeature>(features: readonly F[]): SearchIndex<F> {
	const indexed: Indexed<F>[] = features.map((feature) => {
		const words = new Map<string, number>();
		for (const { weight, text } of FIELDS) {
			for (const word of searchTerms(text(feature))) {
				if ((words.get(word) ?? 0) < weight) words.set(word, weight);
			}
		}
		return { feature, words, phrases: (feature.when ?? []).map((phrase) => new Set(searchTerms(phrase))) };
	});
	const frequency = new Map<string, number>();
	for (const { words } of indexed) for (const word of words.keys()) frequency.set(word, (frequency.get(word) ?? 0) + 1);
	// A word few features use says more about which one is meant than a word most of them use.
	const rarity = (word: string): number => Math.log(1 + indexed.length / (frequency.get(word) ?? 1));

	const worth = (words: ReadonlyMap<string, number>, term: string): number => {
		const exact = words.get(term);
		if (exact !== undefined) return exact * rarity(term);
		if (term.length < MIN_PREFIX_CHARS) return 0;
		let best = 0;
		for (const [word, weight] of words) if (word.startsWith(term)) best = Math.max(best, weight * rarity(word) * PREFIX_SHARE);
		return best;
	};

	/** The best single intent phrase: two shared words, or the whole of a one-word question. */
	const phraseWorth = (phrases: Indexed<F>["phrases"], terms: readonly string[]): number => {
		let best = 0;
		for (const phrase of phrases) {
			let shared = 0;
			let total = 0;
			for (const term of terms) {
				if (!phrase.has(term)) continue;
				shared += 1;
				total += rarity(term);
			}
			if (shared >= Math.min(2, terms.length)) best = Math.max(best, total * PHRASE_WEIGHT * (shared / terms.length));
		}
		return best;
	};

	return {
		search(text, limit, among, share) {
			const terms = searchTerms(text);
			const joined = joinedTerms(text).filter((term) => !terms.includes(term));
			const named = new Set(text.toUpperCase().match(FEATURE_ID));
			const ranked: { readonly feature: F; readonly score: number }[] = [];
			for (const { feature, words, phrases } of indexed) {
				if (among !== undefined && !among(feature)) continue;
				let total = 0;
				let found = 0;
				for (const term of terms) {
					const value = worth(words, term);
					if (value > 0) found += 1;
					total += value;
				}
				// Matching more of the question beats matching one word of it strongly.
				let score = found === 0 ? 0 : total * (found / terms.length);
				// A compound written apart adds to a match and is never expected: it counts in no share of the question.
				for (const term of joined) {
					const exact = words.get(term);
					if (exact !== undefined) score += exact * rarity(term);
				}
				if (score > 0) score = (score + phraseWorth(phrases, terms)) * (share?.(feature) ?? 1);
				if (named.has(feature.id)) score = Number.MAX_SAFE_INTEGER;
				if (score > 0) ranked.push({ feature, score });
			}
			ranked.sort((a, b) => b.score - a.score || a.feature.id.localeCompare(b.feature.id));
			return { matched: ranked.length, features: ranked.slice(0, limit).map((entry) => entry.feature) };
		},
	};
}
