/**
 * LightRAG as a graph side-channel (ADR 0035): the entities and relations that bear on a question, read beside the docs
 * backend and never in place of it.
 *
 * The read is `POST /query/data` with both keyword lists supplied, which skips LightRAG's LLM keyword extraction
 * (`operate.py get_keywords_from_query`), with re-ranking off: no language model runs on the read path. Only names,
 * relation keywords and sources are returned; graph chunk text and descriptions are dropped, so citations stay the docs
 * backend's. Nothing here throws: a failure is `degraded` on an empty context.
 */
import type { LightragConfig } from "../config.ts";
import { redact } from "../redact.ts";
import { lightragCall, type FetchLike } from "./lightrag.ts";

export interface GraphEntity {
	name: string;
	type: string;
	sources: string[];
}

export interface GraphRelation {
	from: string;
	to: string;
	keywords: string;
	sources: string[];
}

/** What `docs_search {graph: true}` carries as `graph_context`. */
export interface GraphContext {
	entities: GraphEntity[];
	relations: GraphRelation[];
	degraded?: string;
}

export const GRAPH_MAX_ENTITIES = 8;
export const GRAPH_MAX_RELATIONS = 12;
export const GRAPH_TIMEOUT_MS = 2000;
/** The most a memory search waits for its graph `related` lines. */
export const RELATED_TIMEOUT_MS = 1500;
/** The most `related` lines one memory search carries, and the bytes they may sum to. */
export const RELATED_MAX_LINES = 6;
export const RELATED_MAX_BYTES = 1200;

const MAX_SOURCES = 4;
const MAX_QUESTION_CHARS = 300;
const MAX_LOW_KEYWORDS = 8;
/** How far into a long question keywords are looked for. */
const KEYWORD_SCAN_CHARS = 2000;

const STOPWORDS: Record<string, true> = Object.fromEntries(
	"about after all also and any are because been before being between but can could did does doing for from had has have how into its just may might more most must not now off one only other our out over should some such than that the their them then there these they this those too under use used uses very was were what when where which while who whom why will with would you your"
		.split(" ")
		.map((word) => [word, true] as const),
);

const PHRASE = /["`]([^"`\n]{2,80})["`]/g;
const TOKEN = /[\p{L}\p{N}_][\p{L}\p{N}_./-]*/gu;
/** A path, a file name, `SNAKE_CASE`, `CamelCase`, a hyphenated name or letters with digits. */
const IDENTIFIER = /[_./-]|\p{Ll}\p{Lu}|\p{L}\p{N}|\p{N}\p{L}/u;

/**
 * The deterministic keywords of a question: `hl` is the question itself, `ll` its quoted phrases, then identifiers, then
 * other words. Both are non-empty for a non-blank question, because LightRAG asks its LLM for keywords when either is.
 */
export function graphKeywords(question: string): { hl: string[]; ll: string[] } {
	const text = question.trim();
	const head = text.length <= MAX_QUESTION_CHARS ? text : Array.from(text.slice(0, MAX_QUESTION_CHARS * 2)).slice(0, MAX_QUESTION_CHARS).join("");
	const scanned = text.slice(0, KEYWORD_SCAN_CHARS);
	const ll: string[] = [];
	const seen: Record<string, true> = Object.create(null) as Record<string, true>;
	const add = (keyword: string): void => {
		const key = keyword.toLowerCase();
		if (ll.length >= MAX_LOW_KEYWORDS || seen[key] === true) return;
		seen[key] = true;
		ll.push(keyword);
	};
	for (const match of scanned.matchAll(PHRASE)) add((match[1] ?? "").trim());
	const words = (scanned.match(TOKEN) ?? []).map((token) => token.replace(/[./-]+$/, ""));
	for (const word of words) if (word.length >= 3 && IDENTIFIER.test(word)) add(word);
	for (const word of words) if (word.length >= 3 && STOPWORDS[word.toLowerCase()] !== true) add(word);
	if (ll.length === 0 && head !== "") ll.push(head);
	return { hl: head === "" ? [] : [head], ll };
}

/** The plane name of a fed page: `graph:<dataset>:<source url>@<sha12>`, both parts percent-encoded. */
export function graphFileSource(dataset: string, sourceUrl: string, sha256: string): string {
	return `graph:${encodeURIComponent(dataset)}:${encodeURIComponent(sourceUrl)}@${sha256.slice(0, 12)}`;
}

/** The dataset and source URL a `graph:` name carries, or null for any other name. */
function parseGraphSource(source: string): { dataset: string; sourceUrl: string } | null {
	const match = /^graph:([^:]*):(.*)@[0-9a-f]{1,64}$/.exec(source);
	if (match === null) return null;
	try {
		return { dataset: decodeURIComponent(match[1] ?? ""), sourceUrl: decodeURIComponent(match[2] ?? "") };
	} catch {
		return null;
	}
}

/** The dataset a graph source belongs to; null for a legacy name that says none. */
export function graphSourceDataset(source: string): string | null {
	if (source.startsWith("corpus:")) return "corpus";
	return parseGraphSource(source)?.dataset ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textOf(value: unknown): string {
	return typeof value === "string" ? redact(value).slice(0, 200) : "";
}

function sourcesOf(filePath: unknown, datasets: readonly string[] | undefined): string[] {
	if (typeof filePath !== "string") return [];
	const sources: string[] = [];
	for (const raw of filePath.split("<SEP>")) {
		if (sources.length >= MAX_SOURCES) break;
		const source = raw.trim();
		if (source === "") continue;
		if (datasets !== undefined) {
			const dataset = graphSourceDataset(source);
			if (dataset === null || !datasets.includes(dataset)) continue;
		}
		const shown = redact(source);
		if (!sources.includes(shown)) sources.push(shown);
	}
	return sources;
}

/**
 * The context in a `/query/data` answer body, or null when the body is not one. With `datasets`, only sources of those
 * datasets remain, and an entity or relation left with none is dropped.
 */
export function parseGraphContext(body: unknown, datasets?: readonly string[]): GraphContext | null {
	const data = isRecord(body) ? body.data : undefined;
	if (!isRecord(data) || !Array.isArray(data.entities) || !Array.isArray(data.relationships)) return null;
	const entities: GraphEntity[] = [];
	for (const entry of data.entities as unknown[]) {
		if (entities.length >= GRAPH_MAX_ENTITIES) break;
		if (!isRecord(entry)) continue;
		const name = textOf(entry.entity_name);
		const sources = sourcesOf(entry.file_path, datasets);
		if (name === "" || (datasets !== undefined && sources.length === 0)) continue;
		entities.push({ name, type: textOf(entry.entity_type), sources });
	}
	const relations: GraphRelation[] = [];
	for (const entry of data.relationships as unknown[]) {
		if (relations.length >= GRAPH_MAX_RELATIONS) break;
		if (!isRecord(entry)) continue;
		const from = textOf(entry.src_id);
		const to = textOf(entry.tgt_id);
		const sources = sourcesOf(entry.file_path, datasets);
		if (from === "" || to === "" || (datasets !== undefined && sources.length === 0)) continue;
		relations.push({ from, to, keywords: textOf(entry.keywords), sources });
	}
	return { entities, relations };
}

const empty = (degraded?: string): GraphContext => ({ entities: [], relations: [], ...(degraded === undefined ? {} : { degraded }) });

/** The graph around a question. A blank question asks nothing; every failure is `degraded`. */
export async function graphContext(
	config: LightragConfig,
	question: string,
	fetchImpl: FetchLike = fetch,
	options: { timeoutMs?: number; datasets?: readonly string[] } = {},
): Promise<GraphContext> {
	const { hl, ll } = graphKeywords(question);
	const query = hl[0];
	if (query === undefined) return empty();
	const answered = await lightragCall(config, fetchImpl, "/query/data", {
		method: "POST",
		json: true,
		body: JSON.stringify({ query, mode: "hybrid", hl_keywords: hl, ll_keywords: ll, top_k: 8, chunk_top_k: 1, enable_rerank: false, only_need_context: true }),
		timeoutMs: options.timeoutMs ?? GRAPH_TIMEOUT_MS,
	});
	if (!answered.ok) return empty(answered.reason);
	return parseGraphContext(answered.body, options.datasets) ?? empty("lightrag: unexpected response shape");
}

/** `A —keywords→ B (source)` lines, at most {@link RELATED_MAX_LINES} of them within {@link RELATED_MAX_BYTES}. */
export function relatedLines(context: GraphContext): string[] {
	const lines: string[] = [];
	let bytes = 0;
	for (const relation of context.relations) {
		if (lines.length >= RELATED_MAX_LINES) break;
		const first = relation.sources[0];
		const label = first === undefined ? undefined : (parseGraphSource(first)?.sourceUrl ?? first);
		const line = `${relation.from} —${relation.keywords}→ ${relation.to}${label === undefined ? "" : ` (${label})`}`;
		const size = Buffer.byteLength(line);
		if (bytes + size > RELATED_MAX_BYTES) continue;
		bytes += size;
		lines.push(line);
	}
	return lines;
}
