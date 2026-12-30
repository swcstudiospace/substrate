/**
 * The corpus bulk plane on the document index (ADR 0029): the interface the corpus ingest and reconcile write through, kept
 * in the substrate's Postgres instead of LightRAG, so `docs_search` finds what a corpus sync sends.
 *
 * A document's id is its corpus name. The name carries the repository, path and commit its citation is built from, and an
 * id that starts with `corpus:` tells a manifest row this plane wrote from one recorded by another backend (`holds`).
 */
import { createHash } from "node:crypto";
import { CORPUS_DATASET, CORPUS_NAME_PREFIX, parseCorpusDocumentName, sourceUrl } from "@substrate/corpus";
import type { DocsIndex } from "../docs-index/index.ts";
import { pageTitle } from "../docs-index/ingest.ts";
import type { BulkDocumentOutcome, BulkTextDocument, LightragBulkPlane } from "../planes/lightrag-bulk.ts";
import { RECONCILE_MAX_ROWS } from "./reconcile.ts";

export function createDocIndexBulkPlane(index: DocsIndex): LightragBulkPlane {
	const { store } = index;

	async function insert({ name, text: body }: BulkTextDocument): Promise<BulkDocumentOutcome> {
		// Names are built by `corpusDocumentName`, so only a hand-built one fails to parse: `rejected` is that one document's verdict.
		const named = parseCorpusDocumentName(name);
		if (named === null) return { name, status: "failed", reason: "rejected" };
		const url = sourceUrl(named.repo, named.path, named.commit);
		// `undefined` is a failed read, not an absent page: nothing is written yet, so the next sweep sends the document again.
		const held = await store.header(CORPUS_DATASET, url).catch(() => undefined);
		if (held === undefined) return { name, status: "failed", reason: "plane-unavailable" };
		// The id is the corpus name, the same one the manifest row records, so a later delete or lookup finds this page. A moved
		// document has another URL and name: its old row is removed by the ingest's tombstone or superseded delete, by that name.
		const stored = await index.write({
			dataset: CORPUS_DATASET,
			documentId: name,
			sourceUrl: url, // One writer: ingests run one at a time (`ingestCorpus`'s lock) and `put` replaces a page in one transaction, so the version read above is not raced.
			title: pageTitle(body, `${named.repo}:${named.path}`),
			body,
			commit: named.commit ?? null,
			sha256: createHash("sha256").update(body, "utf8").digest("hex"),
			// The store keys a page by (dataset, URL): a document renamed at the same URL (tier or kind) replaces it, as its next version.
			version: (held?.version ?? 0) + 1,
		});
		return stored.ok ? { name, status: "ingested", documentId: stored.documentId } : { name, status: "failed", reason: "plane-unavailable" };
	}

	return {
		holdsDocument: (documentId) => documentId.startsWith(CORPUS_NAME_PREFIX),
		async insertBatch(docs, options = {}) {
			const outcomes: BulkDocumentOutcome[] = [];
			for (const doc of docs) outcomes.push(options.signal?.aborted === true ? { name: doc.name, status: "failed", reason: "timeout" } : await insert(doc));
			return outcomes;
		},
		async deleteDocuments(ids) {
			try {
				await store.remove(ids);
				return { deleted: [...ids], failed: [] };
			} catch {
				// `remove` is one DELETE, so no id was removed: the manifest rows stay as they are and a later sweep retries.
				const failed = ids.map((id) => ({ id, reason: "plane-unavailable" }));
				return { deleted: [], failed };
			}
		},
		async listDocuments() {
			// One query, so the cap is the most rows a reconcile reads. A cut listing is reported `truncated`, and reconcile then
			// judges no row missing (`diffPlane`): a cap below the manifest's size would hide every lost document.
			const limit = RECONCILE_MAX_ROWS;
			try {
				const ids = await store.documentIds(CORPUS_NAME_PREFIX, limit + 1);
				return { ok: true, documents: ids.slice(0, limit).map((id) => ({ id, name: id })), otherDocumentIds: [], truncated: ids.length > limit };
			} catch {
				return { ok: false, reason: "plane-unavailable" };
			}
		},
		async lookupDocument(id) {
			try {
				return (await store.has(id)) ? "present" : "absent";
			} catch {
				return "unknown";
			}
		},
	};
}
