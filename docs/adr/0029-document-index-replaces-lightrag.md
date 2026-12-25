# ADR 0029: A document index in the substrate's Postgres replaces LightRAG

- Status: accepted (2026-12-24, owner: retire LightRAG, make the whole `.planning` knowledge base useful)
- Supersedes the docs-plane part of ADR 0012 and 0014

## Context

LightRAG served `docs_search`, the planning refresh and one leg of memory recall. Measured on the deployed host in December 2026:

- Its knowledge graph needs a language model for every chunk. On the model available, extraction of one chunk took over a minute,
  the pipeline stalled for a day, and queries timed out.
- Memory writes and briefs never reached it (they are Hindsight and the index).
- It was one more service, a 2.9 GB database and a model on a second machine, for document search.

Embeddings (`bge-small-en-v1.5` on TEI) and Postgres with `pgvector` were already running.

## Options

1. **A hybrid index in the substrate's Postgres** (chosen). Markdown is chunked by heading, embedded by TEI, and ranked by full
   text and vector distance fused by reciprocal rank. No model runs, one service and one database fewer, pages keep their exact text
   and commit.
2. **Retain every page into Hindsight.** Recall would cover documents for free, but Hindsight rewrites what it retains with a paid
   language model per page, and a citation could no longer quote the page.
3. **LightRAG without a language model.** It keeps the service and its database to do what option 1 does.

## Decision

`SUBSTRATE_DOCS_BACKEND=index` serves `docs_search`, `docs_ingest`, the planning refresh, `docs_lightrag_query` and the documents
leg of memory recall from `doc_index_documents` and `doc_index_chunks` (migration step 70, opt-in, so no other deployment needs
`pgvector`). The default, with `SUBSTRATE_DOCS_BACKEND` unset, is `lightrag` where `LIGHTRAG_URL` is set and `index` where it
is not (amended 2026-12-24: the LightRAG service was removed, so a host without a URL has none to ask). A host on `index` by
default has no index yet: step 70 runs only when `SUBSTRATE_DOCS_BACKEND=index` names it. The LightRAG code is removed in a later change.

- A page is replaced whole in one transaction, so no superseded copy is retrieved and there is nothing to prune.
- The ingest gates are unchanged: roots, size caps and the secret scan run before anything is chunked.
- Full-text ranking takes the chunks holding every term of the question first. Only when those do not fill the result limit does it
  also rank chunks holding any term. Each of the two scores at most 2,000 matching chunks: in a large index a common word matches a
  large share of all chunks, and past that number which matches are scored is Postgres's choice. The vector ranking has no such cap.
- With the embedding service down, or slower than 1.5 s for the question, a search serves the full-text ranking alone, marks every
  dataset in `degraded_datasets` and is not cached; an ingest refuses the page and the planning refresh retries it. The wait was
  3 s before 2026-12-25: on a loaded host expect more degraded answers, in exchange for answering inside the 4 s docs budget.
- Recall reads only the caller's repository: the datasets of checkouts whose origin it is, and a dataset whose identity it is. A shared name is not enough; a repository that owns none gets none. A recall that names no repository reads what `docs_search` reads by default.

## Consequences

- No knowledge graph: entity and relation counts are zero on this backend.
- The corpus ingest and reconcile (`SUBSTRATE_CORPUS`) write to the index through the same bulk-plane interface as LightRAG
  (`corpus/index-plane.ts`); a document's id there is its `corpus:` name.
- Changing the embedding model to another width needs a new migration. Vectors of another model of the same width are not
  compared; pages are re-embedded when they change.
- Pages deleted from a repository stay until the dataset is rebuilt, as on LightRAG.

## Cutover

See [docs-search-ingest.md](../docs-search-ingest.md#document-index).
