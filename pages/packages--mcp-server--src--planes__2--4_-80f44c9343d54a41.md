<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/4)","sourcesHash":"beac1f835002ae6c2fa96a3a090f1b99a95a550e951f962b756a9c1c57edf843","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts"]} -->
# packages/mcp-server/src/planes (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's derived and external plane clients for warehouse queries, document refresh, memory recall, and the Iceberg lakehouse.

## Interface

- `packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient` returning `DatabendClient` with `query`, `probe`, `search`, `coverage`, and `snapshot`; also exports `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `databendOp`, `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, and `buildAndaRecallWorstSql`.
- `packages/mcp-server/src/planes/doc-refresh.ts` exports `FILE_CHANGE_KINDS`, `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher`, with injection through `GreptimeQuery`, `IngestFn`, and `DeadLetterStore`.
- `packages/mcp-server/src/planes/docs-wire.ts` exports only wire types: `DocsChunk`, `RetrievalKnobs`, `DEFAULT_RETRIEVAL_KNOBS`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, and `RetrievalOutcome`.
- `packages/mcp-server/src/planes/hindsight.ts` exports `hindsightOp`, `hindsightBankPrefixFromEnv`, `hindsightFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, `retryOperation`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, and `deleteBank`, all returning `HindsightResult<​T>` except the throwing guards in `retainMemories` and `recallBank`.
- `packages/mcp-server/src/planes/iceberg-format.ts` exports `IcebergFormatError`, `encodeAvro`, `decodeAvro`, `encodeParquet`, and `decodeParquet`. `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, and `schemaDiffProblem`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `ledgerPeriodRows`, `writeLedgerPeriods`, and `NonDevnetAnchorError`. `packages/mcp-server/src/planes/iceberg.ts` exports `IcebergError`, `loadIcebergSettings`, `createRestCatalog`, `Lakehouse`, `batchProperty`, and maintenance constants. `packages/mcp-server/src/planes/iceberg-test-support.ts` exports `MemoryBucket` and `fakeCatalog`.

## Contracts

- Databend workers settle to `{ ok: true, ... }` or `{ ok: false, reason }` with `reason` in `DATABEND_REASONS`; a null config returns `not-configured` before any fetch, an already-aborted signal returns `timeout`, HTTP 401/403 maps to `auth`, 5xx to `unavailable`, other non-2xx to `bad-response`, and thrown causes are classified by `classifyThrown`. `followDatabendPages` throws on cyclic, cross-query, non-terminal, errored, over-page, or over-row pagination instead of returning partial rows, and `resolveDatabendNextUri` throws for absolute, protocol-relative, backslash, encoded-dot, or non-`/v1/query/` next URIs. `parseQueryRows` returns null unless state is `Succeeded`, error is nullish, and schema names zip over array cells.
- Doc refresh maps only `FILE_CHANGE_KINDS` rows with a numeric cursor and a doc/path to events; `pollAgentEvents` returns `held: true` with the input cursor when the query throws. `DebounceCoalescer.due` releases a doc once from its first observed time without restarting the window. `DocRefresher.refreshDoc` retries through `outboxBackoffMs` up to `maxAttempts`, then records to the dead-letter store and returns `dead-lettered`.
- Hindsight classifies status through `statusKind`, suppresses array-valued FastAPI `detail`, returns `invalid-response` for missing results or banks arrays, caps recall at `MAX_RECALL_PER_BANK` after the `keep` filter, caps bank listing at `MAX_LISTED_BANKS` and `MAX_LIST_PAGES`, and throws before sending when retain has no items or any item lacks `document_id`, or when recall has an empty query.
- Iceberg format code throws `IcebergFormatError` for truncated data, unsupported codecs, unsupported Parquet writers identified by `CREATED_BY`, missing required columns, and values that do not fit their column type. `schemaDiffProblem` rejects dropped, renamed, retyped, or nullability-changed released columns and requires added columns to be nullable with unused ids past the released maximum. `Lakehouse.append` returns `present` for an empty batch or a matching digest under `batchProperty(key)`, throws `IcebergError` with rule `batch` for a different digest under the same key, returns `planned` without writes when `commit` is false, and writes data, manifest, and manifest-list objects before the catalog commit. `ledgerPeriodRows` throws `TypeError` for malformed periods and `NonDevnetAnchorError` for non-devnet anchors.

## Connections

- `packages/mcp-server/src/planes/databend.ts` depends on `PlaneFetch` from `@​substrate/observability` and `DatabendConfig` plus `DEFAULT_DATABEND_DATABASE` from `../config.ts`.
- `packages/mcp-server/src/planes/doc-refresh.ts` depends on Node `fs`, `crypto`, and `path`, plus `canonicalJson` from `../event.ts`, `DeadLetterStore` from `../event-dead-letter.ts`, `outboxBackoffMs` from `../outbox-file.ts`, `redact` from `../redact.ts`, and `SubstrateEvent` from `../types.ts`.
- `packages/mcp-server/src/planes/hindsight.ts` depends only on `redact` from `../redact.ts` besides the injected `FetchLike`.
- `packages/mcp-server/src/planes/iceberg.ts` depends on `S3Like` from `../blob-store-s3.ts`, `canonicalJson` from `../event.ts`, the format and schema modules in the same directory, and `plane-kit.ts`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` depends on `assertDevnetRpcUrl` and `ChainVerdict` from `@​substrate/ledger` and `AnchorRow` from `../greptime.ts`.

## Review notes

- Check any change to Databend SQL builders for `escapeDatabendString` or `escapeLikeTerm` coverage, database-name fallback, limit clamping, and branch filtering by `surface` and clamped `kind`; check pagination changes against query-id anchoring, final-page matching, and page/row bounds.
- Check Hindsight changes for the `ensuredBanks` cache key, invalidation in `forgetEnsuredBank` and `deleteBank`, bank-prefix filtering in `hindsightBanksFromEnv`, and status handling where 404 is a value for `getDocument` and `deleteDocument` but an error elsewhere.
- Check doc-refresh changes for cursor monotonicity, the `oldestPendingCursor` contract used by producers, and reason truncation after redaction.
- Check Iceberg changes for column-id stability in `packages/mcp-server/src/planes/iceberg-schema.ts`, the wide-integer JSON encoding in `packages/mcp-server/src/planes/iceberg.ts`, commit requirements asserting table UUID and current snapshot, and the rule that maintenance plans list unreferenced objects without deleting them.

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
