<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/4)","sourcesHash":"e17ff4adb5095c65a310a6f1154b225cecc9db7438acdf77a6985fe6f827bea0","sourceSha":"9684c8ff4d6b394254d0a4a457d02a68fdc0f925","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts"]} -->
# packages/mcp-server/src/planes (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements client and format layers for external data planes, covering warehouse queries, document refresh, memory storage, and an Iceberg lakehouse.

## Interface

- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient` (returning `configured`, `query`, `probe`, `search`, `coverage`, `snapshot`), plus `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `databendOp`, `followDatabendPages`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, and `parseQueryRows`. Its client methods dispatch to internal workers sharing `DatabendState`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`; `DocRefresher.refreshDue` calls `refreshDoc`, which calls the injected `IngestFn` and `DeadLetterStore.record`.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only types (`DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, `RetrievalOutcome`) and `DEFAULT_RETRIEVAL_KNOBS`.
- `packages/mcp-server/src/planes/hindsight.ts` exports env helpers (`hindsightFromEnv`, `hindsightBankPrefixFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`), `hindsightOp`, `probeHealth`, `probeVersion`, `ensureBank`, `forgetEnsuredBank`, `clearEnsuredBanks`, `listBanks`, `bankStats`, `bankConfig`, `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, `retryOperation`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, and `deleteBank`, all taking an injectable `FetchLike`.
- `packages/mcp-server/src/planes/iceberg-format.ts` exports `IcebergFormatError`, `encodeAvro`, `decodeAvro`, `encodeParquet`, and `decodeParquet`. `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, and `schemaDiffProblem`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `ledgerPeriodRows` and `writeLedgerPeriods`, the latter calling the former and then `IcebergTablePort.append`.
- `packages/mcp-server/src/planes/iceberg.ts` exports `IcebergError`, `loadIcebergSettings`, `createRestCatalog`, `batchProperty`, and `Lakehouse` (`health`, `table`, `batches`, `append`, `planMaintenance`, `applyMaintenance`). `packages/mcp-server/src/planes/iceberg-test-support.ts` exports `MemoryBucket` and `fakeCatalog`, which constructs a real `createRestCatalog` client over an in-memory handler.

## Contracts

- In `packages/mcp-server/src/planes/databend.ts`, a null config makes `sendQuery` and the search/coverage workers return `{ok:false, reason:"not-configured"}`; failures return one of `DATABEND_REASONS`. `parseQueryRows` returns null unless state is `Succeeded`, error is null/undefined, and schema/data are arrays with non-empty string names. `followDatabendPages` throws on cyclic `next_uri`, more than `MAX_DATABEND_PAGES` pages, more than `MAX_DATABEND_ROWS` rows, mismatched query ids, non-terminal states, or a `next_uri` failing `resolveDatabendNextUri` validation. `clampSearchLimit` bounds limits to 1..50 with default 10.
- In `packages/mcp-server/src/planes/doc-refresh.ts`, `pollAgentEvents` catches query errors and returns `{events:[], cursor:since, held:true}`. `DebounceCoalescer.due` releases an entry only after `windowMs` from its first observation; `observe` updates only the latest event. `DocRefresher.refreshDoc` retries until `maxAttempts`, then records to the dead-letter store and returns `dead-lettered`; each attempt races ingest against a timeout that aborts its signal.
- In `packages/mcp-server/src/planes/hindsight.ts`, most operations return `HindsightResult` rather than throwing for HTTP/transport failures, but `retainMemories` throws on an empty item list or missing `document_id`, and `recallBank` throws on an empty query. `ensureBank` caches only successful ensures in the module-level `ensuredBanks` set.
- In `packages/mcp-server/src/planes/iceberg.ts`, `Lakehouse.append` returns `present` for empty rows or a repeated key with identical digest, and throws `IcebergError` with rule `batch` for a reused key with different content. `checked` throws rule `schema` when `schemaDiffProblem` reports a problem or column counts differ. Commits send `assert-table-uuid` and `assert-ref-snapshot-id` requirements; a 409 from the catalog becomes rule `conflict`. `packages/mcp-server/src/planes/iceberg-format.ts` throws `IcebergFormatError` for unsupported Avro codecs, truncated data, values not fitting their type, and Parquet files whose `created_by` is not its own constant.

## Connections

`packages/mcp-server/src/planes/databend.ts` imports `PlaneFetch` from `@​substrate/observability` and `DatabendConfig`/`DEFAULT_DATABEND_DATABASE` from `../config.ts`. `packages/mcp-server/src/planes/doc-refresh.ts` imports `canonicalJson`, `DeadLetterStore`, `outboxBackoffMs`, `redact`, and `SubstrateEvent` from sibling modules and Node `fs`/`crypto`/`path`. `packages/mcp-server/src/planes/hindsight.ts` imports only `redact`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` imports `assertDevnetRpcUrl`/`ChainVerdict` from `@​substrate/ledger` and `AnchorRow` from `../greptime.ts`. `packages/mcp-server/src/planes/iceberg.ts` imports `S3Like`, `canonicalJson`, the format and schema modules, and `plane-kit.ts`; `packages/mcp-server/src/planes/iceberg-test-support.ts` wires `MemoryBucket` and `fakeCatalog` to that catalog client.

## Review notes

Check reason classification and pagination bounds when changing `packages/mcp-server/src/planes/databend.ts`, cursor advancement and pending-cursor handling when changing `packages/mcp-server/src/planes/doc-refresh.ts`, the `ensuredBanks` cache lifecycle and per-bank recall cap when changing `packages/mcp-server/src/planes/hindsight.ts`, and additive-only schema evolution plus snapshot-id JSON handling when changing `packages/mcp-server/src/planes/iceberg-schema.ts`, `packages/mcp-server/src/planes/iceberg-format.ts`, or `packages/mcp-server/src/planes/iceberg.ts`.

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
- `packages/mcp-server/src/planes/iceberg.ts`
