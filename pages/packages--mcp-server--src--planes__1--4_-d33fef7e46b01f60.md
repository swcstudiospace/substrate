<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/4)","sourcesHash":"f7bc779494f0c7670532aef91295eb0e92c0e652f038c945ed68485e4a200d38","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/4)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements external data planes for the MCP server: a Cognitive Nexus client, ClickHouse and hosted-cloud copies, and Databend warehouse row building and source reads.

## Interface

- `packages/mcp-server/src/planes/anda-types.generated.ts` exports KIP 2.0 wire types (`KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `KipOperationResult`, `KipReceipt`) plus `ObserveReceipt`, `RecallRequest`/`RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.
- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient(config, deps)`, returning a `NexusPort` object with `configured`, `health`, `executeKip`, `observe`, `recall`, `revise`, `forget`, `probe`, `attention`, `maintain`, `exportDigest`, `exactRead`, and `snapshot()`. It also exports `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, and the `MAX_ANDA_TEXT_CHARS` (20,000), `MAX_ANDA_QUERY_CHARS` (2,000), and `MAX_ANDA_COMMAND_CHARS` (8,000) limits.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, `assertReadOnlyStatement`, `assertTable`, `ClickHouseArgumentError`, `parseClickHouseMode`, and row/time limits.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`; `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`.
- `packages/mcp-server/src/planes/databend-rows.ts` exports pure row/SQL helpers: `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.
- `packages/mcp-server/src/planes/databend-sources.ts` exports paged and direct source readers (`readAllPages`, `readMemorySource`, `readGraphSource`, `readGraphEdgesSource`, `readGraphStepsSource`, `countSourceRows`, `readEventsSource`, `readAnchorsSource`, ledger, cache, Hindsight, journal, DLQ, and Anda FSM readers) and payload/line parsers.

## Contracts

- In `packages/mcp-server/src/planes/anda.ts`, a `null` config makes every method return `{ ok: false, reason: "not-configured" }` without sending; spaces must match `/^[a-z0-9][a-z0-9_-]{0,79}$/` or return `space-refused`; over-limit text, query, or command returns `input-refused`. `escapeField` escapes backslash, double quote, CR, and LF before interpolation. `executeOps` rejects any command over the limit, maps `NotFoundOrNotVisible` errors whose message starts with `MemorySpace` to `space-refused` and other operation errors to `bad-response`, and maps `outcome_unknown` envelopes to `bad-response`. `observe` requires a receipt `tx_id` and a determinable formed count, `maintain` requires all four settlement counts in the primer document or returns `bad-response`, `exportDigest` returns `bad-response` even when its operation succeeds, `exactRead` returns `not-configured` unless `config.exactRead === true` and accepts only `C-<​digits>` or `E-<​digits>` ids, and `forget` maps a missing element to `{ forgotten: false }`. The optional `onWrite` hook is invoked synchronously after writes settle, with its exceptions swallowed; dry-run `forget` and `kipReadOnly` `executeKip` calls skip journaling.
- In `packages/mcp-server/src/planes/clickhouse.ts`, `assertTable` throws `ClickHouseArgumentError` unless the name matches `^[a-z][a-z0-9_]{0,63}$` and starts with the configured prefix. `assertReadOnlyStatement` strips comments and single-quoted literals, then throws unless the remainder is a single `SELECT` or `WITH` statement containing none of the listed DDL/DML words. `ClickHousePlane` caps `maxResultRows` at 10,000. `BatchInserter.flushTable` drops the batch on a `skipped` outcome, otherwise requeues it and drops oldest rows beyond `maxBuffered`, incrementing `dropped`.
- In `packages/mcp-server/src/planes/cloud-settings.ts`, `loadCloudPlaneSettings` throws `PlaneConfigError` for a non-Postgres index URL, a hosted index without `SUBSTRATE_PG_URL`, a non-TLS/non-loopback hosted endpoint, a `cloud-tls` index without exactly `sslmode=verify-full`, a non-`off` Databend mode without an HTTP(S) URL, or `enforce` without a local Databend URL unless allowed.
- In `packages/mcp-server/src/planes/cloud.ts`, `CloudPlane.run` preserves `lastFailure` on `skipped` outcomes and clears it only on success; `revive` starts at most one probe at a time and throttles by `reprobeMs`; `readPlaced` returns the local result when the plane is absent, not routed first, or the cloud call fails, and swallows only errors named `CloudWriteRefused` from the cloud path.
- In `packages/mcp-server/src/planes/databend-rows.ts`, `buildInsertSql` returns `null` for empty rows and throws on invalid identifiers, empty column sets, non-finite numbers, or mismatched row key sets; `contentHashOf` NUL-joins parts; `scrubCapped` redacts before slicing.
- In `packages/mcp-server/src/planes/databend-sources.ts`, limits must be integers from 1 to 200,000 and offsets safe non-negative integers or the reader throws; ledger readers return `null` when `GREPTIME_URL` is absent; `readAllPages` dedupes by key with first occurrence winning; cache, Hindsight, relations, formation, and FSM-snapshot readers return `null` on missing configuration or read failure.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability` (`BreakerOpenError`, `PlaneFetch`), `../anda/fsm.ts`, and `../anda/port.ts`. `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `./plane-kit.ts`; cloud code also uses `../db-endpoints.ts`, `../dataplane-router.ts`, and `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-cloud.ts` uses `./cloud.ts` and `./databend.ts`; `packages/mcp-server/src/planes/databend-rows.ts` uses `node:crypto` and `../redact.ts`; `packages/mcp-server/src/planes/databend-sources.ts` uses `bun` (`RedisClient`, `SQL`), `node:fs/promises`, `node:path`, `../cache.ts`, `../redact.ts`, and `./hindsight.ts`.

## Review notes

- Check the KIP tokeniser and `kipVerb`/`kipNamesWriteVerb`/`kipReadOnly` together: classification drives both journaling and whether `executeKip` events are emitted.
- Check any change to error mapping in `packages/mcp-server/src/planes/anda.ts` against the closed `NexusReason` results callers receive, especially `space-refused` versus `bad-response` and the `exactRead` remapping.
- Check guard changes in `packages/mcp-server/src/planes/clickhouse.ts` with literals, comments, and doubled quotes, since `stripNoise` determines what the forbidden-word scan sees.
- Check `packages/mcp-server/src/planes/databend-sources.ts` readers for the limit/offset validation, the single-connection Postgres close in `pgSelect`, and `null`-versus-throw behaviour per source.
- `packages/mcp-server/src/planes/anda-types.generated.ts` carries a generated-file header naming its regeneration command and upstream pins; verify regenerated output matches those pins rather than editing types in place.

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
