/**
 * The write path of `docs_ingest` on the document index (ADR 0029). `docs-ingest.ts` has already run the gates and holds the
 * dataset's lock; this writes each passed page and keeps its ingest record, in the outcome shape the LightRAG path answers.
 *
 * The index's own header is the truth for "unchanged" and for `expected_version`: it lives beside the chunks, so it cannot
 * disagree with what a search returns. A page is replaced whole, so no superseded copy remains and nothing is left to prune.
 * A page embedded with another model than the one now serving is not "unchanged": its vectors are not searched.
 */
import type { IngestDeps, IngestOutcome, IngestPage, IngestPageResult, IngestRecord } from "../docs-ingest.ts";
import { datasetIdentity } from "../dataset-identity.ts";
import { planningScrapeStateForOutcome } from "../docs-planning-pages.ts";
import { redact } from "../redact.ts";
import { chunkMarkdown } from "./chunk.ts";
import { docIndexDocumentId, type DocsIndex } from "./index.ts";

/** The key prefix of a document-index ingest record, so it never stands in for a LightRAG upload of the same page. */
export const INDEX_RECORD_PREFIX = "index::";

interface PreparedPage {
	page: IngestPage;
	sourceUrl: string;
	body: string;
	sha: string;
}

interface SavedRecord {
	sha: string;
	version: number;
	document_id: string;
	/** The model of the stored vectors; null for a page this call wrote. */
	model: string | null;
}

export interface DocIndexIngest {
	prepared: readonly PreparedPage[];
	strippedImages: number;
	seen: Map<string, IngestRecord>;
	/** Refuses the whole call, with nothing written. */
	refuse(reason: string, extra?: Record<string, unknown>): Promise<IngestOutcome>;
	/** The first page whose `expected_version` the saved record does not satisfy. */
	conflict(keyOf: (sourceUrl: string) => string, savedOf: (sourceUrl: string) => IngestRecord | undefined): { page: string; stale: object } | undefined;
}

/** The page's own title: its path, and its first heading as the chunker reads it (never a comment in front matter or a fence). */
export function pageTitle(body: string, path: string): string {
	const heading = chunkMarkdown(body).find((chunk) => chunk.headingPath !== "")?.headingPath.split(" > ")[0];
	return heading === undefined ? path : `${path}: ${heading}`.slice(0, 200);
}

/**
 * The configured dataset a call names: `name`, or `owner/name` only when that is the dataset's own identity, so one
 * repository's owner prefix cannot be used to write another's pages.
 */
export function namedDataset(value: string): string | null {
	const slash = value.indexOf("/");
	if (slash < 0) return value;
	const name = value.slice(slash + 1);
	return datasetIdentity(name) === value ? name : null;
}

export async function ingestIntoDocIndex(deps: IngestDeps, index: DocsIndex, input: { dataset: string; commit?: string }, sessionId: string, shared: DocIndexIngest): Promise<IngestOutcome> {
	if (deps.surface === null) return shared.refuse("unauthenticated");
	// The gate is the configured set, as on the LightRAG path; `owner/name` names the dataset `name`.
	const dataset = namedDataset(input.dataset);
	if (dataset === null || !deps.knownDatasets.includes(dataset)) return shared.refuse("unknown-dataset");
	const datasetId = datasetIdentity(dataset);
	const keyOf = (sourceUrl: string): string => `${INDEX_RECORD_PREFIX}${datasetId}::${sourceUrl}`;

	const saved = new Map<string, SavedRecord>();
	try {
		for (const { sourceUrl } of shared.prepared) {
			const header = await index.header(dataset, sourceUrl);
			if (header !== null) saved.set(sourceUrl, { sha: header.sha256, version: header.version, document_id: header.documentId, model: header.model });
		}
	} catch (cause) {
		return shared.refuse(`doc index unreachable: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`);
	}
	const savedRecord = (sourceUrl: string): IngestRecord | undefined => {
		const held = saved.get(sourceUrl);
		return held === undefined ? undefined : { sha: held.sha, version: held.version, document_id: held.document_id, dataset_id: datasetId, source_url: sourceUrl };
	};
	const conflict = shared.conflict(keyOf, savedRecord);
	if (conflict !== undefined) return shared.refuse("version.stale", { page: conflict.page, ...conflict.stale });

	const results: IngestPageResult[] = [];
	let failed = 0;
	// Asked once, and only when a page's text has not changed. A service that cannot say leaves the page as it is.
	let serving: Promise<string | null> | undefined;
	const sameModel = async (stored: string | null): Promise<boolean> => {
		if (stored === null) return true;
		serving ??= index.passageModel();
		const current = await serving;
		return current === null || current === stored;
	};
	// The version plan assumed every planned write landed: after a failure, later pages of the same URL are not written.
	const failedUrls = new Set<string>();
	for (const { page, sourceUrl, body, sha } of shared.prepared) {
		const fail = (reason: string): void => {
			failed += 1;
			failedUrls.add(sourceUrl);
			results.push({ path: page.path, source_url: sourceUrl, status: "failed", document_id: "", content_sha256: sha, error: redact(reason).slice(0, 200) });
		};
		if (failedUrls.has(sourceUrl)) {
			fail("an earlier page of this source URL failed in this call, so this page was not written");
			continue;
		}
		const prior = saved.get(sourceUrl);
		const documentId = docIndexDocumentId(dataset, sourceUrl);
		const record = (version: number): IngestRecord => ({ sha, dataset_id: datasetId, source_url: sourceUrl, document_id: documentId, version, ...(input.commit !== undefined ? { commit: input.commit } : {}) });
		if (prior !== undefined && prior.sha === sha && (await sameModel(prior.model))) {
			// The record may be missing after a lost state file: put it back so provenance and freshness see the page.
			if (!shared.seen.has(keyOf(sourceUrl))) shared.seen.set(keyOf(sourceUrl), record(prior.version));
			results.push({ path: page.path, source_url: sourceUrl, status: "unchanged", document_id: prior.document_id, content_sha256: sha });
			continue;
		}
		const version = (prior?.version ?? 0) + 1;
		const written = await index.write({ dataset, sourceUrl, title: pageTitle(body, page.path), body, commit: input.commit ?? null, sha256: sha, version });
		if (!written.ok) {
			fail(written.reason);
			continue;
		}
		saved.set(sourceUrl, { sha, version, document_id: documentId, model: null });
		shared.seen.set(keyOf(sourceUrl), record(version));
		results.push({ path: page.path, source_url: sourceUrl, status: prior === undefined ? "ingested" : "replaced", document_id: documentId, content_sha256: sha });
	}

	if (results.length > 0 && failed >= results.length) {
		const first = results[0] as IngestPageResult;
		return shared.refuse(first.error ?? "doc index ingest failed", { page: first.path, changed: false });
	}
	const changed = results.some((result) => result.status === "ingested" || result.status === "replaced");
	await deps.emit({
		surface: deps.surface,
		kind: "note",
		summary: `docs ingest ${changed ? "stored" : "skipped"} ${results.length} page(s) into ${dataset}${failed > 0 ? ` (${failed} failed)` : ""}`,
		session_id: sessionId,
		payload: {
			action: "docs.ingest",
			backend: "index",
			dataset_id: datasetId,
			source_urls: results.map((result) => result.source_url),
			stripped_images: shared.strippedImages,
			scrape_state: planningScrapeStateForOutcome(results.length, failed),
			...(failed > 0 ? { partial: true, failed_pages: results.filter((result) => result.status === "failed").map((result) => result.path) } : {}),
		},
	});
	return { ok: true, results, stripped_images: shared.strippedImages, changed, ...(failed > 0 ? { partial: true } : {}) };
}
