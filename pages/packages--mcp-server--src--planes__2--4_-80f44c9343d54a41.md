<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/4)","sourcesHash":"187afef7324bcd0ea0c17d2641578c5a9ed8a7be188e95e1fec25e64476a789d","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts"]} -->
# packages/mcp-server/src/planes (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements derived-store and lakehouse planes, event-driven document refresh, and the pure wire, format, and schema helpers they share.

## Interface

- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient`, returning `configured`, `query`, `probe`, `search`, `coverage`, and `snapshot`. It also exports pure SQL builders including `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, and `buildAndaRecallWorstSql`, plus `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `databendOp`, `DATABEND_REASONS`, `WH_TABLES`, and `WH_VIEWS`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`. Polling and refreshing receive injected `GreptimeQuery` and `IngestFn` functions.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only shared types `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`, plus `DEFAULT_RETRIEVAL_KNOBS`.
- `packages/mcp-server/src/planes/hindsight.ts` exports configuration readers `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, and `hindsightBanksFromEnv`; bank helpers `bankForSurface`, `ensureBank`, `forgetEnsuredBank`, `listBanks`, and `bankStats`; memory and document operations including `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, and `deleteBank`; and probes `probeHealth` and `probeVersion`.
- `packages/mcp-server/src/planes/iceberg-format.ts` exports `encodeAvro`, `decodeAvro`, `encodeParquet`, `decodeParquet`, `IcebergFormatError`, and column and row types.
- `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `ledgerPeriodRows` and `writeLedgerPeriods`; `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, and `schemaDiffProblem`.
- `packages/mcp-server/src/planes/iceberg.ts` exports `loadIcebergSettings`, `createRestCatalog`, `Lakehouse`, `IcebergError`, `batchProperty`, snapshot limits, and compaction limits. `packages/mcp-server/src/planes/iceberg-test-support.ts` exports test doubles `MemoryBucket` and `fakeCatalog`.

## Contracts

- Databend workers return `{ ok: true, … }` or `{ ok: false, reason }`, where `reason` is one of `DATABEND_REASONS`; a null configuration returns `not-configured` without calling fetch. Pagination rejects cyclic, oversized, mismatched-query, non-terminal, or out-of-API page chains through the internal `databend:` error path, classified as `bad-response`.
- Doc refresh returns `held: true` with the original cursor when its query throws. `DocRefresher` retries until `maxAttempts`, aborts attempts after `attemptTimeoutMs`, and then records an `exhausted` dead-letter entry.
- Hindsight operations return `HindsightResult<​T>`, except `retainMemories` and `recallBank` throw for empty item lists, missing `document_id`, or an empty query. A missing recall results array returns `invalid-response`.
- Avro and Parquet readers throw `IcebergFormatError` for unsupported codecs, truncated data, damaged sync markers, unsupported footer types, and files whose `created_by` value differs from this writer’s value.
- `ledgerPeriodRows` throws for malformed hourly periods and non-devnet anchor rows. `Lakehouse.append` returns `present` for an empty or identically digested batch and throws `IcebergError` with rule `batch` when the same key has different content.

## Connections

- `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and `DatabendConfig` and `DEFAULT_DATABEND_DATABASE` from `../config.ts`.
- `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node filesystem, crypto, and path modules, plus `canonicalJson`, `DeadLetterStore`, `outboxBackoffMs`, `redact`, and `SubstrateEvent` from sibling modules.
- `packages/mcp-server/src/planes/hindsight.ts` depends only on `redact` from `../redact.ts` besides its injected fetch implementation.
- `packages/mcp-server/src/planes/iceberg.ts` depends on `S3Like`, `canonicalJson`, the format and schema modules, and `plane-kit.ts`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` depends on `assertDevnetRpcUrl` and `ChainVerdict` from `@​substrate/ledger` and `AnchorRow` from `../greptime.ts`.

## Review notes

- Check Databend SQL interpolation, identifier validation, search escaping, and `next_uri` resolution together; credentials are attached to followed pages.
- Check changes to closed reason sets, HTTP classification, timeout and abort wiring, and coverage’s per-view fallback to zero.
- Check cursor persistence, debounce expiry, `oldestPendingCursor`, retry counting, and dead-letter fields when refresh behaviour changes.
- Check Hindsight bank-prefix filtering, ensured-bank caching and invalidation, recall caps, and redaction or truncation of error text.
- Check Iceberg schema changes against `schemaDiffProblem`: released columns retain id, name, type, and nullability, and additions must be nullable with unused higher ids.
- Check lakehouse object-before-commit ordering, snapshot assertions, batch digest handling, 64-bit snapshot-id serialisation, and that maintenance planning and application do not delete bucket objects.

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
