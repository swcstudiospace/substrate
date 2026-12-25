/**
 * The document index (ADR 0029): the docs plane kept in the substrate's own Postgres and embedded by its own embedding
 * service. No language model runs at ingest or at search.
 *
 * It takes pages that have already passed the ingest gates (`docs-ingest.ts`) and answers searches with the same
 * {@link DocsChunk} shape the docs plane serves. Nothing here throws for a store or embedding failure: each is a reason.
 */
import { createHash } from "node:crypto";
import { CORPUS_DATASET, CORPUS_NAME_PREFIX } from "@substrate/corpus";
import { redact } from "../redact.ts";
import type { DocsChunk } from "../planes/docs-wire.ts";
import type { TeiEmbedOptions } from "../planes/tei.ts";
import { chunkMarkdown, MAX_CHUNKS_PER_DOCUMENT } from "./chunk.ts";
import { DOC_INDEX_DIMENSIONS, type DocIndexHeader, type DocIndexQueryVector, type DocIndexStats, type DocIndexStore } from "./store.ts";

/** A question longer than this is cut: the embedding model reads far less, and a longer text query only costs the database. */
export const MAX_QUESTION_CHARS = 2000;
/** The instruction bge-small-en-v1.5 expects in front of a search query (never in front of a passage). */
export const QUERY_INSTRUCTION = "Represent this sentence for searching relevant passages: ";
/** The most chunks one search returns. */
export const DOC_INDEX_SEARCH_LIMIT = 10;
/** How long a search waits for its query vector before it serves the lexical ranking alone. */
export const QUERY_EMBED_TIMEOUT_MS = 1500;
/** How long one request of a page's chunks may take to embed. */
export const PAGE_EMBED_TIMEOUT_MS = 120_000;
/** How long a whole page may take: it holds its dataset's ingest lock, so a slow embedding service must not keep it for hours. */
export const PAGE_WRITE_BUDGET_MS = 10 * 60_000;
/**
 * Chunks embedded per request. Small, so a query waits behind one short request while a backfill runs: on a loaded CPU host a
 * request of 32 long chunks held the embedding service past the query budget.
 */
const EMBED_BATCH = 8;
const REASON_CAP = 200;

/** What the index embeds through; the TEI client and the cached embedding service both fit. */
export interface DocEmbedder {
	embed(texts: readonly string[], options?: TeiEmbedOptions): Promise<{ ok: true; vectors: Float32Array[]; model: string } | { ok: false; reason: string }>;
}

export interface DocsIndexDeps {
	store: DocIndexStore;
	/** Embeds page chunks: uncached, so a backfill does not push query vectors out of the cache. */
	passages: DocEmbedder;
	/** Embeds queries: may be cached. */
	queries: DocEmbedder;
	/** The clock the page budget is measured with, ms; the real one when omitted. */
	now?: () => number;
}

export interface DocIndexPage {
	dataset: string;
	sourceUrl: string;
	title: string;
	/** The sanitized markdown the ingest gates passed. */
	body: string;
	commit: string | null;
	sha256: string;
	version: number;
	/** The id to keep the page under (a corpus page's name); derived from the dataset and URL when omitted. */
	documentId?: string;
}

/** A retrieved chunk with the dataset it was ingested under and its document's own commit. */
export interface DocIndexChunkResult extends DocsChunk {
	dataset: string;
	commit: string | null;
}

export type DocIndexRetrieval = { ok: true; chunks: DocIndexChunkResult[]; lexicalOnly?: string } | { ok: false; reason: string };

export type DocIndexWrite = { ok: true; documentId: string; chunks: number } | { ok: false; reason: string };

export interface DocsIndex {
	header(dataset: string, sourceUrl: string): Promise<DocIndexHeader | null>;
	/** The model the embedding service answers a passage with now, or null when it cannot be asked. */
	passageModel(): Promise<string | null>;
	write(page: DocIndexPage): Promise<DocIndexWrite>;
	retrieve(question: string, datasets: readonly string[], limit?: number): Promise<DocIndexRetrieval>;
	stats(): Promise<DocIndexStats>;
	/** The store behind the index, for the corpus plane's deletes and listings. */
	readonly store: DocIndexStore;
}

/** Stable per page and dataset, so a replacement keeps the page's id. */
export function docIndexDocumentId(dataset: string, sourceUrl: string): string {
	return `idx-${createHash("sha256").update(`${dataset}\0${sourceUrl}`).digest("hex").slice(0, 40)}`;
}

function failureReason(cause: unknown): string {
	return redact(cause instanceof Error ? cause.message : String(cause)).slice(0, REASON_CAP);
}

/** An embed call whose rejection or synchronous throw is a reason like any other failure. */
async function embedded(embedder: DocEmbedder, texts: readonly string[], timeoutMs: number): ReturnType<DocEmbedder["embed"]> {
	try {
		return await embedder.embed(texts, { timeoutMs });
	} catch (cause) {
		return { ok: false, reason: failureReason(cause) };
	}
}

export function createDocsIndex(deps: DocsIndexDeps): DocsIndex {
	const { store } = deps;

	async function write(page: DocIndexPage): Promise<DocIndexWrite> {
		const chunks = chunkMarkdown(page.body);
		// A page with no text is still the newest version of its URL: it replaces the old chunks and stays findable by name.
		if (chunks.length === 0) chunks.push({ headingPath: "", content: page.title });
		if (chunks.length > MAX_CHUNKS_PER_DOCUMENT) return { ok: false, reason: `doc index: page has more than ${MAX_CHUNKS_PER_DOCUMENT} chunks` };
		// A caller's id is what `remove` and `has` act on, so only the corpus plane may choose one, inside its own namespace.
		if (page.documentId !== undefined && !(page.dataset === CORPUS_DATASET && page.documentId.startsWith(CORPUS_NAME_PREFIX))) return { ok: false, reason: "doc index: only a corpus page may name its document id" };
		const documentId = page.documentId ?? docIndexDocumentId(page.dataset, page.sourceUrl);
		const inputs = chunks.map((chunk) => `${page.title}\n${chunk.headingPath}\n\n${chunk.content}`);
		const vectors: Float32Array[] = [];
		let model = "";
		const now = deps.now ?? Date.now;
		const started = now();
		for (let from = 0; from < inputs.length; from += EMBED_BATCH) {
			if (now() - started > PAGE_WRITE_BUDGET_MS) return { ok: false, reason: "doc index: the page took too long to embed" };
			const batch = inputs.slice(from, from + EMBED_BATCH);
			const answered = await embedded(deps.passages, batch, PAGE_EMBED_TIMEOUT_MS);
			if (!answered.ok) return { ok: false, reason: `doc index: embedding ${answered.reason}` };
			if (answered.vectors.length !== batch.length) return { ok: false, reason: "doc index: the embedding service answered a different number of vectors" };
			if (answered.vectors.some((vector) => !vector.every(Number.isFinite))) return { ok: false, reason: "doc index: the embedding service answered a vector that is not finite" };
			if (answered.vectors.some((vector) => vector.length !== DOC_INDEX_DIMENSIONS)) {
				return { ok: false, reason: `doc index: the embedding model is not ${DOC_INDEX_DIMENSIONS} wide` };
			}
			if (model !== "" && answered.model !== model) return { ok: false, reason: "doc index: the embedding model changed during the page" };
			model = answered.model;
			vectors.push(...answered.vectors);
		}
		try {
			await store.put({
				dataset: page.dataset,
				sourceUrl: page.sourceUrl,
				documentId,
				title: page.title,
				commit: page.commit,
				sha256: page.sha256,
				version: page.version,
				model,
				chunks: chunks.map((chunk, index) => ({ ...chunk, embedding: vectors[index] as Float32Array })),
			});
		} catch (cause) {
			return { ok: false, reason: `doc index: ${failureReason(cause)}` };
		}
		return { ok: true, documentId, chunks: chunks.length };
	}

	async function retrieve(asked: string, datasets: readonly string[], limit: number = DOC_INDEX_SEARCH_LIMIT): Promise<DocIndexRetrieval> {
		const question = asked.slice(0, MAX_QUESTION_CHARS);
		let lexicalOnly: string | undefined;
		// Not awaited here: the store ranks by words while the question is embedded, so a slow embedder costs at most its timeout.
		const embedding = embedded(deps.queries, [`${QUERY_INSTRUCTION}${question}`], QUERY_EMBED_TIMEOUT_MS).then((answered): DocIndexQueryVector | null => {
			const first = answered.ok ? answered.vectors[0] : undefined;
			if (answered.ok && first?.length === DOC_INDEX_DIMENSIONS && first.every(Number.isFinite)) return { vector: first, model: answered.model };
			lexicalOnly = answered.ok ? "embedding answer unusable" : `embedding ${answered.reason}`;
			return null;
		});
		try {
			// The embedding is awaited beside the search, so `lexicalOnly` is settled whatever the store read of it.
			const [hits] = await Promise.all([store.search({ question, embedding, datasets, limit }), embedding]);
			return {
				ok: true,
				chunks: hits.map((hit) => ({
					content: hit.content,
					document_name: hit.title,
					document_id: hit.documentId,
					chunk_id: `${hit.documentId}#${hit.ordinal}`,
					heading_path: hit.headingPath,
					source_url: hit.sourceUrl,
					score: hit.score,
					dataset: hit.dataset,
					commit: hit.commit,
				})),
				...(lexicalOnly !== undefined ? { lexicalOnly } : {}),
			};
		} catch (cause) {
			return { ok: false, reason: `doc index: ${failureReason(cause)}` };
		}
	}

	async function passageModel(): Promise<string | null> {
		const answered = await embedded(deps.passages, ["model"], PAGE_EMBED_TIMEOUT_MS);
		return answered.ok ? answered.model : null;
	}

	return { store, header: (dataset, sourceUrl) => store.header(dataset, sourceUrl), passageModel, write, retrieve, stats: () => store.stats() };
}
