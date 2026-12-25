<!-- openwiki:v1 {"module":"packages/mcp-server/src/docs-index","sourcesHash":"93c4f2d39f79887ef219c5c7183a3c1f5d97d63dcb34c12be5e72252c3c4dad8","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["packages/mcp-server/src/docs-index/chunk.ts","packages/mcp-server/src/docs-index/fake-embedder.ts","packages/mcp-server/src/docs-index/index.ts","packages/mcp-server/src/docs-index/ingest.ts","packages/mcp-server/src/docs-index/repo-datasets.ts","packages/mcp-server/src/docs-index/store.ts"]} -->
# packages/mcp-server/src/docs-index

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module chunks, embeds, stores, and searches documentation pages for retrieval, with ingest bookkeeping that reuses stored pages when their content and embedding model are unchanged.

## Interface

- `packages/mcp-server/src/docs-index/chunk.ts` exports `chunkMarkdown(body)`, `MarkdownChunk`, `CHUNK_TARGET_CHARS` (1200), `CHUNK_MAX_CHARS` (1500), `MAX_CHUNKS_PER_DOCUMENT` (2000), and `HEADING_PATH_MAX_CHARS` (200).
- `packages/mcp-server/src/docs-index/index.ts` exports `createDocsIndex(deps)`, `docIndexDocumentId(dataset, sourceUrl)`, the `DocsIndex`, `DocIndexPage`, `DocEmbedder`, `DocsIndexDeps`, `DocIndexWrite`, and `DocIndexRetrieval` types, and the limits `MAX_QUESTION_CHARS` (2000), `DOC_INDEX_SEARCH_LIMIT` (10), `QUERY_EMBED_TIMEOUT_MS` (1500), `PAGE_EMBED_TIMEOUT_MS` (120000), and `PAGE_WRITE_BUDGET_MS` (600000). `DocsIndex` exposes `header`, `passageModel`, `write`, `retrieve`, `stats`, and `store`.
- `packages/mcp-server/src/docs-index/store.ts` exports the `DocIndexStore` interface, `memoryDocIndexStore()`, `bunDocIndexStore(sql)`, `fuseRanks`, `hasIterativeScan`, `DOC_INDEX_DIMENSIONS` (384), `RANK_DEPTH` (60), `RRF_K` (60), and `LEXICAL_CANDIDATES` (1000).
- `packages/mcp-server/src/docs-index/ingest.ts` exports `ingestIntoDocIndex`, `pageTitle`, `namedDataset`, `INDEX_RECORD_PREFIX`, and `DocIndexIngest`; `packages/mcp-server/src/docs-index/repo-datasets.ts` exports `datasetsByOrigin` and `recallDatasets`; `packages/mcp-server/src/docs-index/fake-embedder.ts` exports `fakeVector` and `fakeEmbedder`. Within the shown sources, `ingestIntoDocIndex` calls `index.header`, `index.passageModel`, and `index.write`; no shown production file imports the fake embedder.

## Contracts

`chunkMarkdown` normalises BOM and line endings, treats leading `---` front matter as one block when a closing `---` or `...` exists, keeps fenced code together until a matching closing fence, attaches each block to its ATX heading trail, truncates that trail to 200 characters without splitting a surrogate pair, and packs consecutive parts under one trail up to 1200 characters joined by a blank line. A block over 1500 characters is split at line ends, with over-long lines cut at 1200 characters; heading-only text is held for following content rather than emitted alone.

`createDocsIndex.write` replaces an empty chunk list with the page title, refuses more than 2000 chunks, and refuses a caller-supplied `documentId` unless the dataset is the corpus dataset and the id carries the corpus prefix. It embeds title, heading path, and content in batches of 8, checks elapsed time against the page budget before each batch, and returns `{ok: false, reason}` for timeout, embedding rejection, wrong vector count, non-finite values, wrong vector width, or a model change mid-page; reasons are redacted and capped at 200 characters. Store failure during `put` is also returned as a reason.

`retrieve` truncates the question to 2000 characters, prepends `QUERY_INSTRUCTION`, and falls back to lexical-only search with a `lexicalOnly` note when the query embedding fails, has wrong width, or is non-finite; store failure returns `{ok: false}`. In `packages/mcp-server/src/docs-index/store.ts`, `fuseRanks` sums `1 / (RRF_K + position + 1)` per ranking, normalises by `2 / (RRF_K + 1)`, caps score at 1, orders ties by source URL then ordinal, and suppresses a later hit whose last two source-path segments and content match an earlier hit. Semantic ranking only includes documents whose stored model equals the query model.

`ingestIntoDocIndex` refuses unauthenticated calls, unknown datasets, header lookup failure, and version conflict before writing. A page whose stored SHA matches and whose stored model matches the serving model (or cannot be determined) is reported `unchanged`; after a write failure for a URL, later pages with that URL are failed without writing. If every result failed, the call is refused; otherwise it emits an ingest note and reports `partial` when any page failed.

## Connections

`packages/mcp-server/src/docs-index/index.ts` depends on `chunkMarkdown`, the `DocIndexStore` interface, `CORPUS_DATASET` and `CORPUS_NAME_PREFIX` from `@​substrate/corpus`, `redact`, and the `DocsChunk` and `TeiEmbedOptions` types. `packages/mcp-server/src/docs-index/store.ts` depends on the Bun `SQL` type for the Postgres adapter and works over `doc_index_documents` and `doc_index_chunks`. `packages/mcp-server/src/docs-index/ingest.ts` depends on ingest types, `datasetIdentity`, `planningScrapeStateForOutcome`, and `redact`; `packages/mcp-server/src/docs-index/repo-datasets.ts` depends on `datasetIdentity`, the planning dataset registry, `repoOf`, and planning types. `packages/mcp-server/src/docs-index/chunk.ts` has no imports.

## Review notes

Check fence and heading edge cases, surrogate-safe cuts, and the 1200/1500 split interaction when `chunk.ts` changes. When `index.ts` changes, verify batch ordering, model-stability and finiteness checks, the empty-page title fallback, and that `lexicalOnly` is set exactly when the query vector is unusable. When `store.ts` changes, verify `DOC_INDEX_DIMENSIONS` stays aligned with the stored vector width, model filtering is applied before semantic ranking, fusion deduplication does not merge distinct documents, and whole-page replacement stays transactional in the Postgres adapter. When `ingest.ts` changes, verify unchanged detection requires both SHA and model agreement, version increments follow stored headers, and one failed URL blocks only its later duplicates.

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
