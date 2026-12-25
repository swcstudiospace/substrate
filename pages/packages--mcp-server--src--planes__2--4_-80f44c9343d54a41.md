<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (2/4)","sourcesHash":"e06ed5ca663f36e285ff2d3b257ef2bbf7b96611c9da82bd65cde3a025a6b111","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/planes/databend.ts","packages/mcp-server/src/planes/doc-refresh.ts","packages/mcp-server/src/planes/docs-wire.ts","packages/mcp-server/src/planes/hindsight.ts","packages/mcp-server/src/planes/iceberg-format.ts","packages/mcp-server/src/planes/iceberg-ledger-periods.ts","packages/mcp-server/src/planes/iceberg-schema.ts","packages/mcp-server/src/planes/iceberg-test-support.ts","packages/mcp-server/src/planes/iceberg.ts"]} -->
# packages/mcp-server/src/planes (2/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the MCP server's external plane clients and lakehouse formats for warehouse, memory, docs-refresh, and Iceberg storage.

## Interface

`packages/mcp-server/src/planes/databend.ts` exports `createDatabendClient` (`configured`, `query`, `probe`, `search`, `coverage`, `snapshot`), SQL builders (`buildSearchSql`, `buildCoverageSql`, `buildViewCountSql`, `buildDocsStaleSql`, `buildDocsProvenanceGapSql`, `buildAndaRecallWorstSql`, `ledgerChainSql`), `followDatabendPages`, `parseQueryRows`, `escapeDatabendString`, `clampSearchLimit`, `clampWarehouseHitKind`, `databendOp`, and constants `DATABEND_REASONS`, `WH_TABLES`, `WH_VIEWS`, `WAREHOUSE_HIT_KINDS`, `MAX_SEARCH_LIMIT`, `DEFAULT_SEARCH_LIMIT`, `SNIPPET_CHARS`, `MAX_DATABEND_PAGES`, `MAX_DATABEND_ROWS`, `SEARCH_KIND_ORDER`.

`packages/mcp-server/src/planes/doc-refresh.ts` exports `rowToDocEvent`, `filterFileChangeKinds`, `pollAgentEvents`, `loadCursor`, `storeCursor`, `DebounceCoalescer`, and `DocRefresher` (`refreshDoc`, `refreshDue`), with `FILE_CHANGE_KINDS`, `DEFAULT_DEBOUNCE_WINDOW_MS`, `DEFAULT_REFRESH_MAX_ATTEMPTS`, `REFRESH_BACKOFF`. `packages/mcp-server/src/planes/docs-wire.ts` exports only types `DocsChunk`, `RetrievalKnobs`, `FetchLike`, `DocsDataset`, `DatasetListOutcome`, `RetrievalOutcome` and `DEFAULT_RETRIEVAL_KNOBS`.

`packages/mcp-server/src/planes/hindsight.ts` exports env/config helpers `hindsightFromEnv`, `hindsightBankPrefixFromEnv`, `hindsightBanksFromEnv`, `bankForSurface`, operations `hindsightOp`, `probeHealth`, `probeVersion`, `ensureBank`, `clearEnsuredBanks`, `forgetEnsuredBank`, `listBanks`, `bankStats`, `bankConfig`, `retainMemories`, `recallBank`, `getDocument`, `deleteDocument`, `patchDocumentTags`, `deleteBank`, `send`, plus `HindsightResult` types and limits. `packages/mcp-server/src/planes/iceberg-format.ts` exports `encodeAvro`/`decodeAvro`, `encodeParquet`/`decodeParquet`, `IcebergFormatError`. `packages/mcp-server/src/planes/iceberg-ledger-periods.ts` exports `ledgerPeriodRows`, `writeLedgerPeriods`, `NonDevnetAnchorError`, `LEDGER_PERIODS_TABLE`, `ANCHOR_PENDING_MS`, `ANCHOR_VERDICTS`. `packages/mcp-server/src/planes/iceberg-schema.ts` exports `LEDGER_PERIODS`, `LEDGER_EVENTS`, `RECALL_EVENTS`, `ICEBERG_TABLES`, `schemaDiffProblem`. `packages/mcp-server/src/planes/iceberg.ts` exports `loadIcebergSettings`, `createRestCatalog`, `Lakehouse` (`health`, `table`, `batches`, `append`, `planMaintenance`, `applyMaintenance`), `IcebergError`, `batchProperty`. `packages/mcp-server/src/planes/iceberg-test-support.ts` exports `MemoryBucket` and `fakeCatalog` for tests.

## Contracts

Databend workers return `{ok:true,...}` or `{ok:false,reason}` with reason in `DATABEND_REASONS`; null config returns `not-configured` without fetching. `sendQuery` classifies 401/403 as `auth`, 5xx as `unavailable`, other non-2xx as `bad-response`, abort/timeout names as `timeout`, `BreakerOpenError` or “circuit open” as `breaker-open`. `followDatabendPages` throws on cyclic, excessive, mismatched-id, non-`/v1/query/`-relative, encoded-traversal, incomplete, errored, or non-`Succeeded` terminal pages; `parseQueryRows` returns null unless state is `Succeeded`, error is nullish, and schema/data are arrays. Search limits clamp to 1..50; database names failing `^[A-Za-z_][A-Za-z0-9_]*$` fall back to `DEFAULT_DATABEND_DATABASE`.

Doc-refresh `pollAgentEvents` catches query errors to `{events:[],cursor:since,held:true}`. `storeCursor` writes `${path}.${pid}.tmp` mode `0600` in a `0700` directory then renames; `loadCursor` returns fallback on missing/unreadable/malformed data. `DebounceCoalescer.due` releases only after the first-seen window; later observes replace `latest` without resetting `firstAt`. `DocRefresher` retries via `outboxBackoffMs` up to `maxAttempts`, then records to `DeadLetterStore` with reason `exhausted` and returns `dead-lettered`.

Hindsight functions return `HindsightResult` except `retainMemories` throws on empty items or missing `document_id`, and `recallBank` throws on empty query. `ensureBank` caches only successes keyed by `${url} ${bank}`; `forgetEnsuredBank`/`deleteBank` evict. `listBanks` bounds pages, banks, and id length and fails the whole listing on a failing page.

Iceberg `schemaDiffProblem` rejects dropped/renamed/retyped/nullability-changed released columns, duplicate ids/names, reused ids, and required new columns. `Lakehouse.append` returns `present` for empty or digest-identical batches, throws `batch` for same key with different digest, writes objects before catalog commit, and asserts table UUID and current snapshot. `decodeParquet` rejects files whose footer `CREATED_BY` is not `agent-substrate iceberg-format`.

## Connections

Databend depends on `DatabendConfig`/`DEFAULT_DATABEND_DATABASE` from `../config.ts` and `PlaneFetch` from `@​substrate/observability`. Doc-refresh depends on `node:fs`, `node:crypto`, `canonicalJson`, `DeadLetterStore`, `outboxBackoffMs`, `redact`, `SubstrateEvent`. Hindsight depends only on `redact` plus injected `fetchImpl`. Iceberg files depend on `node:zlib`, `node:crypto`, `S3Like`, `canonicalJson`, `assertDevnetRpcUrl`/`ChainVerdict` from `@​substrate/ledger`, `AnchorRow`, and `plane-kit.ts` parsers.

## Review notes

Check Databend changes for credential/SQL leakage into reasons, `next_uri` origin and query-id binding, page/row caps, and timeout propagation through body reads and pagination. Check doc-refresh for cursor monotonicity, repo-prefixing in `rowToDocEvent`, coalescer starvation, and DLQ payload shape. Check Hindsight for bank-prefix filtering, `ensureBank` cache invalidation, 404 semantics, and redaction/truncation of error text. Check Iceberg for field-id stability, Avro union handling, Parquet footer ids, snapshot wide-integer string handling, and that maintenance never deletes objects.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/anchor-divergence.ts`
- `packages/mcp-server/src/anchor-run.ts`
- `packages/mcp-server/src/anchor-verify-deps.ts`
- `packages/mcp-server/src/anda-docs-producer.ts`
- `packages/mcp-server/src/anda-docs.ts`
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
- `packages/mcp-server/src/corpus/service.ts`
- `packages/mcp-server/src/corpus/testkit.ts`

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
