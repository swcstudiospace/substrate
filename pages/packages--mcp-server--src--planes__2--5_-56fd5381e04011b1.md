<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/5)","sourcesHash":"09e6f75291e32f32d1194c6d7911ea20a79d5a2d34e0c60672bb9667b1b68f38","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts"]} -->
# packages/mcp-server/src/planes (2/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the MCP server's external plane clients, document refresh, and Iceberg lakehouse format and schema code.

## Interface

`packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient` returning a `DatabendClient` with `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`, plus `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `followDatabendPages`, `parseQueryRows`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, and `databendOp`; the client methods delegate to the internal `queryWorker`, `probeWorker`, `searchWorker`, and `coverageWorker` functions. `packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`, with `GreptimeQuery` and `IngestFn` as injected function types. `packages/mcp-server/src/planes/docs-wire.ts` exports only types and `DEFAULT_RETRIEVAL_KNOBS`: `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`. `packages/mcp-server/src/planes/hindsight.ts` exports `hindsightOp`, `hindsightBankPrefixFromEnv`, `hindsightFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, `retryOperation`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, and `deleteBank`, all returning `HindsightResult<​T>` except the throwing guards noted below. `packages/mcp-server/src/planes/iceberg-format.ts` exports `IcebergFormatError`, `encodeAvro`, `decodeAvro`, `encodeParquet`, and `decodeParquet`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `LEDGER_PERIODS_TABLE`, `ANCHOR_VERDICTS`, `NonDevnetAnchorError`, `ledgerPeriodRows`, and `writeLedgerPeriods`. `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, and `schemaDiffProblem`. `packages/mcp-server/src/planes/iceberg-test-support.ts` exports `MemoryBucket` and `fakeCatalog` for tests.

## Contracts

In `packages/mcp-server/src/planes/databend.ts`, a null config makes `query`, `search`, and `coverage` return `{ ok: false, reason: "not-configured" }` without calling fetch; an already-aborted signal returns `timeout` before sending. `sendQuery` classifies 401/403 as `auth`, status above 499 as `unavailable`, other non-ok as `bad-response`, and thrown causes via `classifyThrown` as `breaker-open`, `timeout`, `unavailable`, or `bad-response`. `followDatabendPages` throws on cyclic, excessive, mismatched-id, non-`Succeeded`/`Running`, errored, or oversized pagination, and `resolveDatabendNextUri` throws for any `next_uri` whose resolved or decoded pathname does not contain `/v1/query/`. `parseQueryRows` returns null unless the body state is `Succeeded`, error is null or undefined, and schema and data are arrays with non-empty string column names. `buildSearchSql` clamps limit to 1..50 via `clampSearchLimit`, escapes LIKE wildcards, and drops unknown `kind` filters via `clampWarehouseHitKind`; `coverageWorker` maps missing view, stale-docs, and provenance rows to 0 without failing the whole result. In `packages/mcp-server/src/planes/doc-refresh.ts`, `pollAgentEvents` catches a throwing query and returns `{ events: [], cursor: since, held: true }`; `loadCursor` returns the fallback for missing, unreadable, or malformed files; `DebounceCoalescer.observe` keeps the first `firstAt` and replaces only `latest`, and `due` removes expired entries; `DocRefresher.refreshDoc` retries up to `maxAttempts`, aborts an attempt after `attemptTimeoutMs`, and on exhaustion records to the injected `DeadLetterStore` and returns `dead-lettered`. In `packages/mcp-server/src/planes/hindsight.ts`, `retainMemories` throws on an empty item list or any missing `document_id` and `recallBank` throws on an empty query; other functions return `HindsightResult` failures classified by `statusKind` and `transportError`, with array-valued FastAPI `detail` suppressed in `errorMessage`. `ensureBank` caches only successful bank keys in `ensuredBanks`. In `packages/mcp-server/src/planes/iceberg-format.ts`, readers and writers throw `IcebergFormatError` for truncated data, unsupported Avro codecs, union mismatches, required Parquet columns with null values, wrong cell types, non-`PAR1` files, and files whose footer `created_by` is not the module constant. In `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`, `ledgerPeriodRows` calls `assertDevnetRpcUrl`, throws `NonDevnetAnchorError` for a non-devnet anchor row, and throws `TypeError` for a period that is not exactly one hour, has an empty root, or has a negative or non-safe-integer count; `writeLedgerPeriods` skips the port call when there are no rows. `schemaDiffProblem` in `packages/mcp-server/src/planes/iceberg-schema.ts` returns a string for duplicate ids or names, dropped, renamed, retyped, or nullability-changed released columns, and for new columns that are required or reuse an id at or below the highest released id.

## Connections

`packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and `DatabendConfig` and `DEFAULT_DATABEND_DATABASE` from `../config.ts`. `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node `fs`, `crypto`, and `path`, plus `canonicalJson` from `../event.ts`, `DeadLetterStore` from `../event-dead-letter.ts`, `outboxBackoffMs` from `../outbox-file.ts`, `redact` from `../redact.ts`, and `SubstrateEvent` from `../types.ts`. `packages/mcp-server/src/planes/hindsight.ts` depends only on `redact` from `../redact.ts` besides injected fetch. `packages/mcp-server/src/planes/iceberg-format.ts` depends on Node `zlib`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` depends on `assertDevnetRpcUrl` and `ChainVerdict` from `@​substrate/ledger` and `AnchorRow` from `../greptime.ts`. `packages/mcp-server/src/planes/iceberg-schema.ts` depends on types from `packages/mcp-server/src/planes/iceberg-format.ts` and `LEDGER_PERIODS_TABLE` from `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`. `packages/mcp-server/src/planes/iceberg-test-support.ts` depends on `S3Like` from `../blob-store-s3.ts` and `createRestCatalog` from `packages/mcp-server/src/planes/iceberg.ts`, which is outside the given source.

## Review notes

Check that new Databend reasons stay within `DATABEND_REASONS`, that `next_uri` handling still rejects encoded separators and foreign query ids before any credentialed GET, and that SQL builders still escape via `escapeDatabendString` or `escapeLikeTerm`. Check that Hindsight bank names still go through `bankForSurface` and the prefix filter in `hindsightBanksFromEnv`, that `ensureBank` cache invalidation via `forgetEnsuredBank` and `deleteBank` is preserved, and that error messages still pass server detail through `redact` with array detail suppressed. Check that `DebounceCoalescer` still anchors the window at the first event, that `storeCursor` keeps the temp-file plus rename write, and that `DocRefresher` still dead-letters after the final attempt. Check that Iceberg column ids in `packages/mcp-server/src/planes/iceberg-schema.ts` remain stable and additive per `schemaDiffProblem`, and that Parquet and Avro changes keep the writer and reader bounds in `packages/mcp-server/src/planes/iceberg-format.ts` symmetric.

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
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`
- `packages/mcp-server/src/corpus/reconcile.ts`

## Files

- `packages/mcp-server/src/planes/databend.ts`
- `packages/mcp-server/src/planes/doc-refresh.ts`
- `packages/mcp-server/src/planes/docs-wire.ts`
- `packages/mcp-server/src/planes/hindsight.ts`
- `packages/mcp-server/src/planes/iceberg-format.ts`
- `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`
- `packages/mcp-server/src/planes/iceberg-schema.ts`
- `packages/mcp-server/src/planes/iceberg-test-support.ts`
