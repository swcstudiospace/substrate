<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/4)","sourcesHash":"5929de21df8f776917cc9904abe02c92fe450749bdd2a94e1c7449b3eeae144d","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements outbound plane clients, hosted-copy routing, and Databend warehouse row/source handling for the mcp-server.

## Interface

- `packages/mcp-server/src/planes/anda-types.generated.ts` exports only wire types, including `KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `KipOperationResult`, `RecallRequest`, `ForgetRequest`, `NexusHealth`, and `SettlementReport`.
- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `andaOp`, `AndaClientConfig`, `AndaSnapshot`, `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, and `MAX_ANDA_COMMAND_CHARS`. `createAndaClient` returns `health`, `executeKip`, `observe`, `recall`, `revise`, `forget`, `probe`, `attention`, `maintain`, `exportDigest`, `exactRead`, and `snapshot`.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane.insertRows`/`query`, `BatchInserter`, `ClickHousePort`, `createFakeClickHousePort`, `createClickHousePort`, `startClickHousePlane`, `assertReadOnlyStatement`, `assertTable`, `ClickHouseArgumentError`, and row/time limits.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `loadCloudPlaneSettings` and `CloudPlaneSettings`. `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane.read`/`cloudSnapshot`/`revive`, `readPlaced`, and `CLOUD_REPROBE_MS`. `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`, whose returned client delegates `query`, `search`, and `coverage` through `readPlaced` while `probe` and `snapshot` remain local.
- `packages/mcp-server/src/planes/databend-rows.ts` exports `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports paged and direct readers for memory, graph, ledger, cache, Hindsight, journal, DLQ, and Anda health data, plus payload/line parsers and `bumpWarehouseGeneration`. Callers outside the given source are not shown.

## Contracts

- In `packages/mcp-server/src/planes/anda.ts`, a null config makes methods return `not-configured`; `exactRead` also requires `config.exactRead === true`. Space names must match `SPACE_PATTERN`; text, query, and constructed command lengths are checked against exported maxima. Interpolated KIP fields pass through `escapeField`, replacing backslash, quote, CR, and LF. Methods catch thrown causes and classify them as `breaker-open`, `timeout`, or `unavailable`. `maintain` returns `bad-response` unless all four settlement counts are finite numbers; `exportDigest` returns `bad-response` even after a settled `EXPORT CAPSULE` operation.
- In `packages/mcp-server/src/planes/clickhouse.ts`, `assertTable` requires `^[a-z][a-z0-9_]{0,63}$` plus the configured prefix. `assertReadOnlyStatement` strips comments and single-quoted literals, rejects empty, multi-statement, non-`SELECT`/`WITH`, and forbidden-word statements by throwing `ClickHouseArgumentError`. `ClickHousePlane` caps `maxResultRows` at `CLICKHOUSE_MAX_RESULT_ROWS` and slices query results to that limit. `BatchInserter.flushTable` rebuffers failed batches up to `maxBuffered`, counts excess or skipped rows in `dropped`, and returns without throwing from `flush`.
- In `packages/mcp-server/src/planes/cloud-settings.ts`, invalid hosted URLs, missing fallback configuration, non-`verify-full` cloud Postgres, and wrong URL schemes throw `PlaneConfigError`. In `packages/mcp-server/src/planes/cloud.ts`, `CloudPlane.run` preserves `lastFailure` for skipped outcomes, clears it on success, and `revive` allows one in-flight probe subject to `reprobeMs`.
- In `packages/mcp-server/src/planes/databend-rows.ts`, `buildInsertSql` returns `null` for zero rows and throws for empty columns, invalid identifiers, non-finite numbers, or differing row key sets. `contentHashOf` joins kind and parts with NUL separators. `scrubCapped` applies `redact` before slicing.
- In `packages/mcp-server/src/planes/databend-sources.ts`, limits must be integers from 1 to 200,000 and offsets safe non-negative integers. Several ledger, cache, Hindsight, journal, and DLQ readers return `null` on absent configuration or unreadable input; journal and DLQ parsers skip blank lines and count malformed lines.

## Connections

- `packages/mcp-server/src/planes/anda.ts` imports `BreakerOpenError` and `PlaneFetch` from `@​substrate/observability`, FSM helpers from `../anda/fsm.ts`, and port types from `../anda/port.ts`. It sends `GET .` and `POST kip` through the injected fetch.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `plane-kit.ts`, `db-endpoints.ts`, `dataplane-router.ts`, and `fabric/status.ts`. The live ClickHouse port uses HTTP `POST /?query=...`, `POST /` with query parameters, and `GET /ping`.
- `packages/mcp-server/src/planes/databend-sources.ts` uses Bun `SQL` and `RedisClient`, Node filesystem APIs, `redact`, cache keys, and Hindsight inventory functions. It reads Postgres tables, ledger `/v1/sql`, Dragonfly keys, local JSONL files, and `[link removed]`.

## Review notes

- Check KIP envelope construction, `languageFor` verb mapping, per-operation failure mapping, FSM operation counting, and any change to missing-space or missing-element handling.
- Check `stripNoise` against escaped quotes, doubled quotes, and comment markers inside literals before changing `assertReadOnlyStatement`.
- Check that hosted fallback still preserves caller abort signals and per-call deadlines in `withWarehouseCloud` and `readPlaced`.
- Check warehouse changes against identifier validation, key-set equality, batch chunking, content-hash inputs, and source limit/offset validation.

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

- `packages/mcp-server/src/planes/anda-types.generated.ts`
- `packages/mcp-server/src/planes/anda.ts`
- `packages/mcp-server/src/planes/clickhouse.ts`
- `packages/mcp-server/src/planes/cloud-settings.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/databend-cloud.ts`
- `packages/mcp-server/src/planes/databend-rows.ts`
- `packages/mcp-server/src/planes/databend-sources.ts`
