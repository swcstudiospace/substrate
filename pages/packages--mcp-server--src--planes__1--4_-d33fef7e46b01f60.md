<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/4)","sourcesHash":"72f75f440cd4121dc024911429d5601d9fa88c9159c6a18c16250a44fb7dd727","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements outbound data-plane clients and warehouse ETL helpers for the MCP server, covering the Anda/KIP nexus, ClickHouse, hosted cloud copies, and Databend row/source handling.

## Interface

- `packages/mcp-server/src/planes/anda-types.generated.ts` exports only wire types: `KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `KipOperationResult`, `KipErrorObject`, `KipReceipt`, `ObserveReceipt`, `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.
- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, and `MAX_ANDA_COMMAND_CHARS`. `createAndaClient` returns a `NexusPort` plus `snapshot()`.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `ClickHouseArgumentError`, `assertReadOnlyStatement`, `assertTable`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, and `parseClickHouseMode`.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`.
- `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`; `packages/mcp-server/src/planes/databend-rows.ts` exports row builders, hashing, escaping, and validation helpers including `buildInsertSql`, `buildInsertSqlBatches`, `contentHashOf`, and `eventWarehouseRow`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports paged and direct source readers such as `readAllPages`, `readMemorySource`, `readGraphSource`, `readEventsSource`, `readCacheSnapshotSource`, `readAndaFormationSource`, `readDlqSource`, and `bumpWarehouseGeneration`. Callers outside the shown files are not described here.

## Contracts

- `packages/mcp-server/src/planes/anda.ts` validates space names against `/^[a-z0-9][a-z0-9_-]{0,79}$/`, rejects empty or over-limit text, queries, and commands with `input-refused`, rejects invalid spaces with `space-refused`, and returns `not-configured` without sending when config is null. Individual methods catch exceptions and map them via `classify` to `breaker-open`, `timeout`, or `unavailable`. The `journaled` wrapper reports a thrown cause to `onWrite` and then rethrows it. Interpolated KIP field values pass through `escapeField`.
- KIP responses must match `isKipResponse`; `outcome_unknown`, empty-result-with-error, and per-operation failures map through `mapError` and `opFailure`. `forget` maps a missing element to `{ forgotten: false }`; `maintain` returns `bad-response` unless all four settlement counts are present; `exportDigest` returns `bad-response` even after a successful `EXPORT CAPSULE`; `exactRead` returns `not-configured` unless `exactRead === true` and `input-refused` for IDs not matching `^([CE])-[0-9]+$`.
- `packages/mcp-server/src/planes/clickhouse.ts` throws `ClickHouseArgumentError` from `assertTable` and `assertReadOnlyStatement` before delegating to `PlaneCore.run`. `query` slices results to `maxResultRows`; limits are clamped to `CLICKHOUSE_MAX_RESULT_ROWS`. `BatchInserter.flushTable` drops batches on `skipped`, otherwise requeues them capped by `maxBuffered` and increments `dropped` for overflow.
- `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` for non-postgres index URLs, missing fallback URLs, non-http(s) Databend URLs while not `off`, `enforce` without a local URL unless allowed, non-loopback/non-`cloud-tls` endpoints, and `cloud-tls` indexes without exactly `sslmode=verify-full`.
- `packages/mcp-server/src/planes/cloud.ts` records `lastFailure` on failed non-`overloaded` results, preserves it on skipped outcomes, and clears it on success. `readPlaced` returns the cloud value only when placement routes there and the result is `ok`; otherwise it calls `local`, except that a `CloudWriteRefused` error from cloud is swallowed into the local path. `revive` starts at most one probe and respects `reprobeMs` unless forced.
- `packages/mcp-server/src/planes/databend-rows.ts` throws on invalid identifiers, mismatched row key sets, empty column sets, invalid batch sizes, and non-finite numbers. `buildInsertSql` returns `null` for zero rows.
- `packages/mcp-server/src/planes/databend-sources.ts` throws on invalid limits and offsets. Several ledger, cache, Hindsight, journal, DLQ, and health readers return `null` on missing configuration or read failure instead of throwing; `readAllPages` deduplicates by `keyOf`, keeping the first occurrence.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability` for `BreakerOpenError` and `PlaneFetch`, on `../anda/fsm.ts` for lifecycle and operation transitions, on `../anda/port.ts` for the port contract and scopes, and on `packages/mcp-server/src/planes/anda-types.generated.ts` for KIP types.
- `packages/mcp-server/src/planes/clickhouse.ts` depends on `packages/mcp-server/src/planes/plane-kit.ts` for `PlaneCore`, `FakeGate`, mode and URL parsing, and error types.
- `packages/mcp-server/src/planes/cloud-settings.ts` depends on `../db-endpoints.ts` and `packages/mcp-server/src/planes/plane-kit.ts`; `packages/mcp-server/src/planes/cloud.ts` depends on `../dataplane-router.ts`, `../db-endpoints.ts`, `../fabric/status.ts`, and `packages/mcp-server/src/planes/plane-kit.ts`.
- `packages/mcp-server/src/planes/databend-cloud.ts` depends on `packages/mcp-server/src/planes/cloud.ts` and `packages/mcp-server/src/planes/databend.ts`; `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`; `packages/mcp-server/src/planes/databend-sources.ts` depends on `bun` SQL/Redis, `node:fs/promises`, `node:path`, and modules for cache, redaction, index storage, and Hindsight.

## Review notes

- For `packages/mcp-server/src/planes/anda.ts`, check KIP verb tokenisation, read/write journaling classification, FSM operation counting, receipt parsing, and any change to reason mapping or escaping order. For `packages/mcp-server/src/planes/anda-types.generated.ts`, check only regeneration consistency against the shown header pins.
- For `packages/mcp-server/src/planes/clickhouse.ts`, check `stripNoise` handling of literals and comments, the forbidden-word scan, prefix enforcement, limit clamping, and `BatchInserter` cap behaviour.
- For `packages/mcp-server/src/planes/cloud-settings.ts` and `packages/mcp-server/src/planes/cloud.ts`, check endpoint classification, `verify-full` enforcement, reprobe throttling, timeout classification, and fallback behaviour in `readPlaced`.
- For `packages/mcp-server/src/planes/databend-rows.ts`, check NUL-joined hash parts, SQL escaping order, identifier validation, and timestamp fallbacks. For `packages/mcp-server/src/planes/databend-sources.ts`, check shared read/count predicates, paging deduplication, body and line caps, malformed-row counting, and every `null`-versus-throw boundary.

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

- `packages/mcp-server/src/planes/anda-types.generated.ts`
- `packages/mcp-server/src/planes/anda.ts`
- `packages/mcp-server/src/planes/clickhouse.ts`
- `packages/mcp-server/src/planes/cloud-settings.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/databend-cloud.ts`
- `packages/mcp-server/src/planes/databend-rows.ts`
- `packages/mcp-server/src/planes/databend-sources.ts`
