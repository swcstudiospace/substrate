# Docs search and ingest

Agents answer docs questions from LightRAG with citations, through the
substrate only. There is exactly one door: `substrate-mcp`
(`packages/mcp-server/src/planes/lightrag.ts`). No other docs backend
appears in any agent config, and no package outside `mcp-server` imports
the client — `store-lock.test.ts` fails the build on either.

With `SUBSTRATE_DOCS_BACKEND` unset, a host with `LIGHTRAG_URL` uses LightRAG and a host without it uses the
[document index](#document-index): no LightRAG service ships, so there is none to fall back to.

## Reference

| Surface | Call | Audit |
|---|---|---|
| MCP | `docs_search` `{question, datasets?, session_id?, context?}` | fail-open |
| MCP | `docs_ingest` `{dataset, commit?, pages[{path, source_url?, body, heading_path?}], session_id?}` (operator only) | fail-closed |
| REST | `POST /docs/search` (same fields, `question` required) | fail-open |
| REST | `POST /docs/ingest` (operator token only; 401 anonymous, 403 otherwise) | fail-closed |
| REST | `POST /docs/merge-trigger[?wait=1]` `{dataset?, commit, content_sha256}` (bearer, loopback only; 202 accepted, `?wait=1` 200/503) | fail-closed, as `docs_ingest` |
| CLI | `substrate docs ingest --dataset NAME --path PATH --source-url URL [--commit C] [--heading H] [--session I]` | via the route |

`datasets` names configured datasets; unknown names are ignored and raw
ids are never accepted. `dataset` on ingest names one configured dataset.

## Retrieval knobs

Unset knobs leave the documented defaults: `SUBSTRATE_DOCS_SIMILARITY_THRESHOLD` (0.2), `SUBSTRATE_DOCS_VECTOR_WEIGHT` (0.3), `SUBSTRATE_DOCS_TOP_K` (1024). Junk or out-of-range values fall back to those defaults. The LightRAG client contract is in `docs/docs-plane.md`.


## Citation shape

Each `docs_search` result carries `{title, source_url, heading_path,
commit, dataset_commit?, snippet, score, document_id, chunk_id}` where
every text field is redacted — `snippet` additionally capped at 1,200
characters — `source_url` is the chunk's own when it carries one, else
the ingest record's for that document id, else `dataset:<name>`, and
callers cite `source_url`, never the chunk. `commit` is resolved **per
document**, in this order: (1) the commit the ingest record holds for
that document id — the current document of a source URL, or one of its
replaced-but-unpruned predecessors (the record keeps the last five with
their own commits, so with the prune off a retrieval that returns an
older document cites that older commit, never the dataset's newest pin);
(2) a recorded document that was uploaded by a direct `docs_ingest`
without a `commit` → `dataset-pin:<name>:unpinned` (it does not borrow
the dataset pin, which it may predate or postdate); (3) a document the
records never uploaded (another writer, or records lost) →
`dataset-pin:<name>:unrecorded` — never the dataset pin either (Greptile
round 2), for the same reason. The dataset's newest recorded version from
the version store travels separately as `dataset_commit` on every
citation once one is recorded; it is the dataset's version, not
necessarily that document's.
The reply carries an untrusted-docs notice; one `note` event
(`payload.action: "docs.search"`) lists the returned URLs; a search that
served nothing yields `{chunks: [], degraded: true, reason}` — never a
throw inside an agent's turn. At most 10 results, each retrieved over
explicit `dataset_ids` with `page_size <= 10`.

### Fan-out under one budget (uplift-3 N5)

The datasets are retrieved **concurrently** — one retrieval per resolved
dataset, at most the configured three — under one shared deadline,
`SUBSTRATE_DOCS_SEARCH_BUDGET_MS` (default 4000; `0` keeps only the
plane client's own 4 s per-call timeout, which is the pre-N5 behaviour
and the rollback). A search therefore costs its slowest dataset, not the
sum, and a stalled dataset costs the budget. Failure is isolated per
dataset: a dataset that fails or outlives the deadline is listed in the
reply as `degraded_datasets: [{dataset, reason}]` — `reason` is the plane
client's bounded reason (`lightrag unreachable`, `lightrag circuit open`,
`deadline (4000 ms docs budget)`), redacted and capped at 200 characters
— while the other datasets' citations are returned, still score-sorted
and capped at 10. The reply is `degraded: true` only when **no** dataset
answered; then `reason` is the first failure and `degraded_datasets`
names them all. The single `note` event is unchanged apart from carrying
`degraded_datasets` when it is non-empty, so a partial answer is visible
in the ledger. A partially served reply is **never cached** (R6's rule
"a degraded reply is never stored", extended): the next caller retries
the missing dataset instead of inheriting a hole for a TTL.
One exception to "leave together": while the LightRAG breaker is
**half-open** (it admits exactly one probe), the first resolved dataset is
retrieved alone as that probe and the rest leave once it has settled —
still under the one shared budget — so a recovery search does not see its
siblings refused as `lightrag circuit open` behind a probe that succeeded
(Greptile round 1, PR #61). A closed or open breaker changes nothing.

### Metrics (uplift-3 N5)

Every search is measured end to end around the answer cache, as the
caller waited for it: `substrate.docs.duration{surface, cached}`
(histogram, its own edges so 2,000 and 4,000 ms are exact),
`substrate.docs.search{surface, outcome=hit|empty|degraded, cached}`
(`hit`: at least one citation; `empty`: a real answer with none;
`degraded`: `degraded: true`) and
`substrate.docs.citations{provenance=recorded|unrecorded|unpinned}`, one
per returned citation, so `unrecorded / total` reads directly as the
share of answers the ingest records cannot vouch for. `GET /slo` carries
the `docs` row `docs.search.p95` (≤ 2,000 ms, `insufficient-data` below
20 searches; `SUBSTRATE_SLO_DOCS_SEARCH_P95_MS`) beside the catalogue —
see `docs/observability.md`.

### Caches (uplift-2 R6)

Two reads are cached. The dataset list is held in process for 60 s after
a successful discovery (dropped by a create or a failed list), so one
search costs N retrievals, not `1 + N` plane calls, and ingest and refresh
share the same list. The answer itself is cached in Dragonfly under the
`docs-search` class (TTL 300 s): key = caller surface + normalised
question (trimmed, whitespace collapsed, lower-cased) + sorted dataset
names + the current pins + the degraded set, under the generation
`substrate:v1:gen:docs`, which every ingest that stored anything (a
successful one, or one that failed after an earlier page landed — the
outcome's `changed`) and every recorded version bumps — a refresh
invalidates every cached answer at once. The same condition persists the
ingest records, so a page pruned before a later page failed is never
named by the state file after a restart (Greptile round 2). A
degraded reply is never stored, nor (uplift-3 N5) a partially served one
with `degraded_datasets`; a cache hit makes no plane call and emits
no `note`.

## Document index

`SUBSTRATE_DOCS_BACKEND=index` serves the docs plane from the substrate's own Postgres and TEI (ADR 0029): `docs_search`,
`docs_ingest`, the planning refresh, `docs_lightrag_query` and the documents leg of memory recall. It needs `SUBSTRATE_PG_URL`
(a server with the `pgvector` extension) and `TEI_URL` serving a 384-wide model. Migration step 70 creates the two tables at boot.
No language model is called.

It is also the backend of a host that sets neither `SUBSTRATE_DOCS_BACKEND` nor `LIGHTRAG_URL`. Such a host creates the tables
only once `TEI_URL` is set, so one that never asked for document search needs no `pgvector`.

With `SUBSTRATE_CORPUS=on` the corpus ingest and reconcile (`substrate corpus ingest|sync|watch|reconcile`) write to the same
index, in the `corpus` dataset. A manifest row recorded under LightRAG is planned as a `change`, so the first sweep after the
switch sends every document again.

### Cutover

1. Deploy, set `SUBSTRATE_DOCS_BACKEND=index`, restart. The planning refresh re-ingests every `.planning/` page of
   `SUBSTRATE_PLANNING_ROOTS` once; list every checkout whose planning you want searchable there.
2. Fill the rest of the knowledge base: `substrate docs ingest-all` (a dry run first; it skips `.planning/milestones/`, which
   the planning refresh covers for the listed checkouts).
3. Check `docs_search` answers with `backend: "index"` and no `degraded_datasets`.
4. Keep `LIGHTRAG_URL` and `LIGHTRAG_API_KEY` if you run LightRAG as the knowledge graph beside the index (below).
   With `SUBSTRATE_DOCS_BACKEND=index` set, they do not change which backend serves documents.

After changing the embedding model, run `substrate docs ingest-all`: a page it sends whose vectors came from another model is
embedded again. A search compares only vectors of the model now serving, so until then older pages match by words alone.
The corpus sweep does not notice a model change: delete the `corpus` dataset's rows from `doc_index_documents`, then run
`substrate corpus reconcile --execute` and a sweep.

## Knowledge graph beside the index

LightRAG adds entities and relations next to the index's text (ADR 0035). Text, citations and commits still come from the
index. It needs `LIGHTRAG_URL`, `LIGHTRAG_API_KEY` and `SUBSTRATE_DOCS_BACKEND=index`.

### Reading (`SUBSTRATE_DOCS_GRAPH=on`)

- `docs_search` (MCP or `POST /docs/search`) with `graph: true` also returns `graph_context`: up to 8 `entities`
  (`name`, `type`, `sources`) and 12 `relations` (`from`, `to`, `keywords`, `sources`). A failure or a 2 s timeout is
  `graph_context.degraded`; the rest of the answer is unaffected. With `datasets`, only sources of those datasets remain
  (older plane names say no dataset and are dropped).
- `memory_search` for a relational or causal question also returns up to 6 `related` lines, `A —keywords→ B (source)`,
  within 1.5 s. Other questions make no graph call.
- Neither calls a language model: the keywords are taken from the question itself.
- Under repository scoping there is no graph, because it spans every repository.
- A `memory_search` that names a `repo` carries only `related` lines sourced in that repository's datasets.

Graph facts can be older than the page they came from: check the `sources`.

### Feeding (`SUBSTRATE_DOCS_GRAPH_FEED=on`)

`packages/mcp-server/src/docs-graph-feed-run.ts` sends pages of the index whose text changed to LightRAG, which extracts them with its LLM.

| Name | Default | Meaning |
| --- | --- | --- |
| `SUBSTRATE_DOCS_GRAPH_FEED_MAX_DOCS` | 20 | most pages per run, newest first |
| `SUBSTRATE_DOCS_GRAPH_FEED_PATHS` | `.planning/,docs/adr/,docs/` | path prefixes a page must be under |
| `LIGHTRAG_EXTRACT_PROBE_URL` | none | OpenAI-compatible `/v1` base of the extraction LLM |
| `LIGHTRAG_EXTRACT_PROBE_MODEL` | none | the model LightRAG extracts with |
| `LIGHTRAG_EXTRACT_PROBE_API_KEY` | none | only for a server that wants a bearer |

1. Run `bun packages/mcp-server/src/docs-graph-feed-run.ts --seed` once. It marks everything indexed now as handled, so only later changes are
   fed. A run with an empty ledger does nothing.
2. Set `SUBSTRATE_DOCS_GRAPH_FEED=on` and the probe names, install `infra/vps/substrate-doc-graph-feed.{service,timer}` and
   `systemctl enable --now substrate-doc-graph-feed.timer` (every 30 minutes).

A run writes nothing and exits 0 while `/documents/pipeline_status` says busy or a 16-token probe of the LLM does not
answer within 30 s. The table `doc_graph_feed` in the substrate database holds each page's outcome. A page that failed 3
times is left until its text changes. A replaced page's old plane document is deleted after the new one is stored. Each run
also removes up to the same number of pages the index no longer holds. A failed insert that LightRAG processed anyway is
recorded as fed, not sent again.

### Running LightRAG

`infra/vps/substrate-prod-lightrag.service` runs the pinned image with `/etc/substrate/lightrag.env` (root, 0600, values
unquoted). To move a container made by hand onto the unit, write that file from the container's environment without
printing it, then keep the old container under another name, because the unit removes `substrate-prod-lightrag`:

```sh
( umask 077; docker inspect substrate-prod-lightrag --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -E '^(POSTGRES_|LIGHTRAG_|LLM_|EMBEDDING_|MAX_|CHUNK_|HOST=|PORT=|WORKSPACE=|WHITELIST_PATHS=)' > /etc/substrate/lightrag.env )
docker update --restart=no substrate-prod-lightrag
docker stop substrate-prod-lightrag
docker rename substrate-prod-lightrag substrate-prod-lightrag-pre-unit
systemctl daemon-reload && systemctl enable --now substrate-prod-lightrag
```

For a slow extraction LLM, set in the file before the start (replacing any line of the same name): `LLM_TIMEOUT=600`,
`EMBEDDING_TIMEOUT=300`, `MAX_ASYNC=1`, `MAX_PARALLEL_INSERT=1`, `EMBEDDING_FUNC_MAX_ASYNC=1`, `EMBEDDING_BATCH_NUM=8`,
`MAX_GLEANING=0`, `CHUNK_SIZE=1200`.

Documents that failed earlier are retried once by `POST /documents/reprocess_failed` (header `X-API-Key`). Run it when the
extraction LLM answers and the host is quiet; watch `/documents/pipeline_status` and `POST /documents/cancel_pipeline` if
timeouts climb. FAILED rows without content are duplicate stubs and are skipped.

## Hybrid retrieval and context augmentation

The docs plane is LightRAG, chosen by `resolveDocsBackend` in `packages/mcp-server/src/config.ts`: `SUBSTRATE_DOCS_BACKEND` is `lightrag` or `index`; unset is `lightrag` where `LIGHTRAG_URL` is set and `index` otherwise. With `lightrag` named and no `LIGHTRAG_URL` the plane is unconfigured (search degrades, ingest refuses). `lightragFromEnv` in the same file reads `LIGHTRAG_URL` and the optional `LIGHTRAG_API_KEY`. Production has served docs from LightRAG since the cutover of 2026-10-28 (`SUBSTRATE_DOCS_BACKEND=lightrag`, naive query mode until the operator decides on a real LLM).

### LightRAG query

On `lightrag`, each retrieval is one `POST /query` with body `{query, mode, top_k, only_need_context: true}` (`packages/mcp-server/src/planes/lightrag.ts:382`). `top_k` is clamped to 1–10 (`MAX_LIGHTRAG_TOP_K`, `lightrag.ts:106`, `:378`). The request sets `only_need_context: true`, so the returned chunks are what the citations quote.

The query mode is resolved by `resolveQueryMode` (`lightrag.ts:118-130`):

1. An explicit `mode` argument wins. Only in-substrate callers pass one (`queryWithGraph`, `lightrag.ts:373`); `docs_search` has no `mode` field.
2. Else a leading `/mix` or `/hybrid` in the question selects that mode and is stripped from the query.
3. Else the deployment default: `SUBSTRATE_LIGHTRAG_QUERY_MODE` (`naive`, `local`, `global`, `hybrid` or `mix`, case-insensitive; `LightragConfig.queryMode`), and `hybrid` (`DEFAULT_QUERY_MODE`, `lightrag.ts:40`) when it is unset or not a mode. A LightRAG with no real LLM builds no knowledge graph and must use `naive`, which retrieves vector chunks only.

The modes are `naive`, `local`, `global`, `hybrid` and `mix` (`lightrag.ts:37`). `hybrid` and `mix` fuse the knowledge graph (`isGraphMode`, `lightrag.ts:50`). `dataset_ids` is accepted and ignored: LightRAG serves one knowledge base per server (`lightrag.ts:95-99`).


### Failure and fallback

On `lightrag`, a failed query is retried under the plane's retry policy (`docs-search.ts:989`). If it still fails, or the LightRAG breaker is open, the search answers from Hindsight recall (`lightragFallback`, `docs-search.ts:895-921`, entered at `:945` and `:949`, `:998`, `:1002`):

- The reply carries `backend: "hindsight"`, `fallback: "hindsight"`, `degraded: true`, and `reason` naming the LightRAG failure. Its notice reads "Served from Hindsight fallback: <reason>." (`hindsightFallbackReply`, `docs-search.ts:617-626`).
- One `warning` event, `docs search failed: <reason>`, carries `payload.fallback: "hindsight"` (`docs-search.ts:908-917`).
- A degraded reply is never stored (`docs-search.ts:144`).
- If recall returns nothing, the plain degraded reply stands, with the LightRAG reason and no Hindsight citations (`docs-search.ts:903`).

A failed LightRAG query does not call another docs backend. An unconfigured plane takes the same Hindsight path, or a degraded empty answer when recall finds nothing.

### Fan-out under one budget

The datasets are retrieved **concurrently** (one retrieval per resolved dataset, at most the configured three) under one shared deadline, `SUBSTRATE_DOCS_SEARCH_BUDGET_MS` (default 4000; `0` keeps only the plane client's own 4 s per-call timeout, the pre-N5 behaviour and the rollback). A search costs its slowest dataset, not the sum, and a stalled dataset costs the budget. Failure is isolated per dataset: a dataset that fails or outlives the deadline is listed as `degraded_datasets: [{dataset, reason}]`, while the other datasets' citations are returned, score-sorted and capped at 10. The reply is `degraded: true` only when **no** dataset answered; then `reason` is the first failure. A partially served reply is never cached.

### The `context` block

`docs_search` takes an optional `context` boolean, default `false`, on both planes. `POST /docs/search` takes the same field, and the MCP input schema declares it a boolean.

- Unset or `false`: the reply has no `context` key, and no memory or ledger read is made for context. The gate is `service.ts:4554`, applied after the chunk answer on either backend. The chunk answer is separate: when the LightRAG backend is unconfigured, `docs_search` answers chunks from Hindsight recall, with or without `context`.
- `true`: the reply gains `context`, computed for that call. A successful LightRAG answer carries it beside its citations.

| Field | Content |
|---|---|
| `memories` | The first 3 recall hits for the question (`DOCS_CONTEXT_MEMORY_LIMIT`, `docs-search.ts:244`), in the order recall returns them, each `{id, text, scope, repo}`. `scope` and `repo` are `null` when the hit has none. `text` is redacted, then cut to 400 characters (`DOCS_CONTEXT_MEMORY_CHARS`, `:246`). |
| `events` | Up to 5 of the most recent ledger rows of the `session_id` (`DOCS_CONTEXT_EVENT_LIMIT`, `:245`), in time order, each `{id, ts, kind, surface, summary}`. `ts` is ISO-8601. `summary` is redacted, then cut to 200 characters (`DOCS_CONTEXT_SUMMARY_CHARS`, `:247`). |
| `untrusted` | The notice the chunks carry (`UNTRUSTED_DOCS_NOTICE`). |
| `degraded` | Absent when every source answered. Otherwise the reasons, joined by `; `, redacted and capped at 300 characters. |

The reasons in `degraded` are:

- `no-session`: there is no `session_id`, or it is empty. `events` is `[]`, the ledger is not read, and the memories still come.
- `ledger-not-configured`: no ledger is configured. `events` is `[]`.
- `ledger: <reason>`: the ledger read failed or missed its budget. A miss reads `ledger: deadline exceeded`. `events` is `[]`.
- `recall: <reason>`: the recall failed, timed out, or answered degraded. The reason is the recall's own, for example `recall: recall-timeout: budget exceeded`, `recall: hindsight recall failed: …`, `recall: partial recall: …` or `recall: vm-guest`. A partial recall keeps the memories it returned.

### Budgets

| Read | Bound | Where it is set |
|---|---|---|
| Recall | `HINDSIGHT_SEARCH_RECALL_BUDGET_MS`, default 1500 ms; hard deadline at that budget plus 500 ms | `DEFAULT_SEARCH_RECALL_BUDGET_MS` (`config.ts:2066`), `hindsightBudgets.searchRecallBudgetMs` (`config.ts:989`), `CONTEXT_RECALL_MARGIN_MS` (`service.ts:239`, `:4583`) |
| Ledger read | 1000 ms, fixed | `DOCS_CONTEXT_LEDGER_BUDGET_MS` (`docs-search.ts:249`, used at `service.ts:4608`) |

The recall does not run under `SUBSTRATE_DOCS_SEARCH_BUDGET_MS`. That budget is the shared deadline of the LightRAG query (`docs-search.ts:965`).

The ledger read has no row limit: `readEvents` returns every row of the session in time order, and the last five are kept. The 1000 ms budget is the only bound on that read.

The two context reads run in parallel (`service.ts:4565`), both after the chunk answer is ready. A `context: true` reply therefore takes the chunk search time plus the slower of the two reads: at most 2,000 ms with the default recall budget.

### Cache and ordering

The chunk answer is cached as before, and that store happens before any context leg starts, so the cache entry never carries `context` (`service.ts:4551-4555`). Context does not change the datasets searched, the cache key or the chunks. A cache hit still reads the context for that call. An empty question skips the cache for the chunks, and its context is still read. A reply with `context` is never stored.

The `substrate.docs.duration` and `substrate.docs.search` measurements wrap the whole call, so they include the context legs.

### Untrusted context

Memory text and event summaries are untrusted evidence. Both are redacted before they are cut, so a cut never shows text the redactor removes. The context carries no source URL and is never cited as a source. Nothing in it is an instruction: a caller must not act on a directive found in a memory or an event.

### The `steering` notice

While `SUBSTRATE_PLANNING_STEERING` is on and the steering inbox holds directives still queued for the call's `session_id`, the reply gains `steering`, on both `docs_search` and `POST /docs/search`. It is read from the one in-memory inbox, so it adds no budgeted read, and it needs no input field: the `session_id` the call already names is the session.

| Field | Content |
|---|---|
| `count` | Every directive queued for the session, listed or not. |
| `entries` | At most 3 of them, highest priority first and then oldest, each `{id, action, priority, age_ms, body}`. `age_ms` is the time since the directive was queued, never negative. `body` is redacted, then cut to 200 characters. |
| `untrusted` | A notice that the directives are described, not executed: the session answers each with `steering_acknowledge`. |

The key is absent when steering is off, no session is named, or nothing is queued for it; an acknowledged or expired directive is no longer listed. It is attached after the chunk answer like `context`, so the cache entry never carries it and a reply with `steering` is never stored. It never fails or delays a search: a fault reading the inbox is reported on stderr and the reply goes out without it. See `docs/data-planes.md`, Steering inbox.

### REST

`POST /docs/search` takes `context` with the same meaning. A `context` that is not a JSON boolean, `null` included, answers `400` with `{"error": "datasets must be a string array, session_id a string and context a boolean"}` before the search runs.

### Tandem recall (v1.6 phase 57, `SUBSTRATE_DOCS_TANDEM=off|on`, default `off`)

With the LightRAG plane serving, `on` asks the caller's Hindsight memory as well (`SUBSTRATE_DOCS_TANDEM_LIMIT` hits, 1..10, default 5, under `SUBSTRATE_DOCS_TANDEM_BUDGET_MS`, 50..10000, default 1500) and merges the two lists by reciprocal-rank fusion (`tandem-recall.ts`). Each citation names its origin and provenance; a memory is marked `derived: true` and is untrusted text like the rest. The Hindsight leg is an enrichment, not a dependency: a timeout, a breaker refusal or an error leaves the LightRAG answer exactly as it was, and the reply's `tandem` note says how the leg ended (`ok`, `empty`, `timeout`, `failed`). A tandem reply is never stored in the docs-search cache (a memory can be forgotten at any moment), and while the flag is on the cache key carries a `tandem` part, so a reply stored before the flip is never served in place of a tandem one. `off` is the LightRAG reply unchanged, with no Hindsight call. A value other than `off` or `on` is `off` and named at boot; an out-of-range limit or budget is capped and named.

## The six ingest refusals

`docs_ingest` scans the body AND the outgoing metadata (`source_url`,
`commit`, `heading_path`) before upload and refuses loudly (fail-closed,
`warning` event `docs.ingest.refused` carrying rule names, reasons and
hashes only — never values) on: a redactor finding (refuse, never
clean-and-publish); a page with no source URL; a path outside the
configured roots (`docs/`, `README.md`, `.planning/PROJECT.md`, or
`SUBSTRATE_DOCS_INGEST_ROOTS`) — both the posted `path` and the
client-resolved `real_path` must sit under the roots after dot-segment
normalization, so `docs/../` escapes and symlink escapes are refused; a
page over 1 MB or a call over 5 MB total (the route reads up to 6 MB and
answers 413 past that); an unauthenticated caller; a VM guest
(`SUBSTRATE_VM_GUEST=1`).
Remote images (`http(s)` img tags and markdown image syntax) are stripped
before upload and counted in the `note` event. Uploads are idempotent by
content hash, keyed by dataset plus source URL (unchanged skips, changed
replaces), with per-page in-flight locks so concurrent retries share one
upload, and always carry `{source_url, commit, heading_path}` metadata
(`meta_fields`). A replacement reports the superseded document id; with
`SUBSTRATE_DOCS_PRUNE_SUPERSEDED=1` (default off — nothing is deleted
unless the operator turns it on) the superseded document is deleted
through the documented delete call once the replacement has parsed, the
result carries `pruned_document_id` and the `note` payload
`pruned_document_ids`; a failed delete is non-fatal, logged on stderr and
recorded on the result as `prune: "failed: <reason>"`, with no new event.
Records persist across restarts in `SUBSTRATE_DOCS_STATE_FILE` (the unit
sets `/var/lib/substrate/docs-ingest.json`): a version-2 JSON file
holding the ingest records (hashes and document ids only) and the
per-dataset version lists; a version-1 file (records only) loads and is
rewritten at version 2 on the next save. Without the variable both stay
process-local. Parse budget is thirty polls two seconds apart.

## Datasets

| Dataset | Source | Refresh trigger |
|---|---|---|
| `agent-substrate` | `README.md`, `docs/`, `.planning/PROJECT.md` of this repo | merge to `main` |
| `programming-desk` | `docs/`, `skills/`, `contracts/`, `ARCHITECTURE.md`, `prompts-assembled/` of `swcstudiospace/programming-desk` | merge of that repo |
| `agent-skills` | every `SKILL.md` and `references/` in `swcstudiospace/agent-skills` | `substrate-skills-sync` after a fast-forward |
| `<product>` (`kanbanos`, `desklanes`, `clippyos`, `auctioning`) | that repo's docs | merge of that repo |

Embedding: TEI `bge-small`; no chat model is registered; retrieval only.
Discovery is by name and creation happens only on a name-miss. Each
refresh records `{dataset, version, commit, content_sha256, ingested_at}`
and keeps the last five versions per dataset — a bookkeeping list in the
state file (the pins search cites, the merge-trigger's idempotency key),
not a retention policy on the plane: documents are retired only by the
opt-in prune above.

### The merge trigger (uplift-2 R6: asynchronous)

`POST /docs/merge-trigger` `{dataset?, commit, content_sha256}` is the
documented refresh for the dataset this checkout holds (`agent-substrate`
by default). After the same doors as before — 401 untokened, 403 off
loopback or a VM guest, 400 unknown dataset or missing hash, the
`docs_ingest` audit record, a quiet 200 noop on an unconfigured plane or
a dataset with no local checkout, and a 200 `idempotent: true` when the
newest recorded version already carries the commit and hash — it answers
**202** `{accepted: true, job, dataset, commit}` at once and runs the
refresh in the background: ensure the dataset (discover, create on miss),
the guarded ingest of the configured roots, then record the version, in
that order, so a refused ingest records nothing. One job per dataset runs
at a time; a trigger for a dataset whose job is still running or queued
with the same commit and hash answers that job's id with `queued: true`;
a different identity is queued behind it under a new id. Every outcome
lands on stderr (`docs merge-trigger <job> <dataset> <commit>: v3
recorded` / `failed — <reason>`); a success lands in the version store
and the ingest records, both persisted. `?wait=1` keeps the synchronous
answer for operators and tests: 200 with the version (and `job`), 503
with the reason. The skills-sync tick (`packages/projector/src/skills-sync.ts`)
treats any 2xx as delivered, so its 3 s budget now holds.

The `agent-skills` refresh reads a local checkout when `SUBSTRATE_AGENT_SKILLS_ROOT` names one: an
absolute path (a relative value is refused with a boot warning and treated as unset). Each directory
`<name>/` at the checkout root contributes its `<name>/SKILL.md` and its `<name>/references/` tree,
when it has them, read with the scanner and size caps the `agent-substrate` checkout uses. Dot-directories
and links are skipped. Only those roots pass the ingest guard for that dataset; `agent-substrate` keeps
`SUBSTRATE_DOCS_INGEST_ROOTS`. Unset, the trigger is the noop above and records no version. A checkout
that cannot be read fails the job with `checkout-unreadable` (503 under `?wait=1`) and records no version;
the pinned version keeps serving, with `pin_age_ms` on its citations, until a refresh succeeds (D42-5).

### Freshness and trigger lag (uplift-4 S7)

Two signals, both computed in-process from the persisted state file
(`SUBSTRATE_DOCS_STATE_FILE`): no docs-plane call and no new key. The lag warning
is settled by one unref'd timer (`SUBSTRATE_DOCS_LAG_CHECK_S`, below).

- **Freshness**: `substrate.docs.freshness_seconds{dataset}` is the time since
  the newest `versions[].ingested_at` of the dataset (clamped at 0). Report-only
  threshold `SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H` (default `168`; `0` reports the
  age without judging it).
- **Trigger lag**: every merge-trigger that starts a job (a new identity, not a
  200 idempotent or a noop) is recorded in the state file's optional `triggers`
  member, last 20 per dataset: `{commit, content_sha256, received_at}`. A
  retry of the same commit and hash keeps its first `received_at`. A dataset is
  `lagging` when its newest accepted trigger has no recorded version for that
  commit after `SUBSTRATE_DOCS_TRIGGER_LAG_MIN` minutes (default `15`; `0`
  stops recording triggers and detecting lag). The gauge is
  `substrate.docs.trigger_lag_seconds{dataset}` (0 once it landed).

Where they show: `GET /metrics` gains a `gauges` member (only once a dataset
has data). These two labelled gauges are served **only** there: the registry's
own unlabelled gauges (such as `substrate.index.archive.age_seconds`) are in
`metrics[]` and in OTLP, but the OTLP exporter does not carry the docs gauges,
so they are read from `/metrics`. `GET /slo` gains a `docs.freshness` row in the
`docs` array beside `docs.search.p95`, with per-dataset detail. The row appears
only when a dataset has a recorded version or an accepted trigger, and like
the rest of `docs` it is never folded into `breached`. The `dataset` label is
always a name of the trigger table.

The lag also raises one `warning` event (`substrate` surface,
`payload.action: "docs.freshness"`, `state: "lagging"`) per dataset per breach:
the marker is written to the state file's `lag` member before the event is
emitted and marked `warned` only after the ledger accepted it; while the breach
lasts nothing more is emitted; when it clears, one `note`
(`state: "recovered"`) is emitted and the marker removed. Delivery is a single
background pass started by a timer (`SUBSTRATE_DOCS_LAG_CHECK_S`, default `60`,
floor `15`, ceiling `3600`), so a breach is announced even when nobody reads
`/slo`, and `GET /slo` and `GET /metrics` only read the verdicts: they never emit
or write a state file, and answer from the in-memory state without waiting on
the state-file hydrate (the first read after a boot can show no datasets until
the timer's first pass, which runs at start, has loaded it). Each emit has a 5 s
deadline that counts as a failure; a failed delivery is retried no sooner than
60 s later; and a failing emit or save is logged and never fails a trigger or a
read. With `SUBSTRATE_DOCS_TRIGGER_LAG_MIN=0` and no marker left behind a pass
finds nothing owed and does nothing. The timer is stopped at shutdown, and the
pass in flight is awaited inside the same two-second bound as the other flushes.

The dedupe is best effort, not exactly-once. With `SUBSTRATE_DOCS_STATE_FILE`
unset the markers live in the process and a restart can warn again; a failed
state write is logged and swallowed, so a lost write can do the same; a crash
between the emit and the second write, or an emit that finished after its
deadline, can repeat one warning. A warning is never silently lost.

What this does **not** prove. The offline golden harness proves the pipeline,
not relevance. Freshness proves the corpus was refreshed recently, not that it
is at the repository HEAD: HEAD is known only to the post-merge hook, so a hook
that never fired leaves no trigger and no lag. The lag signal catches the
other failure, a trigger the server accepted that never became an ingest (a
refused ingest, a plane outage, a crash); a trigger counts as landed only when
a recorded version carries both its commit and its content hash. A state file
without the new members loads exactly as before, and a run that never accepted
a trigger writes none. The row reads `insufficient-data` until a dataset has a
recorded ingest and `unconfigured` when both thresholds are 0.

Rollback. Setting `SUBSTRATE_DOCS_TRIGGER_LAG_MIN=0` in the substrate-mcp
environment and restarting it (an operator step; nothing in the repo changes the
host) stops recording and judging triggers; members already in the file are
ignored and a marker left behind clears with one `note`. Freshness itself has
no off switch: with `SUBSTRATE_DOCS_FRESHNESS_MAX_AGE_H=0` too the age is only
reported, but the `docs.freshness` row (`unconfigured`) and the `/metrics`
gauges still appear for any dataset with a recorded version. Removing them
means reverting the code.

### Skills-sync degradation

The Phase 22 sync unit is not yet live, so no fast-forward evidence
exists. Until the first real fast-forward, the `agent-skills` refresh
emits one `warning` (`payload.action: "docs.ingest"`, reason
`skills-sync-not-live`) and search serves `agent-skills` from its last
pinned version with `pin_age_ms` on those citations. No silent staleness:
the pin age travels in the reply. The evidence reaches the server as the
sync tick's merge-trigger for `agent-skills` (uplift-2 R6: the trigger
flips the tracker, even where it is a no-checkout noop), so from the
first delivered trigger on, `agent-skills` citations stop carrying
`pin_age_ms` for that process. No new timer, no new surface; when the
operator flips the sync unit live, no code change is needed.

## Credentials

`LIGHTRAG_URL` and `LIGHTRAG_API_KEY` live only in the server env file
(`/etc/substrate/substrate.env`); `substrate-mcp` reads them. No command in this doc
prints a credential value.

## Rehearsal

Every behavior above is proven against in-process fakes: citation shape, redacted
response shapes (multipart upload, `meta_fields`, parse, list-by-id
status, delete, the three retrieval knobs, `chunk_method` on create),
explicit-`dataset_ids`, `<= 10` results, citation shape, redacted
snippets, untrusted framing, URL-listing event, empty-plus-reason
errors, all six refusals, image stripping, hash idempotency,
resolve-by-name, create-on-miss with the pinned model, both degradation
arms, the v1 → v2 state file, pins surviving a restart, both caches and
their invalidation, the prune on and off, and the 202 contract. The fake
fails any retrieval missing `dataset_ids`, a JSON upload body and the
pre-R6 poll route. Live proof (first probe, discovery/creation, real
ingest, real served search) is operator-gated — see
`docs/runbooks/docs-proof.md`.

Since uplift-3 N5 the fake also serves a question-aware answer per dataset
(`answer`) and records how many retrievals overlapped (`maxInFlight`),
which is how the fan-out, the budget and the per-dataset isolation are
proven (`docs-search.test.ts`).

## Golden questions (uplift-3 N5)

`scripts/docs-golden.ts` scores a docs search against
`fixtures/docs-golden/*.json` — per question: the datasets, the expected
source URLs (and commits), graded relevance, and the thresholds the
fixture must meet. Scores: precision@k, recall of the expected URLs, NDCG
from the grades over the distinct cited URLs, citation provenance
coverage (share of citations whose commit is a recorded one), commit
match, and a redaction check (no citation field changes under the
redactor; no `forbidden` string appears). Two tiers share the scorer:

- **Offline** (`bun run docs:golden`, and `scripts/docs-golden.test.ts` in
  CI): the real `searchDocs` over an in-process docs fake that retrieves by
  lexical overlap from the sanitized corpus in
  `fixtures/docs-golden/corpus/` (`packages/mcp-server/src/docs-golden.ts`,
  inside the package because the store lock lets nothing outside import
  the fake). It proves scope isolation, provenance, ordering, the cap,
  redaction of a planted placeholder and the scorer — not relevance;
  every committed fixture must pass its thresholds.
- **Live** (with `SUBSTRATE_URL` and `SUBSTRATE_TOKEN` exported: `bun run docs:golden -- --live`,
  opt-in): `POST /docs/search` only; scores are printed, never asserted.
  It refuses (exit 3) when a fixture's `corpus_manifest.sha256` is not the
  corpus on disk (`--manifest` prints it), when a fixture carries no
  operator-attested `corpus_manifest.dataset_commit`, or when a live
  citation's `dataset_commit` is not that pin — so a score is only ever
  read against the corpus it was written for. Without the two variables
  it exits 2 with a usage line and opens no socket.

See `fixtures/docs-golden/README.md` for the fixture shape.

### Live canary (uplift-4 S7, opt-in)

`bun scripts/docs-eval.ts --live --emit --fixtures fixtures/docs-golden` is the canary a daily staged timer
runs (`infra/vps/substrate-docs-canary.{service,timer}`; shipped, **not**
installed by any code). Unlike plain `--live` it asserts: every fixture goes
through the loopback `POST /docs/search` as `omp` (bearer from
`SUBSTRATE_TOKEN_OMP`, first entry of a list, else the tokens dir, else
`SUBSTRATE_TOKEN`), is scored with the offline tier's scorer (expected sources,
commit pins, redaction) and must also cite only the attested
`dataset_commit`. A table is printed and the exit status is 0 (all pass),
1 (a regression), 2 (refused: not configured), 3 (could not run: stale
fixtures or manifest, search refused or unreachable, or a degraded answer —
an outage is the SLO's to report, not a regression; nothing is posted) or 4
(all pass but the dedupe record could not be cleared).

It refuses by name, exit 2 with no socket opened, unless both
`SUBSTRATE_DOCS_CANARY=1` and `SUBSTRATE_DOCS_CANARY_MANIFEST` are set, and
when `SUBSTRATE_URL` (default loopback) is not a loopback address. The manifest
is a JSON file `{"sha256": "<bun scripts/docs-golden.ts --manifest>",
"dataset_commit": "<commit the corpus was ingested under>"}` that the
operator writes after ingesting `fixtures/docs-golden/corpus/`; its `sha256`
must equal the corpus on disk. On a regression it posts one `warning` as
`substrate` (`payload.action: "docs.canary"`, fixture ids and metric names
only) when the failing set differs from the one recorded in
`SUBSTRATE_DOCS_CANARY_STATE` (default `/var/lib/substrate/docs-canary-last.json`);
a failed post keeps the old record, so the next run posts again. The record is
written through a temp file and a rename. It is
read-only against the docs plane and uses no key of its own.

Since v1.7 phase 70 the same run also asks the self-supervised golden set (the titles, headings and opening
sentences of this checkout's `docs/`, see [`corpus-eval.md`](corpus-eval.md)) of the same `POST /docs/search`, up to 200
questions, but only when `SUBSTRATE_CORPUS` is `on` in the canary's environment (`substrate.env` reaches it through the unit's
`EnvironmentFile`): with it off nothing was ingested, so the canary sends no extra search and runs the fixtures alone, as before.
After the fixtures it prints `golden recall@5 <value> over <n> questions`, posts one `note` as `substrate`
(`payload.action: "docs.canary"`, `golden_recall5`, `golden_asked`) on every run that measured it, and carries
`golden_recall5` in the regression `warning` when it posts one. The server turns a stored report into the
`corpus.golden_recall5` gauge when `SUBSTRATE_CORPUS` is on. A recall under `SUBSTRATE_DOCS_SLO_RECALL5` (default 0.6) makes the
run exit 1 and names the flag on stderr; it does not post a warning of its own. The recall is not measured, with a line on
stderr and no change to the exit code, when the checkout has no `docs/` to ask about or any question failed or came back
degraded: a recall over only the answered questions would read better than it is. It is only meaningful once this
repository's documents are in the corpus under the name `SUBSTRATE_DOCS_EVAL_REPO` (default
`swcstudiospace/agent-substrate`); before that every question misses.

Seeding the corpus and its pins (do this BEFORE enabling the canary). Search
adds `dataset_commit` to a citation only from a dataset's recorded version
(the `versions` list of `SUBSTRATE_DOCS_STATE_FILE`); `docs ingest` stores
documents and ingest records but records no version. The only route that
records a version is a merge-trigger job (`recordDocsVersion` in the refresh),
and the route runs one only for `agent-substrate`, from the checkout's configured
roots, and for `agent-skills` once `SUBSTRATE_AGENT_SKILLS_ROOT` names a checkout;
for every other dataset the trigger is a noop. The fixtures use `agent-substrate`,
`programming-desk` and `agent-skills`, so the `programming-desk` pin cannot come from
an HTTP route and is written by the operator.
Pick one commit value `COMMIT` (a release SHA is fine) and use it everywhere:

1. Make the pages ingestible: set `SUBSTRATE_DOCS_INGEST_ROOTS` on substrate-mcp
   to include `fixtures/docs-golden/corpus/` (repo-relative roots) and restart
   it; the datasets must already exist on the plane (`docs ingest` refuses
   `unknown-dataset`; the merge-trigger creates `agent-substrate` on a miss).
2. For every file under `fixtures/docs-golden/corpus/<dataset>/<slug>.md`, from
   the checkout: `substrate docs ingest --dataset <dataset> --path
   fixtures/docs-golden/corpus/<dataset>/<slug>.md --source-url
   https://example.com/<dataset>/<slug> --commit COMMIT`. Each call prints
   `key=value` lines (`status=ingested`, or `unchanged`/`replaced`); any other
   status is a refusal to fix first. The source URLs and `COMMIT` must be exactly
   those, since the fixtures expect them.
3. Record one version per dataset. Stop substrate-mcp (it reads the state file
   once at start and rewrites it on every save), and in the state file's
   `versions` member add, per dataset name, a one-element list
   `{"dataset": "<name>", "dataset_id": "<the plane's id for it>", "version":
   "v1", "commit": "COMMIT", "content_sha256": "<sha256 of the corpus
   manifest or any non-empty hash>", "ingested_at": "<ISO time>"}`, keeping
   the existing members; then start substrate-mcp. (For `agent-substrate`
   alone a `POST /docs/merge-trigger?wait=1` with `commit` = `COMMIT` records
   the version itself, but it ingests the checkout's roots.)
4. Verify before enabling: `POST /docs/search` as `omp` with a fixture's
   question and its `datasets`, and check that every chunk carries
   `dataset_commit` equal to `COMMIT` and the expected `source_url`. A chunk
   without `dataset_commit` means that dataset still has no pin.
5. Write the manifest `{"sha256": "<bun scripts/docs-golden.ts --manifest>",
   "dataset_commit": "COMMIT"}`; uncomment `SUBSTRATE_DOCS_CANARY=1` and set
   `SUBSTRATE_DOCS_CANARY_MANIFEST` on the drop-in; run the unit once
   (`systemctl start substrate-docs-canary.service`), read the journal, then
   `systemctl enable --now substrate-docs-canary.timer`.

The canary scores commit expectations against the attested `COMMIT` (the
committed fixtures keep stating `golden-v1` for the offline tier). A missing or
unreadable manifest, or a citation without `dataset_commit` (no pin), is a
named setup failure: exit 3, a line on stderr, nothing posted. Rollback:
`systemctl disable --now substrate-docs-canary.timer`, remove the two lines
(the job then exits 2 by itself) and delete the unit files.
