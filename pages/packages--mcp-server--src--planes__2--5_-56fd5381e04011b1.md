<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"877a904c46356c65eee3538eecf556f71915c471f6fa0d4bbac22854cdef08ab","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/planes/databend-sources.ts","packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the MCP server's clients and adapters for Databend, Hindsight, document retrieval, and Greptime-driven document refresh.

## Interface

`packages/mcp-server/src/planes/databend-sources.ts` exports bounded source readers: `readAllPages`, `readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `hasToolReceiptsSource`, `readToolReceiptsSource`, `countSourceRows`, `readEventsSource`, `readAnchorsSource`, `readAndaDecisionsSource`, `readAndaRecallRunsSource`, `readAndaSettlementsSource`, `readCacheSnapshotSource`, `readHindsightBankStatsSource`, `readAndaRelationsSource`, `readAndaFormationDeadSource`, `readSalienceJournalSource`, `readFormationQueueJournalSource`, `readFsmTransitionJournalSource`, `readAndaFormationSource`, `readDlqSource`, `readAndaFsmSnapshotSource`, and `bumpWarehouseGeneration`. It also exports row-mapping helpers including `cacheKeyClassOf`, `cacheSnapshotRowsFromKeys`, `andaSettlementFromPayload`, `andaRelationFromDocument`, `andaFormationDeadFromLine`, `andaSalienceFromLine`, `andaFormationQueueFromLine`, `andaFsmTransitionFromLine`, `andaFormationFromJournals`, `syncDlqFromLine`, and `andaFsmSnapshotFromHealth`, plus `DatabendSourceRow`, `DatabendSourceValue`, `LedgerEnvRecord`, `MirrorSourceTable`, and `CACHE_SNAPSHOT_MAX_KEYS`. Within the shown code, these are called by the exported readers themselves; external sync callers are not shown.

`packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient`, `DatabendClient`, `DatabendConfig`-based configuration handling, `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `followDatabendPages`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, `parseQueryRows`, `databendOp`, `MAX_SEARCH_LIMIT`, `DEFAULT_SEARCH_LIMIT`, `SNIPPET_CHARS`, `MAX_DATABEND_PAGES`, and `MAX_DATABEND_ROWS`. The client exposes `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`.

`packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, debounce and retry constants, `DocRefreshEvent`, `RefreshOutcome`, `GreptimeQuery`, `PollResult`, `SingleDocRefreshPlan`, `IngestFn`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, `RefresherOptions`, and `DocRefresher`.

`packages/mcp-server/src/planes/docs-wire.ts` exports only shared types and `DEFAULT_RETRIEVAL_KNOBS`: `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`.

`packages/mcp-server/src/planes/hindsight.ts` exports `HindsightConfig`, `HindsightResult`, `HindsightError`, bank helpers `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, `RELATION_BANK_SURFACE`, operations `hindsightOp`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, `deleteBank`, and consolidation/operation helpers `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, and `retryOperation`. Within the shown code, `databend-sources.ts` calls `hindsightFromEnv`, `listBanks`, `bankStats`, `bankForSurface`, and `RELATION_BANK_SURFACE`.

## Contracts

In `packages/mcp-server/src/planes/databend-sources.ts`, Postgres and ledger readers throw on unreadable stores, while ledger, cache, Hindsight, relations, journal, DLQ, and FSM readers return `null` for specified unconfigured, unreadable, malformed, or failed cases. `assertLimit` accepts only integers from 1 to 200,000; `assertOffset` accepts only non-negative safe integers. `MIRROR_SOURCE_FROM` supplies the same `FROM` predicates to mirrored reads and `countSourceRows`; the memory predicate excludes rows whose `superseded_by` starts with `forgotten:`. `pgSelect` creates a single-connection Bun SQL client, applies a deadline, converts cell values through `toSourceValue`, and closes the client in a `finally` block. Ledger reads cap response bodies, redact error text, and map absent `hash`/`prev` to empty strings in `readEventsSource`. Cache scanning deduplicates keys, caps rounds and keys, and returns `null` on errors. Journal and DLQ readers skip blank lines, skip malformed lines, and count those malformed lines.

In `packages/mcp-server/src/planes/databend.ts`, unconfigured clients return `{ ok: false, reason: "not-configured" }`; `query`, `probe`, `search`, and `coverage` return result objects rather than exposing worker return shapes directly. HTTP and thrown failures are classified into the closed `DATABEND_REASONS` set. `followDatabendPages` rejects cyclic, excessive, mismatched-query, non-`Succeeded`, errored, or non-query-API pagination results. `parseQueryRows` returns rows only for a `Succeeded` body with schema and data arrays. Search clamps limits to 1..50 and escapes string and LIKE-pattern values.

In `packages/mcp-server/src/planes/doc-refresh.ts`, `pollAgentEvents` returns `held: true`, no events, and the unchanged cursor when its query throws. `loadCursor` falls back on missing, unreadable, or malformed cursor files; `storeCursor` writes through a temporary file and rename and reports failures to stderr. `DebounceCoalescer` keeps the first window start and replaces only the latest event. `DocRefresher` aborts timed-out ingest attempts, retries with `outboxBackoffMs`, and records exhausted work through the injected `DeadLetterStore`.

In `packages/mcp-server/src/planes/hindsight.ts`, most operations return `HindsightResult` values; `retainMemories` throws for an empty item list or an item without `document_id`, and `recallBank` throws for an empty query. `ensureBank` caches only successful bank setup, keyed by URL and bank. `listBanks` bounds pages, bank count, bank-id length, and marks truncation when its bounds are reached.

## Connections

`packages/mcp-server/src/planes/databend-sources.ts` depends on Bun `SQL` and `RedisClient`, Node filesystem and path APIs, `../cache.ts`, `../redact.ts`, `../index-store.ts`, and `./hindsight.ts`. `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and Databend configuration/defaults from `../config.ts`. `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node filesystem/crypto/path APIs, `../event.ts`, `../event-dead-letter.ts`, `../outbox-file.ts`, `../redact.ts`, and `../types.ts`. `packages/mcp-server/src/planes/hindsight.ts` depends on `../redact.ts` and caller-injected fetch implementations. `packages/mcp-server/src/planes/docs-wire.ts` has no imports in the shown source.

## Review notes

Check that any new source predicate is added through `MIRROR_SOURCE_FROM` when its count must match its read, and that interpolated limits, offsets, and timestamps remain validated or re-rendered before reaching SQL. Check Databend pagination changes against query-id anchoring, `next_uri` origin/path restrictions, page/row bounds, and terminal-state handling. Check Hindsight changes for bank-prefix filtering, ensured-bank cache invalidation, response-shape narrowing, and status classification. Check doc-refresh changes for cursor advancement, pending-window behaviour, retry exhaustion, abort handling, and injected-writer boundaries.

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
