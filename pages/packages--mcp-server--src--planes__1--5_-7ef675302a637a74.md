<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"d5f76881a53d4917bcdbfbf44de8d507f6367810419745c5bb9499c07f116f25","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the external data-plane clients and warehouse ETL helpers used to talk to the Anda Nexus, ClickHouse, hosted cloud copies, and Databend sources.

## Interface

- `packages/mcp-server/src/planes/anda-types.generated.ts` exports only wire types: `KipExecuteRequest`, `KipRequestEnvelope`, `KipResponse`, `KipOperation`, `KipOperationResult`, `KipReceipt`, `ObserveReceipt`, `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SettlementReport`, and related unions.
- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `kipVerb`, `kipReadOnly`, `kipNamesWriteVerb`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, and the `MAX_ANDA_*_CHARS` limits. `createAndaClient` returns a `NexusPort` plus `snapshot()`.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `ClickHouseArgumentError`, `assertReadOnlyStatement`, `assertTable`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, `parseClickHouseMode`, and row/time constants.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`. `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`. `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`.
- `packages/mcp-server/src/planes/databend-rows.ts` exports pure row builders: `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, `eventWarehouseRow`, and caps.
- `packages/mcp-server/src/planes/databend-sources.ts` exports source readers such as `readAllPages`, `readMemorySource`, `readGraphSource`, `readEventsSource`, `readCacheSnapshotSource`, `readAnda*Source`, `readHindsightBankStatsSource`, `bumpWarehouseGeneration`, and row-mapping helpers.

## Contracts

- `packages/mcp-server/src/planes/anda.ts` returns `NexusResult` objects instead of throwing from its public methods; thrown causes are mapped by `classify` to `breaker-open`, `timeout`, or `unavailable`. A null config returns `not-configured`. Space names must match `SPACE_PATTERN`; text, query, and command lengths are capped. Interpolated KIP fields pass through `escapeField`, which escapes backslash, quote, CR, and LF. `executeOps` checks command length, builds one envelope, and records operation outcomes only through accepted FSM transitions.
- `packages/mcp-server/src/planes/clickhouse.ts` throws `ClickHouseArgumentError` before mode handling for empty, multi-statement, non-`SELECT`/`WITH`, or forbidden-word statements after `stripNoise` removes comments and string contents. `assertTable` requires the configured prefix and a lowercase identifier pattern. `ClickHousePlane` clamps `maxResultRows` to `CLICKHOUSE_MAX_RESULT_ROWS` and slices query results. `BatchInserter.flushTable` drops buffered rows on `skipped`, otherwise requeues them up to `maxBuffered` and counts drops in `dropped`.
- `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` naming only the variable when URL scheme, fallback, mode, endpoint class, or `verify-full` checks fail.
- `packages/mcp-server/src/planes/cloud.ts` preserves `lastFailure` across `skipped` and `overloaded` outcomes, clears it on success, and throttles `revive()` by `reprobeMs` and an in-flight probe. `readPlaced` falls back to `local()` unless placement routes first to the plane store and the cloud read succeeds.
- `packages/mcp-server/src/planes/databend-rows.ts` throws on invalid identifiers, non-finite numbers, empty column sets, and mismatched row keys. `contentHashOf` NUL-joins parts before SHA-256.
- `packages/mcp-server/src/planes/databend-sources.ts` validates limits and offsets, returns `null` for several unconfigured or fail-soft sources, caps ledger body and journal lines, and dedupes paged reads by key with first occurrence winning.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability`, `../anda/fsm.ts`, and `../anda/port.ts`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `./plane-kit.ts`; cloud files also use `../db-endpoints.ts`, `../dataplane-router.ts`, and `../fabric/status.ts`.
- `packages/mcp-server/src/planes/databend-cloud.ts` depends on `../config.ts`, `./cloud.ts`, and `./databend.ts`.
- `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`. `packages/mcp-server/src/planes/databend-sources.ts` depends on `bun`, `node:fs/promises`, `node:path`, `../cache.ts`, `../index-store.ts`, `../redact.ts`, and `./hindsight.ts`.

## Review notes

- Check any change to `packages/mcp-server/src/planes/anda.ts` verb tokenisation (`KIP_TOKEN`, `kipVerb`, `kipNamesWriteVerb`) against string literals, comments, `?`/`$`/`.` tokens, and unterminated constructs, because it drives read/write journaling classification.
- Check `onWrite` journaling: `reportWrite` swallows hook exceptions, `journaled` rethrows the original cause after reporting, dry-run `forget` is not journaled, and known reads skip `executeKip` events.
- Check timeout layering in `packages/mcp-server/src/planes/anda.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend-cloud.ts`, especially combined caller and deadline signals.
- Check `packages/mcp-server/src/planes/databend-sources.ts` fixed SELECT column lists and `MIRROR_SOURCE_FROM` sharing between reads and counts; interpolated limit/offset values must stay integer-validated.
- Treat `packages/mcp-server/src/planes/anda-types.generated.ts` as generated input; verify regeneration rather than hand-editing its shapes.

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
