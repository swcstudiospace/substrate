<!-- openwiki:v1 {"module":"packages/mcp-server/src/docs-index","sourcesHash":"8e6d52e8ad19dbbe00caae2f1fe683293f355888be9e8868ee84f4b5e329d151","sourceSha":"a20810ac2abc4721bb9a1fc55bf84c72b81a6de9","sources":["packages/mcp-server/src/docs-index/chunk.ts","packages/mcp-server/src/docs-index/fake-embedder.ts","packages/mcp-server/src/docs-index/index.ts","packages/mcp-server/src/docs-index/ingest.ts","packages/mcp-server/src/docs-index/repo-datasets.ts","packages/mcp-server/src/docs-index/store.ts"]} -->
# packages/mcp-server/src/docs-index

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module chunks, embeds, stores, searches, and ingests Markdown pages for retrieval by dataset and source URL.

## Interface

- `packages/mcp-server/src/docs-index/chunk.ts` exports `chunkMarkdown`, `sanitizeIndexText`, `MarkdownChunk`, and constants `CHUNK_TARGET_CHARS` (1200), `CHUNK_MAX_CHARS` (1500), `MAX_CHUNKS_PER_DOCUMENT` (2000), `HEADING_PATH_MAX_CHARS` (200), and `JSONB_UNSAFE_REPLACEMENT`. Within this module, `chunkMarkdown` is called by `write` in `packages/mcp-server/src/docs-index/index.ts` and by `pageTitle` in `packages/mcp-server/src/docs-index/ingest.ts`; `sanitizeIndexText` is called throughout `bunDocIndexStore` in `packages/mcp-server/src/docs-index/store.ts`.
- `packages/mcp-server/src/docs-index/index.ts` exports `createDocsIndex`, `docIndexDocumentId`, the `DocsIndex`, `DocEmbedder`, `DocsIndexDeps`, `DocIndexPage`, `DocIndexChunkResult`, `DocIndexRetrieval`, and `DocIndexWrite` types, and constants `MAX_QUESTION_CHARS`, `QUERY_INSTRUCTION`, `DOC_INDEX_SEARCH_LIMIT`, `QUERY_EMBED_TIMEOUT_MS`, `PAGE_EMBED_TIMEOUT_MS`, and `PAGE_WRITE_BUDGET_MS`. `DocsIndex` exposes `header`, `passageModel`, `write`, `retrieve`, `stats`, and `store`.
- `packages/mcp-server/src/docs-index/store.ts` exports the `DocIndexStore` interface and its chunk, document, header, query, hit, and stats types, plus `DOC_INDEX_DIMENSIONS` (384), `RANK_DEPTH`, `RRF_K`, `LEXICAL_CANDIDATES`, `fuseRanks`, `memoryDocIndexStore`, `bunDocIndexStore`, and `hasIterativeScan`.
- `packages/mcp-server/src/docs-index/ingest.ts` exports `ingestIntoDocIndex`, `pageTitle`, `namedDataset`, `INDEX_RECORD_PREFIX`, and the `DocIndexIngest` interface; `ingestIntoDocIndex` calls `index.header`, `index.passageModel`, and `index.write`.
- `packages/mcp-server/src/docs-index/repo-datasets.ts` exports `datasetsByOrigin` and `recallDatasets`. `packages/mcp-server/src/docs-index/fake-embedder.ts` exports `fakeVector` and `fakeEmbedder`, the latter returning a `DocEmbedder` that also records requested texts.

## Contracts

- `sanitizeIndexText` replaces each NUL and each unpaired surrogate with U+FFFD and passes paired surrogates and all other characters through unchanged.
- `chunkMarkdown` normalizes BOM and line endings, treats leading `---` front matter as one block, keeps fenced code together until a matching closing fence, tracks an ATX heading trail truncated to 200 characters without splitting a surrogate pair, packs consecutive blocks sharing a heading path up to 1200 characters, and splits longer blocks at line ends (cutting overlong lines) so no returned part exceeds the split logic's limits. Empty or whitespace-only parts are dropped.
- `createDocsIndex.write` substitutes a title-only chunk for an empty page, returns `{ok: false}` when chunks exceed 2000, when a caller-supplied `documentId` is not a corpus page inside the corpus prefix, when embedding fails, returns the wrong vector count, a non-finite or non-384-wide vector, or changes model mid-page, when the page budget of 600,000 ms is exceeded before a batch, or when `store.put` throws. Reasons pass through `failureReason`, which redacts and caps at 200 characters. On success it returns the document id and chunk count.
- `createDocsIndex.retrieve` truncates the question to 2000 characters, prepends `QUERY_INSTRUCTION` only for the query embedding, and falls back to a lexical-only search (setting `lexicalOnly`) when the query embedding fails or its first vector is missing, wrong-width, or non-finite. A `store.search` throw becomes `{ok: false}`; embedder throws and rejections are converted to `{ok: false}` results by the internal `embedded` helper rather than propagating.
- `fuseRanks` sums reciprocal-rank shares across rankings, orders by summed score then source URL then ordinal, deduplicates identical content under the same last two source-URL segments, and reports scores normalized to at most 1. `memoryDocIndexStore.search` only ranks chunks from named datasets and only includes semantic ranks when the document model equals the query model.
- `ingestIntoDocIndex` refuses the whole call when unauthenticated, when the dataset is unknown, or on a version conflict reported by `shared.conflict`; a page whose stored SHA matches and whose stored model matches the serving model (or cannot be determined) is reported unchanged. After a page fails, later pages with the same source URL in the same call are not written; if every result failed, the call is refused.

## Connections

- `packages/mcp-server/src/docs-index/index.ts` depends on `node:crypto`, `CORPUS_DATASET` and `CORPUS_NAME_PREFIX` from `@​substrate/corpus`, `redact` from `../redact.ts`, and the `DocsChunk` and `TeiEmbedOptions` types. `packages/mcp-server/src/docs-index/store.ts` depends on the `SQL` type from `bun` and on `sanitizeIndexText`.
- `packages/mcp-server/src/docs-index/ingest.ts` depends on ingest types from `../docs-ingest.ts`, `datasetIdentity`, `planningScrapeStateForOutcome`, and `redact`. `packages/mcp-server/src/docs-index/repo-datasets.ts` depends on `datasetIdentity`, the planning dataset registry type, `repoOf`, and planning checkout and filesystem types. `packages/mcp-server/src/docs-index/fake-embedder.ts` depends on `node:crypto`, `DocEmbedder`, and `DOC_INDEX_DIMENSIONS`.

## Review notes

- Check that any change to chunk size, heading-path, or splitting constants stays consistent between `chunkMarkdown`, `splitLong`, and the embedding inputs built in `write`, and that chunk counts still gate on `MAX_CHUNKS_PER_DOCUMENT`.
- Check that new text reaching the Postgres adapter in `packages/mcp-server/src/docs-index/store.ts` passes through `sanitizeIndexText`, and that `DOC_INDEX_DIMENSIONS` checks in `write`, `retrieve`, and both stores stay in agreement.
- Check that failure paths still return redacted, capped reasons instead of throwing, that batch, timeout, and budget handling in `write` covers every batch, and that lexical-only fallback in `retrieve` is preserved when query embedding is unusable.
- Check that `ingestIntoDocIndex` still refuses on authentication, dataset, and version-conflict failures before writing, preserves the failed-URL suppression within a call, and keeps record keys under `INDEX_RECORD_PREFIX`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/docs-ingest.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/index-store.ts`

## Files

- `packages/mcp-server/src/docs-index/chunk.ts`
- `packages/mcp-server/src/docs-index/fake-embedder.ts`
- `packages/mcp-server/src/docs-index/index.ts`
- `packages/mcp-server/src/docs-index/ingest.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-index/store.ts`
