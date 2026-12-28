<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/4)","sourcesHash":"7d7f45145d6a24a48aec4111eb4fead15cf9b4a68758752a0f74cf49aac2b551","sourceSha":"d3f293e1375f4b40c5a20a1c6fab7135ff6bc0c8","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts"]} -->
# packages/mcp-server/src/planes (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the MCP server's plane clients and helpers for Databend, Hindsight, the Iceberg lakehouse, Greptime-driven document refresh, and shared docs wire types.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/planes/databend.ts`: `createDatabendClient(config, deps)` returns `DatabendClient` with `configured`, `query`, `probe`, `search`, `coverage`, `snapshot`; also exports `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `ledgerChainSql`, `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `databendOp`, `buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, and search/coverage limits. Internal workers `queryWorker`, `probeWorker`, `searchWorker`, `coverageWorker` call `sendQuery`; no external callers are shown.
- `packages/mcp-server/src/planes/doc-refresh.ts`: `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, `DocRefresher`, `FILE_CHANGE_KINDS`, and debounce/retry constants. `DocRefresher.refreshDue` calls `refreshDoc`; the injected `IngestFn` and `GreptimeQuery` are supplied by callers not shown.
- `packages/mcp-server/src/planes/docs-wire.ts`: types only — `DocsChunk`, `RetrievalKnobs`, `DEFAULT_RETRIEVAL_KNOBS`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, `RetrievalOutcome`.
- `packages/mcp-server/src/planes/hindsight.ts`: `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, `hindsightOp`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `bankConfig`, `recoverConsolidation`, `triggerConsolidation`, `listFailedOperationIds`, `retryOperation`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, `deleteBank`, `send`, plus `HindsightResult`/`HindsightError` types. Internal `get`/`send` are used by the exported operations.
- `packages/mcp-server/src/planes/iceberg-format.ts`: `IcebergFormatError`, `encodeAvro`, `decodeAvro`, `encodeParquet`, `decodeParquet`, and `Column`/`Row`/`Cell` types.
- `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`: `ledgerPeriodRows`, `writeLedgerPeriods`, `LEDGER_PERIODS_TABLE`, `ANCHOR_VERDICTS`, `ANCHOR_PENDING_MS`, `NonDevnetAnchorError`; `writeLedgerPeriods` calls `ledgerPeriodRows` then `IcebergTablePort.append`.
- `packages/mcp-server/src/planes/iceberg-schema.ts`: `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, `schemaDiffProblem`.
- `packages/mcp-server/src/planes/iceberg.ts`: `loadIcebergSettings`, `createRestCatalog`, `Lakehouse` (`health`, `table`, `batches`, `append`, `planMaintenance`, `applyMaintenance`), `IcebergError`, `batchProperty`, snapshot/compaction constants. `Lakehouse` calls the format and schema exports above.
- `packages/mcp-server/src/planes/iceberg-test-support.ts`: `MemoryBucket`, `fakeCatalog` for tests.

## Contracts (invariants and failure behaviour the code enforces)

- Databend calls return `{ok:false, reason}` with `reason` in `DATABEND_REASONS` when unconfigured, pre-aborted, non-2xx, unparsable, or thrown; `parseQueryRows` returns null unless `state==="Succeeded"`, `error` is null/undefined, and `schema`/`data` are arrays with non-empty string names. `followDatabendPages` throws on cyclic `next_uri`, mismatched query id, non-terminal/`Running` end state, error pages, over `MAX_DATABEND_PAGES`/`MAX_DATABEND_ROWS`, or a `next_uri` failing `resolveDatabendNextUri`; `resolveDatabendNextUri` only returns the `/v1/query/` suffix. `buildSearchSql` clamps limit to 1..50 via `clampSearchLimit`, escapes terms with `escapeLikeTerm`, and falls back to `DEFAULT_DATABEND_DATABASE` for non-identifier database names.
- Hindsight operations return `HindsightResult` except `retainMemories` throwing on empty items or missing `document_id`, and `recallBank` throwing on empty query. `statusKind` maps 401/403, 404, 429, other 4xx, and 5xx; `errorMessage` only repeats string `detail`. `hindsightBanksFromEnv` drops names not starting with the configured prefix. `listBanks` fails the whole listing on a failing page and caps at `MAX_LISTED_BANKS`/`MAX_LIST_PAGES`.
- `packages/mcp-server/src/planes/doc-refresh.ts`: `pollAgentEvents` returns `held:true` with unchanged cursor on query throw. `DebounceCoalescer.due` uses `firstAt`, not latest event time. `DocRefresher.refreshDoc` retries to `maxAttempts`, then records to `DeadLetterStore` with reason `exhausted` and returns `dead-lettered`; attempt timeout aborts via `AbortController`.
- Iceberg: `schemaDiffProblem` rejects dropped/renamed/retyped/nullability-changed released columns, duplicate ids/names, reused ids, and required new columns. `Lakehouse.append` returns `present` for empty rows or matching `batchProperty(key)` digest, throws `IcebergError` rule `batch` for same key with different digest, and `planned` without writing when `commit:false`. `commitSnapshot` asserts table uuid and current snapshot id; catalog 409 becomes rule `conflict`. `decodeParquet` rejects files whose `created_by` differs, missing required columns, and unsupported null-level packing; `decodeAvro` rejects bad magic, unsupported codec, and sync mismatch.

## Connections (what it depends on)

- `packages/mcp-server/src/planes/databend.ts`: `PlaneFetch` from `@​substrate/observability`, `DatabendConfig`/`DEFAULT_DATABEND_DATABASE` from `../config.ts`, global/`deps.fetch`, `Buffer`.
- `packages/mcp-server/src/planes/doc-refresh.ts`: `node:fs`, `node:crypto`, `node:path`, `canonicalJson` from `../event.ts`, `DeadLetterStore`, `outboxBackoffMs`, `redact`, `SubstrateEvent`.
- `packages/mcp-server/src/planes/hindsight.ts`: `redact` from `../redact.ts`, injected `FetchLike`.
- `packages/mcp-server/src/planes/iceberg-format.ts`: `node:zlib` gzip/deflate.
- `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`: `assertDevnetRpcUrl`/`ChainVerdict` from `@​substrate/ledger`, `AnchorRow` from `../greptime.ts`.
- `packages/mcp-server/src/planes/iceberg.ts`: `S3Like` from `../blob-store-s3.ts`, `canonicalJson`, `node:crypto`, the iceberg-format/schema modules, `parsePlaneMode`/`parsePlaneUrl`/`PlaneConfigError` from `./plane-kit.ts`.

## Review notes (what to check when it changes)

- Check Databend reason classification in `classifyThrown` and `sendQuery` against HTTP status, abort, `BreakerOpenError`/`circuit open`, page failures, and redirects; check `next_uri` handling, SQL escaping/interpolation, and that `coverageWorker` still isolates view/stale/provenance failures per-query.
- Check Hindsight bank derivation, prefix filtering, `ensuredBanks` caching/invalidation in `forgetEnsuredBank`/`deleteBank`, 204 handling in `send`, and recall/retain shape validation.
- Check `ledgerPeriodRows` hour normalisation, period validation, `verdictOf` mapping, and `cluster:null` for `chain-unreachable`; check `schemaDiffProblem` against released columns and `Lakehouse.checked` length check.
- Check doc-refresh cursor advance only from mapped events, `oldestPendingCursor` semantics, redaction before truncation in `reasonOf`, and DLQ event construction.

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
