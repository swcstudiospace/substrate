/**
 * The offline docs-eval harness's server tier (v1.7 phase 70): the golden questions asked of the real `Substrate.searchDocs`
 * over a fake LightRAG plane that serves a fixture corpus.
 *
 * `scripts/docs-eval.ts` holds the fixtures, the scorer and the CLI; this module holds the part that must live inside
 * `mcp-server`, because the store lock (`store-lock.test.ts`) lets no file outside this package import the search code or a
 * plane client. `docs-golden.ts` splits the work the same way for the lightrag golden harness.
 *
 * What it exercises, and what it does not. The fake plane plays the retrieval backend: it answers `POST /query` with the
 * fixture documents that share words with the question (lexical BM25, `createLexicalIndex`), up to {@link SERVER_EVAL_CANDIDATES}
 * of them, and it sends them **worst first**, so the order the caller sees is the order the server produced. Everything after
 * the plane is production code on the path `docs_search` takes for the corpus dataset: the plane client's parsing of the answer,
 * the citation of each chunk (a corpus document name becomes its `corpus://` URL), the sort by score, the cap of ten and the
 * reduction of the answer to one key per document (`ranksFromSearchReply`, the reader the live run uses). A change to any of
 * those moves the scores. It does not measure embeddings, and it does not test the plane's own ranking.
 *
 * The plane keeps one copy of a page: a document uploaded again under another name with the same text is answered under the
 * first name (`duplicate-content` in `corpus/testkit.ts`), so the fake serves the smallest key of each group of identical
 * documents. `searchDocs` itself holds no de-duplication step in this tree; the probe in `scripts/docs-eval.ts` will catch the
 * day it starts to answer two copies of one page, or the wrong one.
 */
import { createHash } from "node:crypto";
import {
	LIVE_DEFAULT_DATASET,
	corpusDocumentName,
	createLexicalIndex,
	documentKey,
	documentKeyOfUrl,
	isRecord,
	ranksFromSearchReply,
	type EvalDocument,
	type LexicalIndex,
	type Rerank,
} from "@substrate/corpus";
import { loadConfig } from "./config.ts";
import { searchDocs } from "./docs-search.ts";
import type { DerivedMemoryHit } from "./memory-recall.ts";
import type { FetchLike } from "./planes/lightrag.ts";
import { Substrate } from "./service.ts";
import { DEFAULT_TANDEM_OPTIONS, type TandemOptions } from "./tandem-recall.ts";
/** The most candidates the fake plane returns for a question. Above the server's cap of ten, so the cap is the server's. */
export const SERVER_EVAL_CANDIDATES = 30;

/** A reserved example host (RFC 2606): the fake plane is never dialled. */
const EVAL_PLANE_URL = "http://lightrag.example.test";

export interface ServerEvalOptions {
	/** The plane's own ranking step, applied to the collapsed hits before they are scored and sent. The artificial regressions of the tests plug in here. */
	rerank?: Rerank | undefined;
	/**
	 * Which retrieval source answers the golden set (phase 94 H1). The default `lightrag` is the frozen path: the
	 * production `Substrate.searchDocs` over the fake plane, scored exactly as before. `hindsight` unconfigures the
	 * LightRAG plane so the production fallback serves the Hindsight leg alone; `dual` serves the plane with the
	 * production tandem merge on. Both legs stand in with the same lexical index over the same documents, so the
	 * comparison isolates source coverage and merge behavior, never embedding quality (which the offline tier never
	 * measured). Production code is untouched; only this harness file learns the modes.
	 */
	source?: EvalSource | undefined;
	/** The Hindsight bank name the `hindsight` and `dual` legs recall as. Citations map back through it. */
	hindsightBank?: string | undefined;
	/** The tandem merge `dual` runs under. The production default when omitted. */
	tandem?: TandemOptions | undefined;
}

/** Which retrieval source answers the golden set: the LightRAG plane alone, the Hindsight leg alone, or both merged. */
export type EvalSource = "lightrag" | "hindsight" | "dual";

/** The Hindsight bank name the harness legs recall as. */
export const EVAL_HINDSIGHT_BANK = "hindsight-eval";

/**
 * The server's answer to a question as rank slots, best first (`null` for a result that is no corpus document). A question the plane could not answer (no document shares a
 * word with it, or the server degraded) answers nothing: a miss for the scorer, never an exception.
 */
export type ServerEvalSearch = (question: string) => Promise<(string | null)[]>;

export function createServerEvalSearch(docs: readonly EvalDocument[], options: ServerEvalOptions = {}): ServerEvalSearch {
	const byKey = new Map(docs.map((doc) => [documentKey(doc.repo, doc.path), doc]));
	const keys = new Set(byKey.keys());
	const index = createLexicalIndex(docs.map((doc) => ({ key: documentKey(doc.repo, doc.path), text: doc.text })));
	const source = options.source ?? "lightrag";
	if (source === "lightrag") return lightragSearch(byKey, index, options.rerank);
	return sourceSearch(byKey, keys, index, source, options);
}

function lightragSearch(
	byKey: ReadonlyMap<string, EvalDocument>,
	index: LexicalIndex,
	rerank: Rerank | undefined,
): ServerEvalSearch {
	const lightragFetch = planeFetch(byKey, index, rerank);
	const substrate = new Substrate(loadConfig({ LIGHTRAG_URL: EVAL_PLANE_URL, SUBSTRATE_DOCS_BACKEND: "lightrag" }), { index: null, greptime: null, lightragFetch });
	return async (question) => {
		const answer = ranksFromSearchReply(await substrate.searchDocs({ question, datasets: [LIVE_DEFAULT_DATASET] }, "omp"));
		return answer.kind === "ranked" ? answer.keys : [];
	};
}

/** The fake LightRAG plane over the fixture corpus, as a fetch. Exported so spot-checks can ask the production search through the same plane the harness measures. */
export function planeFetch(byKey: ReadonlyMap<string, EvalDocument>, index: LexicalIndex, rerank: Rerank | undefined): FetchLike {
	return async (input, init) => {
		const url = new URL(String(input));
		if (init?.method !== "POST" || url.pathname !== "/query") return Response.json({ detail: "no route" }, { status: 404 });
		const body: unknown = JSON.parse(String(init.body));
		const question = isRecord(body) && typeof body.query === "string" ? body.query : "";
		const hits = index.search(question, { limit: SERVER_EVAL_CANDIDATES, rerank });
		// The score follows the plane's own order, so a re-ranking step that reorders the hits reorders what the server answers.
		const chunks = hits.flatMap((hit, position) => {
			const doc = byKey.get(hit.key);
			if (doc === undefined) return [];
			const sha256 = createHash("sha256").update(doc.text, "utf8").digest("hex");
			return [{ content: doc.text, file_path: corpusDocumentName(doc.repo, doc.path, sha256), chunk_id: `eval:${position}`, score: (hits.length - position) / hits.length }];
		});
		return Response.json({ status: "success", data: { chunks: chunks.reverse() } });
	};
}

/**
 * The `hindsight` and `dual` legs: the same lexical index as the plane, handed to the production search as Hindsight
 * recall with the corpus key as the memory's document id. Retrieval quality is identical to the plane's by construction;
 * what differs is the production path taken (fallback vs tandem merge) and its citations.
 */
function hindsightLeg(
	byKey: ReadonlyMap<string, EvalDocument>,
	keys: ReadonlySet<string>,
	index: LexicalIndex,
	rerank: Rerank | undefined,
	bank: string,
): (question: string) => Promise<readonly DerivedMemoryHit[]> {
	return async (question) => {
		const hits = index.search(question, { limit: SERVER_EVAL_CANDIDATES, rerank });
		return hits.flatMap((hit) => {
			const doc = byKey.get(hit.key);
			if (doc === undefined || !keys.has(hit.key)) return [];
			return [{ bank, id: hit.key, document_id: hit.key, text: doc.text, derived: true as const, tags: [], score: hit.score }];
		});
	};
}

/**
 * Rank slots from a production reply, mapping the harness-seeded Hindsight citations (`hindsight:<bank>/<repo:path>`,
 * whose document id is the corpus key) back to corpus keys. Corpus URLs use the shared reader, so a LightRAG-only reply
 * scores exactly as `ranksFromSearchReply` scores it; only Hindsight citations and degraded fallback replies (which the
 * Hindsight-only mode answers by production design) add coverage. A citation naming no fixture key still takes its slot.
 */
export function evalRanksFromReply(body: unknown, keys: ReadonlySet<string>): (string | null)[] {
	if (!isRecord(body) || !Array.isArray(body.chunks)) return [];
	const out: (string | null)[] = [];
	const seen = new Set<string>();
	for (const chunk of body.chunks) {
		const url = isRecord(chunk) && typeof chunk.source_url === "string" ? chunk.source_url : null;
		const key = url === null ? null : evalKeyOfUrl(url, keys);
		if (key === null) out.push(null);
		else if (!seen.has(key)) {
			seen.add(key);
			out.push(key);
		}
	}
	return out;
}

/** A corpus URL's key, or a harness-seeded Hindsight citation's key when it names a fixture document. */
export function evalKeyOfUrl(url: string, keys: ReadonlySet<string>): string | null {
	const corpus = documentKeyOfUrl(url);
	if (corpus !== null) return corpus;
	if (!url.startsWith("hindsight:")) return null;
	const slash = url.indexOf("/", "hindsight:".length);
	if (slash === -1) return null;
	const candidate = url.slice(slash + 1);
	return keys.has(candidate) ? candidate : null;
}

function sourceSearch(
	byKey: ReadonlyMap<string, EvalDocument>,
	keys: ReadonlySet<string>,
	index: LexicalIndex,
	source: EvalSource,
	options: ServerEvalOptions,
): ServerEvalSearch {
	const bank = options.hindsightBank ?? EVAL_HINDSIGHT_BANK;
	const lightragFetch = planeFetch(byKey, index, options.rerank);
	const lightragHindsight = hindsightLeg(byKey, keys, index, options.rerank, bank);
	return async (question) => {
		const reply = await searchDocs(
			{
				config: { url: EVAL_PLANE_URL, apiKey: "eval" },
				backend: "lightrag",
				lightragConfig: source === "hindsight" ? null : loadConfig({ LIGHTRAG_URL: EVAL_PLANE_URL }).lightrag,
				lightragFetch,
				lightragDatasets: {
					list: async () => ({ ok: true as const, datasets: [{ id: LIVE_DEFAULT_DATASET, name: LIVE_DEFAULT_DATASET }] }),
					invalidate: () => undefined,
				},
				datasetNames: [LIVE_DEFAULT_DATASET],
				pins: {},
				emit: async () => undefined,
				surface: "omp",
				sessionId: "docs-eval",
				lightragHindsight,
				...(source === "dual" ? { tandem: options.tandem ?? { ...DEFAULT_TANDEM_OPTIONS } } : {}),
			},
			question,
		);
		return evalRanksFromReply(reply, keys);
	};
}
