<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/4)","sourcesHash":"26ea84959203de23426de1cc849df7a1f26684db0f81595b62d8fd99f1c55c57","sourceSha":"9684c8ff4d6b394254d0a4a457d02a68fdc0f925","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements clients and adapters for external data planes, plus the source-reading and row-building helpers used to mirror data into the Databend warehouse.

## Interface

- `packages/mcp-server/src/planes/anda-types.generated.ts` exports KIP 2.0 wire types including `KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `KipOperationResult`, `KipReceipt`, and non-KIP types such as `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, and `SettlementReport`.
- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, and `MAX_ANDA_COMMAND_CHARS`. `createAndaClient` returns a `NexusPort` with an added `snapshot()` method.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `ClickHouseArgumentError`, `assertReadOnlyStatement`, `assertTable`, `createFakeClickHousePort`, `createClickHousePort`, `startClickHousePlane`, `parseClickHouseMode`, and row, execution, and table-prefix limits.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`.
- `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `CloudPlaneOptions`, `readPlaced`, and `CLOUD_REPROBE_MS`. `packages/mcp-server/src/planes/databend-cloud.ts` calls `readPlaced` in `withWarehouseCloud` and also exports `databendCloudConfig`.
- `packages/mcp-server/src/planes/databend-rows.ts` exports pure row helpers including `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports source readers such as `readAllPages`, `readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `countSourceRows`, `readEventsSource`, `readAnchorsSource`, `readCacheSnapshotSource`, `readAndaDecisionsSource`, `readAndaRecallRunsSource`, `readAndaSettlementsSource`, `readHindsightBankStatsSource`, `readAndaRelationsSource`, `readAndaFormationDeadSource`, journal readers, `readDlqSource`, `readAndaFsmSnapshotSource`, and `bumpWarehouseGeneration`, plus line and payload parsers.

## Contracts

- `packages/mcp-server/src/planes/anda.ts` validates space names against a lowercase slug pattern, rejects empty or over-limit text, queries, and commands, and returns `NexusResult` failures with reasons including `not-configured`, `space-refused`, `input-refused`, `bad-response`, `timeout`, `breaker-open`, and `unavailable`. Its public methods wrap work in `try`/`catch`, and `exactRead` returns `not-configured` unless `config.exactRead === true` and `input-refused` unless the id matches `^([CE])-[0-9]+$`.
- `packages/mcp-server/src/planes/clickhouse.ts` throws `ClickHouseArgumentError` for tables not matching its pattern and prefix, for empty or multi-statement SQL, and for statements not starting with `SELECT` or `WITH` or containing a forbidden word outside stripped comments and string literals. `BatchInserter.flushTable` restores failed batches up to `maxBuffered` and increments `dropped` for skipped or overflow rows.
- `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` for malformed or disallowed hosted URLs, missing companion local URLs, and a `cloud-tls` index URL without `sslmode=verify-full`.
- `packages/mcp-server/src/planes/cloud.ts` makes `readPlaced` return the local result when no plane exists, when placement does not route to the plane, or when a routed cloud call returns a non-ok result; it rethrows cloud exceptions except one whose name is `CloudWriteRefused`.
- `packages/mcp-server/src/planes/databend-rows.ts` throws on invalid identifiers, empty insert column sets, mismatched row key sets, invalid batch sizes, and non-finite numeric values. `buildInsertSql` returns `null` for an empty row list.
- `packages/mcp-server/src/planes/databend-sources.ts` throws on row limits outside `1..200_000` and on invalid offsets. Several ledger, cache, Hindsight, journal, and health readers return `null` when their URL, file, or endpoint is unavailable, while Postgres source reads propagate failures from `pgSelect`.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability`, `../anda/fsm.ts`, `../anda/port.ts`, and the generated types in `packages/mcp-server/src/planes/anda-types.generated.ts`; it calls the injected `PlaneFetch` with `AbortSignal.timeout`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `packages/mcp-server/src/planes/plane-kit.ts`; `packages/mcp-server/src/planes/cloud.ts` also depends on `../dataplane-router.ts` and `../fabric/status.ts`.
- `packages/mcp-server/src/planes/databend-cloud.ts` depends on `../config.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend.ts`.
- `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`. `packages/mcp-server/src/planes/databend-sources.ts` depends on `node:fs/promises`, `node:path`, `bun`, `../cache.ts`, `../redact.ts`, `../index-store.ts`, and `packages/mcp-server/src/planes/hindsight.ts`.

## Review notes

- Check changes to verb sets, `kipVerb`, `kipNamesWriteVerb`, and `languageFor` in `packages/mcp-server/src/planes/anda.ts` against write journaling, language selection, and the `onWrite` event fields.
- Check changes to escaping, limit constants, space validation, error mapping, FSM operation counting, and `executeOps` against every `NexusPort` method, since they share those helpers.
- Check changes to `stripNoise` and the forbidden-word list in `packages/mcp-server/src/planes/clickhouse.ts` against quoted literals, escaped quotes, line and block comments, and multi-statement input.
- Check changes in `packages/mcp-server/src/planes/cloud.ts` and `packages/mcp-server/src/planes/databend-cloud.ts` for deadline handling, caller-signal forwarding, reprobe throttling, and which failures fall back locally.
- Check changes in `packages/mcp-server/src/planes/databend-sources.ts` for fixed SELECT column lists, limit and offset validation, the shared `MIRROR_SOURCE_FROM` predicates used by reads and counts, and the distinction between readers that throw and readers that return `null`.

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
