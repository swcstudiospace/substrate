<!-- openwiki:v1 {"module":"packages/mcp-server/src/docs-index","sourcesHash":"8217b6a54b4c49dd3c753e3b6218236f74b861cce6fcd571a49ddd83547e79bd","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/mcp-server/src/docs-index/chunk.ts","packages/mcp-server/src/docs-index/fake-embedder.ts","packages/mcp-server/src/docs-index/index.ts","packages/mcp-server/src/docs-index/ingest.ts","packages/mcp-server/src/docs-index/repo-datasets.ts","packages/mcp-server/src/docs-index/store.ts"]} -->
# packages/mcp-server/src/docs-index

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module chunks, embeds, stores, searches, and ingests Markdown pages in `packages/mcp-server/src/docs-index`.

## Interface

- `packages/mcp-server/src/docs-index/chunk.ts` exports `sanitizeIndexText`, `chunkMarkdown`, `MarkdownChunk`, `JSONB_UNSAFE_REPLACEMENT`, `CHUNK_TARGET_CHARS` (1200), `CHUNK_MAX_CHARS` (1500), `MAX_CHUNKS_PER_DOCUMENT` (2000), and `HEADING_PATH_MAX_CHARS` (200). Within the supplied files, `store.ts` calls `sanitizeIndexText`, while `index.ts` and `ingest.ts` call `chunkMarkdown`.
- `packages/mcp-server/src/docs-index/index.ts` exports `createDocsIndex`, `docIndexDocumentId`, the `DocEmbedder`, `DocsIndexDeps`, `DocIndexPage`, `DocsIndex`, `DocIndexChunkResult`, `DocIndexRetrieval`, and `DocIndexWrite` types, plus `MAX_QUESTION_CHARS`, `QUERY_INSTRUCTION`, `DOC_INDEX_SEARCH_LIMIT`, `QUERY_EMBED_TIMEOUT_MS`, `PAGE_EMBED_TIMEOUT_MS`, and `PAGE_WRITE_BUDGET_MS`. `ingest.ts` calls its `header`, `passageModel`, and `write` methods.
- `packages/mcp-server/src/docs-index/store.ts` exports the `DocIndexStore` interface and related types, `fuseRanks`, `memoryDocIndexStore`, `bunDocIndexStore`, `hasIterativeScan`, `DOC_INDEX_DIMENSIONS` (384), `RANK_DEPTH`, `RRF_K`, and `LEXICAL_CANDIDATES`.
- `packages/mcp-server/src/docs-index/ingest.ts` exports `ingestIntoDocIndex`, `pageTitle`, `namedDataset`, `DocIndexIngest`, and `INDEX_RECORD_PREFIX`.
- `packages/mcp-server/src/docs-index/repo-datasets.ts` exports `datasetsByOrigin` and `recallDatasets`.
- `packages/mcp-server/src/docs-index/fake-embedder.ts` exports `fakeVector` and `fakeEmbedder`; no supplied production file imports them.

## Contracts

- `sanitizeIndexText` replaces NUL characters and unpaired surrogates with U+FFFD, preserves valid surrogate pairs, and passes other characters unchanged. `chunkMarkdown` normalises BOM and line endings, treats leading front matter as one block, keeps fenced code together, tracks ATX heading trails capped at 200 characters, packs same-trail blocks to 1200 characters, and splits longer blocks at line ends or by character cuts that avoid splitting surrogate pairs.
- `createDocsIndex.write` substitutes a title-only chunk for an empty chunk list, refuses more than 2000 chunks, and only accepts a caller-supplied `documentId` for the corpus dataset with the corpus prefix. It embeds in batches of eight and returns `{ ok: false, reason }` for timeout-budget expiry, embedding failure, wrong vector count, non-finite values, wrong vector width, or a model change mid-page. Store failures are also returned as reasons with redacted, 200-character-capped text.
- `retrieve` truncates questions to 2000 characters, prepends `QUERY_INSTRUCTION` only for embedding, and falls back to a null vector with a `lexicalOnly` marker when the query embedding fails or is unusable. It maps store hits to `DocsChunk`-shaped results and returns store exceptions as `{ ok: false, reason }`. `passageModel` returns `null` on embedding failure.
- `ingestIntoDocIndex` refuses unauthenticated calls, unknown datasets, index-header failures, and `expected_version` conflicts before writing. Pages with unchanged SHA and a compatible stored model are reported `unchanged`; otherwise versions increment from the stored header. A failed URL blocks later pages for that URL in the same call, and if every result failed it refuses using the first failure; otherwise it emits an ingest note and may return `partial: true`.
- Store `put` replaces a whole document by dataset and source URL. The Postgres implementation deletes and reinserts inside one transaction; the in-memory implementation replaces the map entry. `fuseRanks` sums reciprocal-rank shares, orders by fused sum then source URL and ordinal, suppresses repeated copies as defined in the code, caps results at `limit`, and normalises scores to at most 1.

## Connections

`index.ts` depends on `node:crypto`, `@​substrate/corpus`, `../redact.ts`, `../planes/docs-wire.ts`, and `../planes/tei.ts`. `store.ts` depends on Bun `SQL` types and `chunk.ts`. `ingest.ts` depends on `../docs-ingest.ts`, `../dataset-identity.ts`, `../docs-planning-pages.ts`, and `../redact.ts`. `repo-datasets.ts` depends on dataset identity, planning checkout/config/filesystem types, and `repoOf`. The Postgres store code references `doc_index_documents`, `doc_index_chunks`, pgvector, and migration-defined 384-wide vectors as represented by `DOC_INDEX_DIMENSIONS`.

## Review notes

- Check chunk-boundary changes against front matter, fences, heading-only sections, blank lines, long lines, and surrogate pairs, because chunk text determines embedding inputs and ordinals.
- Check every new store field for `sanitizeIndexText` coverage; in the supplied Postgres code, sanitisation is visibly applied to many document fields and IDs, but not to every search input.
- Check embedding validation, batching, budgets, model consistency, and the corpus-only `documentId` guard together; `write` relies on all of them before `store.put`.
- Check ingest changes for header-derived versioning, unchanged-SHA handling, model comparison, failed-URL suppression, and all-failed refusal.
- Check ranking changes in both store adapters, especially dataset filtering, model matching, rank depth, fusion ordering, duplicate suppression, and score normalisation.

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
