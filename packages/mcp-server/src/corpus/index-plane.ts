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
import { BULK_LIST_MAX_PAGES, BULK_LIST_PAGE_SIZE, type BulkDocumentOutcome, type BulkTextDocument, type LightragBulkPlane } from "../planes/lightrag-bulk.ts";

export function createDocIndexBulkPlane(index: DocsIndex): LightragBulkPlane {
	const { store } = index;

	async function insert({ name, text }: BulkTextDocument): Promise<BulkDocumentOutcome> {
		const parsed = parseCorpusDocumentName(name);
		if (parsed === null) return { name, status: "failed", reason: "rejected" };
		const url = sourceUrl(parsed.repo, parsed.path, parsed.commit);
		let version: number;
		try {
			version = ((await store.header(CORPUS_DATASET, url))?.version ?? 0) + 1;
		} catch {
			return { name, status: "failed", reason: "plane-unavailable" };
		}
		const written = await index.write({
			dataset: CORPUS_DATASET,
			documentId: name,
			sourceUrl: url,
			title: pageTitle(text, `${parsed.repo}:${parsed.path}`),
			body: text,
			commit: parsed.commit ?? null,
			sha256: createHash("sha256").update(text, "utf8").digest("hex"),
			version,
		});
		return written.ok ? { name, status: "ingested", documentId: written.documentId } : { name, status: "failed", reason: "plane-unavailable" };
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
				return { deleted: [], failed: ids.map((id) => ({ id, reason: "plane-unavailable" })) };
			}
		},
		async listDocuments() {
			const limit = BULK_LIST_MAX_PAGES * BULK_LIST_PAGE_SIZE;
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
