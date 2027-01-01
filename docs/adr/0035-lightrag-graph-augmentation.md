# ADR 0035: LightRAG as a knowledge graph beside the document index

- **Status:** Accepted (flags off)
- **Date:** 2026-12-29
- **Deciders:** Owner: do not remove idle resources; build logic that uses them
- **Amends:** ADR 0029 (the document index stays the docs backend; LightRAG is no longer removed)

## Context

- The LightRAG server is still running, with a knowledge graph of about 30,000 entities and 42,000 relations built before the
  cutover of ADR 0029.
- ADR 0029 removed it because extraction needs a language model per chunk and the model at hand was too slow to serve
  documents. Reading the graph needs no model: `POST /query/data` with `hl_keywords` and `ll_keywords` supplied skips
  keyword extraction, and was measured at 0.5 to 1.3 s on a loaded host.
- The graph's text is stale; the document index is current.

## Options

1. **Swap the docs backend back to LightRAG.** Rejected: stale text, and every ingest waits on the extraction model.
2. **A graph side-channel** (chosen): the index serves text, citations and commits; LightRAG adds entities and relations.
3. **Leave it idle or remove it.** Ruled out by the owner.

## Decision

1. `SUBSTRATE_DOCS_GRAPH=on`: `docs_search {graph: true}` returns `graph_context`, read in parallel with the search and
   attached after the answer cache. Its failures never degrade the answer. Relational and causal memory searches carry
   `related` lines, with no change to ranking or fusion. Neither path calls a language model, and no graph chunk text is
   returned. Under repository scoping there is no graph.
2. `SUBSTRATE_DOCS_GRAPH_FEED=on`: a timer feeds pages whose text changed since a seed, a few per run, only while the
   pipeline is idle and the extraction LLM answers a probe. A ledger (`doc_graph_feed`, created by the feeder) caps a
   failing page at 3 attempts. There is no backfill of the whole index.
3. `infra/vps/substrate-prod-lightrag.service` is shipped again, configured only by `/etc/substrate/lightrag.env`.

The reply field is `graph_context`, not `graph`, because `SearchReply.graph` already carries the graph counts of
LightRAG-served replies.

## Consequences

- One more service and its database stay in operation and in backups.
- Graph facts can be older than the pages they came from; every item carries its sources.
- Deleting a superseded plane document rebuilds part of the graph with the LLM. If that proves fragile, stop deleting and
  accept that old versions accumulate.
- The probe can pass while long extractions still time out; the attempt cap bounds what that costs.
- Which model extracts is a deployment choice (the LightRAG env file and `LIGHTRAG_EXTRACT_PROBE_URL`/`_MODEL`); any
  OpenAI-compatible endpoint works.
