<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"fb7408a31600a7395b6d7cf7181321303233f2055a3dc91fdce076fef5f87082","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/mcp-server/src/planes/databend-sources.ts","packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides plane clients, warehouse source readers, a document-refresh pipeline, and shared docs wire types for the MCP server.

## Interface

`packages/mcp-server/src/planes/databend-sources.ts` exports `DatabendSourceValue`, `DatabendSourceRow`, `LedgerEnvRecord`, `MirrorSourceTable`, `CACHE_SNAPSHOT_MAX_KEYS`, `readAllPages`, Postgres readers (`readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `hasToolReceiptsSource`, `readToolReceiptsSource`, `countSourceRows`), ledger readers (`readEventsSource`, `readAnchorsSource`, `readAndaDecisionsSource`, `readAndaRecallRunsSource`, `readAndaSettlementsSource`), cache helpers (`cacheKeyClassOf`, `cacheSnapshotRowsFromKeys`, `readCacheSnapshotSource`, `bumpWarehouseGeneration`), Hindsight/relations readers (`readHindsightBankStatsSource`, `andaRelationFromDocument`, `readAndaRelationsSource`), journal/DLQ parsers and readers (`andaSettlementFromPayload`, `andaFormationDeadFromLine`, `readAndaFormationDeadSource`, `andaSalienceFromLine`, `andaFormationQueueFromLine`, `andaFsmTransitionFromLine`, `readSalienceJournalSource`, `readFormationQueueJournalSource`, `readFsmTransitionJournalSource`, `andaFormationFromJournals`, `readAndaFormationSource`, `syncDlqFromLine`, `readDlqSource`), and health helpers (`andaFsmSnapshotFromHealth`, `readAndaFsmSnapshotSource`). No external call sites are shown; internal calls include `pgSelect` serving the Postgres readers and `ledgerQuery` serving the ledger readers.

`packages/mcp-server/src/planes/databend.ts` exports `DATABEND_REASONS`, `DatabendReason`, `WH_TABLES`, `WH_VIEWS`, `WhView`, `ledgerChainSql`, `WarehouseHit`, `WAREHOUSE_HIT_KINDS`, `WarehouseHitKind`, `WarehouseSearchOptions`, `clampWarehouseHitKind`, `WarehouseTableCoverage`, `WarehouseCoverage`, `DatabendSnapshot`, `SearchWorkerResult`, `DatabendClient`, `DatabendDeps`, `MAX_SEARCH_LIMIT`, `DEFAULT_SEARCH_LIMIT`, `SNIPPET_CHARS`, `databendOp`, `MAX_DATABEND_PAGES`, `MAX_DATABEND_ROWS`, `followDatabendPages`, `escapeDatabendString`, `clampSearchLimit`, `SEARCH_KIND_ORDER`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, `parseQueryRows`, and `createDatabendClient`; the client exposes `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`.

`packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, debounce/attempt/backoff constants, `DocRefreshEvent`, `RefreshOutcome`, `GreptimeQuery`, `PollResult`, `SingleDocRefreshPlan`, `IngestFn`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, `RefresherOptions`, and `DocRefresher`. `packages/mcp-server/src/planes/docs-wire.ts` exports only types/constants: `DocsChunk`, `RetrievalKnobs`, `DEFAULT_RETRIEVAL_KNOBS`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`. `packages/mcp-server/src/planes/hindsight.ts` exports `HindsightConfig`, env/bank helpers (`hindsightOp`, `hindsightBankPrefixFromEnv`, `hindsightFromEnv`, `hindsightBanksFromEnv`, `BANK_SURFACE_ALIASES`, `bankForSurface`, `RELATION_BANK_SURFACE`), result/error types, `send`, health/version probes, bank operations (`ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `bankConfig`, consolidation/operation helpers, `deleteBank`), memory operations (`retainMemories`, `recallBank`), and document operations (`getDocument`, `deleteDocument`, `patchDocumentTags`).

## Contracts

In `packages/mcp-server/src/planes/databend-sources.ts`, limits must be integers from 1 to 200,000 and offsets safe non-negative integers; violations throw. Postgres statements use fixed column lists with interpolated limit/offset after validation, `readToolReceiptsSource` re-renders `since` through `Date.toISOString()`, and `MIRROR_SOURCE_FROM` is shared by mirror reads and `countSourceRows`, including excluding `memory_entries` rows whose `superseded_by` starts with `forgotten:`. `pgSelect` opens one connection, applies a deadline, converts cells through `toSourceValue`, and always attempts close. `readAllPages` stops on a short page and deduplicates by the supplied key, first occurrence winning. Ledger readers return `null` when `GREPTIME_URL` is absent; otherwise HTTP, non-JSON, body-error, timeout, and oversized-body conditions throw, with response text passed through `redact` and truncated. Cache, Hindsight-relations, journal, DLQ, formation, and FSM snapshot readers catch errors and return `null`; journal/DLQ readers keep only the newest 10,000 lines, skip blanks, and count malformed lines. Settlement, relation, dead-letter, salience, queue, and FSM parsers return `null` for malformed or identity-less records; the dead-letter parser omits `text`.

In `packages/mcp-server/src/planes/databend.ts`, `createDatabendClient` returns `not-configured` without sending when config is `null`; workers return `{ok:false, reason}` for classified failures rather than exposing raw bodies. Reasons are closed to `DATABEND_REASONS`, classified from HTTP status, abort/timeout names, breaker markers, redirect code, page-HTTP markers, and `databend:` pagination errors. `databaseName` accepts only plain identifiers, falling back to `DEFAULT_DATABEND_DATABASE`. `buildSearchSql` escapes LIKE and string literals, clamps limits to 1–50, applies surface filters only to memory/event branches, and orders by title match, kind order, then `updated_at DESC`. `parseQueryRows` accepts only `Succeeded` bodies with string-named schema columns and array rows. `followDatabendPages` requires declared query-id continuity, only follows resolved `/v1/query/` paths, rejects encoded dot/separator traversal, cycles, more than 1,000 pages or 1,000,000 rows, non-terminal states, and incomplete final pages. Coverage counts views and stale/provenance queries fail-soft to 0 after the table query succeeds.

In `packages/mcp-server/src/planes/doc-refresh.ts`, `pollAgentEvents` catches query failures and returns `{events:[], cursor:since, held:true}`; successful polls advance only to the maximum mapped cursor. `rowToDocEvent` requires a listed kind, a numeric cursor, and a doc/path source. `loadCursor` falls back on missing or malformed files; `storeCursor` writes a pid temp file then renames it, catching failures to stderr. `DebounceCoalescer.observe` does not restart a pending window, `due` removes expired entries, and `oldestPendingCursor` exposes the smallest pending cursor. `DocRefresher` retries through `outboxBackoffMs`, aborts timed-out attempts, records exhausted docs through `DeadLetterStore` with reason `exhausted`, and returns `refreshed` or `dead-lettered` outcomes.

In `packages/mcp-server/src/planes/hindsight.ts`, most operations return `HindsightResult` rather than rejecting; `retainMemories` throws for empty items or missing `document_id`, and `recallBank` throws for an empty query. Error messages use only string `detail` values, redacted and truncated. `hindsightFromEnv` returns `null` unless URL and API key are present; `hindsightBanksFromEnv` drops banks outside the configured prefix. `ensureBank` caches only successes by URL plus bank; `listBanks` bounds pages, banks, and page count and fails the whole listing on a failing page.

## Connections

`packages/mcp-server/src/planes/databend-sources.ts` depends on Node filesystem/path APIs, Bun `SQL` and `RedisClient`, `WAREHOUSE_GEN_KEY` from `packages/mcp-server/src/cache.ts`, `redact` from `packages/mcp-server/src/redact.ts`, index-pool helpers from `packages/mcp-server/src/index-store.ts`, and Hindsight helpers from `packages/mcp-server/src/planes/hindsight.ts`. `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and Databend config from `packages/mcp-server/src/config.ts`. `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node filesystem/crypto/path APIs plus `canonicalJson`, `DeadLetterStore`, `outboxBackoffMs`, `redact`, and `SubstrateEvent` from sibling modules. `packages/mcp-server/src/planes/hindsight.ts` depends on `redact`.

## Review notes

Check any change to interpolated SQL, `MIRROR_SOURCE_FROM` sharing, limit/offset validation, redaction/truncation, fail-soft versus throw boundaries, and caps on pages, rows, lines, banks, and keys. For Databend paging, re-check next-URI resolution, query-id anchoring, and terminal-state handling. For doc refresh, re-check cursor advancement against pending coalesced events and DLQ recording after the final attempt. For Hindsight, re-check bank aliasing/prefix filtering, ensured-bank invalidation, and which failures return `HindsightResult` versus throw.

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
