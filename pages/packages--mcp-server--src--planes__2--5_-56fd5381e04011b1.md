<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"ff6bcf003ff4db153631697d190a343bef14b9c2a9e9ee8f0b554579822f6f08","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/planes/databend-sources.ts","packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's clients and source readers for Hindsight, the Databend warehouse, document retrieval, and Greptime-driven document refresh.

## Interface

- `packages/mcp-server/src/planes/hindsight.ts` exports `HindsightConfig`, `HindsightResult<​T>`, `HindsightError`, and `FetchLike`. Configuration is derived by `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, and `hindsightBanksFromEnv`; bank names are derived by `bankForSurface`. Operations include `probeHealth`, `probeVersion`, `ensureBank`, `forgetEnsuredBank`, `clearEnsuredBanks`, `listBanks`, `bankStats`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, `deleteBank`, consolidation and operation-retry helpers, `send`, and the operation label function `hindsightOp`. Callers supply a config and may inject `fetchImpl`, timeouts, and abort signals.
- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient`, whose `DatabendClient` interface provides `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`. It also exports warehouse constants `WH_TABLES`, `WH_VIEWS`, `DATABEND_REASONS`, search limits, SQL builders `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, and `buildAndaRecallWorstSql`, plus `ledgerChainSql`, `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, and `databendOp`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports `DatabendSourceRow`, `DatabendSourceValue`, `LedgerEnvRecord`, and `MirrorSourceTable`. Its readers cover Postgres memory, graph, and tool-receipt tables; ledger events, anchors, Anda decisions, recall runs, and settlements; cache snapshots; Hindsight bank statistics; Anda relations; formation, salience, FSM, and DLQ journals or files; and health snapshots. Pure exported mappers include `cacheKeyClassOf`, `cacheSnapshotRowsFromKeys`, `andaSettlementFromPayload`, `andaRelationFromDocument`, `andaFormationDeadFromLine`, `andaSalienceFromLine`, `andaFormationQueueFromLine`, `andaFsmTransitionFromLine`, `andaFormationFromJournals`, `syncDlqFromLine`, and `andaFsmSnapshotFromHealth`. It also exports `readAllPages`, `countSourceRows`, and `bumpWarehouseGeneration`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`. Its injected interfaces are `GreptimeQuery`, which receives SQL and a cursor, and `IngestFn`, which receives a `SingleDocRefreshPlan` and an optional `AbortSignal`. Results use `DocRefreshEvent`, `PollResult`, and `RefreshOutcome`.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only shared types and defaults: `DocsChunk`, `RetrievalKnobs`, `DEFAULT_RETRIEVAL_KNOBS`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`.

## Contracts

- `packages/mcp-server/src/planes/databend-sources.ts` validates row limits as integers from 1 through 200,000 and offsets as non-negative safe integers before interpolation. Postgres reads use fixed SELECT statements, a single-connection Bun SQL client, statement and connection-derived deadlines, and always attempt to close the client. `readAllPages` stops on a short page and deduplicates by the supplied key, retaining the first occurrence. Ledger, cache, Hindsight, relation, journal, DLQ, and health readers return `null` for specified unconfigured or unreadable cases; Postgres and configured ledger reads propagate thrown errors. `countSourceRows` uses the same `MIRROR_SOURCE_FROM` fragment as the corresponding mirrored read, including the memory filter excluding rows whose `superseded_by` starts with `forgotten:`. Cache scans are capped by key count, page count, rounds, and deadline. Journal and DLQ readers retain at most the newest 10,000 lines and count malformed nonblank lines. Formation folding applies queue actions in file order and then lets dead-letter rows override state, attempts, and timestamp.
- `packages/mcp-server/src/planes/databend.ts` returns `{ ok: false, reason }` rather than rejecting from its client workers. Without configuration, `sendQuery` returns `not-configured` before fetching; an already-aborted signal returns `timeout`. Search clamps limits to 1–50 and returns no hits for blank text. `followDatabendPages` throws for excessive pages or rows, cyclic paths, mismatched query identifiers, non-query-API paths, encoded traversal sequences, and incomplete terminal states. `parseQueryRows` returns rows only for a `Succeeded` body with a valid schema and data arrays. Coverage reads views and auxiliary doc counts independently, substituting zero when those individual reads fail.
- `packages/mcp-server/src/planes/doc-refresh.ts` maps only `file.edit` and `file-change` rows with a usable document identity and cursor. A failed poll returns `held: true`, no events, and the unchanged cursor. The coalescer keeps the first event time for a document while replacing its latest event, so `due()` emits at most one item per document per window. `DocRefresher` retries until `maxAttempts`, aborts an attempt after its timeout, and then records an `exhausted` dead-letter event instead of throwing for that document.
- `packages/mcp-server/src/planes/hindsight.ts` returns `HindsightResult` for HTTP and transport failures, but `retainMemories` throws for an empty item list or missing `document_id`, and `recallBank` throws for an empty query. `ensureBank` caches only successful bank setup keyed by URL and bank. `listBanks` fails the whole listing on a failed page, while recall skips malformed result entries and caps retained hits per bank. Document reads translate 404 to `null`; document deletion translates 404 to `false`.

## Connections

- `packages/mcp-server/src/planes/databend-sources.ts` depends on Bun `SQL` and `RedisClient`, Node filesystem and path APIs, `../cache.ts` for `WAREHOUSE_GEN_KEY`, `../redact.ts`, `../index-store.ts` for Postgres settings, and this directory's `hindsight.ts` for bank configuration and inventory reads.
- `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and `DatabendConfig` plus `DEFAULT_DATABEND_DATABASE` from `../config.ts`.
- `packages/mcp-server/src/planes/doc-refresh.ts` depends on `../event.ts` for canonical JSON, `../event-dead-letter.ts` for `DeadLetterStore`, `../outbox-file.ts` for backoff, `../redact.ts`, and `../types.ts`.
- `packages/mcp-server/src/planes/hindsight.ts` depends only on `../redact.ts` internally and otherwise uses injected fetch implementations.
- `packages/mcp-server/src/planes/docs-wire.ts` has no imports in the shown source.

## Review notes

- Check that any new source SELECT, warehouse table, view, or exported mapper keeps column names, ordering, limits, and completeness counts aligned across `packages/mcp-server/src/planes/databend-sources.ts` and `packages/mcp-server/src/planes/databend.ts`.
- Check pagination changes for termination, duplicate handling, query-identifier binding, and rejection of paths outside `/v1/query/`.
- Check failure changes against each module's distinct behaviour: Databend client results use closed reasons, several source readers return `null`, Postgres reads throw, document refresh holds its cursor, and Hindsight retains two explicit throwing guards.
- Check changes to bank-prefix filtering, ensured-bank caching, per-bank recall caps, cursor persistence, debounce timing, and journal parsing, because these encode ordering and deduplication behaviour in code rather than in the type signatures.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anchor.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
- `packages/mcp-server/src/anda-write-journal.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
- `packages/mcp-server/src/canary-golden.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/claude-mem-governance.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

## Files

- `packages/mcp-server/src/planes/databend-sources.ts`
- `packages/mcp-server/src/planes/databend.ts`
- `packages/mcp-server/src/planes/doc-refresh.ts`
- `packages/mcp-server/src/planes/docs-wire.ts`
- `packages/mcp-server/src/planes/hindsight.ts`
