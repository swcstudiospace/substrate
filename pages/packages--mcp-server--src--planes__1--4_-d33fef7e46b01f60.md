<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/4)","sourcesHash":"630e5df35fdffa06eac275dc1c7aa2093d1e30c8d9095d7910f7f9af102098c4","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides the MCP server's adapters to external data planes: the Anda Cognitive Nexus, ClickHouse, hosted cloud copies, and the Databend warehouse ETL sources and row builders.

## Interface

`packages/mcp-server/src/planes/anda-types.generated.ts` exports only wire types: `KipExecuteRequest`, `KipRequestEnvelope`, `KipSpaceSelector`, `KipExecution`, `KipOperation`, `KipResponse`, `KipOperationResult`, `KipErrorObject`, `KipReceipt`, `ObserveReceipt`, `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.

`packages/mcp-server/src/planes/anda.ts` exports `createAndaClient(config, deps)`, which returns a `NexusPort` plus `snapshot()`; also `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, and the limits `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, `MAX_ANDA_COMMAND_CHARS`.

`packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, `parseClickHouseMode`, `assertReadOnlyStatement`, `assertTable`, `ClickHouseArgumentError`, and the `CLICKHOUSE_*` constants. `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`. `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`. `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`.

`packages/mcp-server/src/planes/databend-rows.ts` exports pure row helpers: `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, `eventWarehouseRow`, and caps `BODY_CAP_CHARS`, `INSERT_BATCH_ROWS`, `EPOCH_ISO`, `IDENTIFIER`. `packages/mcp-server/src/planes/databend-sources.ts` exports source readers such as `readAllPages`, `readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `countSourceRows`, `readEventsSource`, `readAnchorsSource`, `readCacheSnapshotSource`, `readAndaDecisionsSource`, `readAndaRecallRunsSource`, `readAndaSettlementsSource`, `readHindsightBankStatsSource`, `readAndaRelationsSource`, `readAndaFormationDeadSource`, `readAndaFormationSource`, `readDlqSource`, `readAndaFsmSnapshotSource`, and `bumpWarehouseGeneration`, plus line parsers such as `andaSettlementFromPayload`, `cacheKeyClassOf`, and `andaFormationFromJournals`.

## Contracts

The Anda client returns `NexusResult` values rather than throwing from its port methods: null config yields `not-configured`, invalid spaces yield `space-refused`, oversize or empty inputs yield `input-refused`, and thrown fetch causes are classified as `breaker-open`, `timeout`, or `unavailable`. `executeOps` rejects commands over `MAX_ANDA_COMMAND_CHARS`, builds a `kip: "2.0"` envelope in `independent` mode, and parses a KIP response body on any HTTP status before falling back to status mapping. `exactRead` returns `not-configured` unless `config.exactRead === true`, and only accepts ids matching `/^([CE])-[0-9]+$/`. `forget` maps a missing element to `{ forgotten: false }`; `maintain` returns `bad-response` unless all four settlement counts are present; `exportDigest` always ends in `bad-response` after attempting `EXPORT CAPSULE`. The `onWrite` hook is invoked synchronously after a write settles, its exceptions are swallowed, and `executeKip` skips journaling only when `kipReadOnly` holds.

In `packages/mcp-server/src/planes/clickhouse.ts`, `assertTable` and `assertReadOnlyStatement` throw `ClickHouseArgumentError` before any port call; the latter strips comments and single-quoted literals, then requires a single `SELECT` or `WITH` statement with no word from `FORBIDDEN`. `ClickHousePlane` clamps `maxResultRows` to `CLICKHOUSE_MAX_RESULT_ROWS` and slices query results to that limit. `BatchInserter.add` flushes at `maxRows` or `maxAgeMs`; a failed flush requeues rows capped at `maxBuffered`, incrementing `dropped` for overflow and for `skipped` outcomes.

`loadCloudPlaneSettings` in `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` naming only the variable when URLs, modes, fallback requirements, endpoint class, or `sslmode=verify-full` checks fail. `CloudPlane.run` in `packages/mcp-server/src/planes/cloud.ts` records `lastFailure` on failed calls except `overloaded`, clears it on success, and preserves it on skipped outcomes; `revive` starts at most one probe at a time and respects `reprobeMs` unless forced. `readPlaced` calls the local function when there is no plane, when placement does not route to the plane, or when the cloud call is not `ok`, and rethrows cloud errors except those named `CloudWriteRefused`.

In `packages/mcp-server/src/planes/databend-rows.ts`, `buildInsertSql` returns `null` for zero rows and throws on empty column sets, invalid identifiers, non-finite numbers, or differing row key sets. In `packages/mcp-server/src/planes/databend-sources.ts`, limits and offsets are validated before interpolation, ledger readers return `null` when `GREPTIME_URL` is absent, and the cache, Hindsight-relations, journal, DLQ, and healthz readers return `null` on unreadable or malformed input.

## Connections

`packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability` for `BreakerOpenError` and `PlaneFetch`, on `../anda/fsm.ts` for Nexus and operation state transitions, on `../anda/port.ts` for the `NexusPort` types, and on the generated types in the same directory. `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `./plane-kit.ts` for `PlaneCore`, modes, and errors; the cloud files also use `../db-endpoints.ts`, `../dataplane-router.ts`, and `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-cloud.ts` wraps a `DatabendClient` from `./databend.ts`. `packages/mcp-server/src/planes/databend-sources.ts` uses `bun` SQL and Redis, `node:fs/promises`, `../index-store.ts`, `../cache.ts`, `../redact.ts`, and `./hindsight.ts`. `packages/mcp-server/src/planes/databend-rows.ts` uses `node:crypto` and `../redact.ts`.

## Review notes

Check any change to `escapeField`, `kipVerb`, `kipNamesWriteVerb`, `KIP_TOKEN`, or `languageFor` against commands with quoted strings, comments, sigil-prefixed names, and write verbs after a read verb, since classification drives both journaling and language selection. Check new Anda methods for the same validation order, `space-refused` versus `input-refused` mapping, and operation counting via `recordOperation`. Check ClickHouse changes for bypasses of `assertReadOnlyStatement` or `assertTable`, and for limits changed without updating both the port parameters and the plane slice. Check cloud changes for `lastFailure` preservation, caller-signal forwarding in `withWarehouseCloud`, and timeout multiplication in `coverage`. Check Databend row and source changes for identifier validation, NUL-joined hash parts in `contentHashOf`, page deduplication in `readAllPages`, and any new reader that interpolates caller text into SQL.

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
