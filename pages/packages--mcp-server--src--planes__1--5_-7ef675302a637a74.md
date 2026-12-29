<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"786955000c432e8742475646a010b3c169e06eae8c43b982e5b30847f15186cb","sourceSha":"44567369514c06bfb4c9172b4cf0995e7397d2ad","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/claude-mem-fake.ts","packages/mcp-server/src/planes/claude-mem.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements clients, adapters, settings, and test fakes for external memory, analytics, and hosted-copy planes in `packages/mcp-server/src/planes`.

## Interface

- `packages/mcp-server/src/planes/anda.ts`: `createAndaClient(config, { fetch })` returns a `NexusPort` plus `snapshot()`; exports `andaOp`, `classify`, `asRecord`, `stringField`, `numberField`, `kipVerb`, `kipReadOnly`, `kipNamesWriteVerb`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, and text/query/command limits. Its internal `executeOps` is called by `health`, `executeKip`, `observe`, `recall`, `revise`, `forget`, `probe`, `attention`, `exportDigest`, and `exactRead`.
- `packages/mcp-server/src/planes/anda-brain.ts`: `createBrainClient(config, { fetch, now? })` returns `BrainClient` with `observe`, `forget`, `probe`, `maintain`, `ready`; `withBrain(nexus, brain, mode, report)` wraps a `NexusPort` and calls the wrapped Nexus and Brain; exports `toBrainSpace`, `brainOp`, `BRAIN_SPACE_TIER`, `BRAIN_PROBE_TIMEOUT_MS`, `BRAIN_PROBE_LIMIT`, and `BRAIN_MIRROR_MAX_IN_FLIGHT`.
- `packages/mcp-server/src/planes/anda-types.generated.ts`: exports generated KIP wire types such as `KipExecuteRequest`, `KipRequestEnvelope`, `KipResponse`, `KipOperationResult`, `ObserveReceipt`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.
- `packages/mcp-server/src/planes/claude-mem.ts`: exports `parseClaudeMemMode`, `claudeMemFromEnv`, `claudeMemOp`, `memorySearch`, `timeline`, `getObservations`, `getSummaries`, `saveObservations`, `saveSessionSummary`, `saveMemory`, and `sessionStart`. `packages/mcp-server/src/planes/claude-mem-fake.ts` exports `ClaudeMemFake`, `FAKE_SESSION_ID`, and `RecordedClaudeMemRequest`.
- `packages/mcp-server/src/planes/clickhouse.ts`: exports `ClickHousePlane`, `BatchInserter`, `ClickHouseArgumentError`, `assertReadOnlyStatement`, `assertTable`, `createFakeClickHousePort`, `createClickHousePort`, `startClickHousePlane`, and row/execution limits.
- `packages/mcp-server/src/planes/cloud-settings.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend-cloud.ts`: export `loadCloudPlaneSettings`, `CloudPlane`, `readPlaced`, `CLOUD_REPROBE_MS`, `databendCloudConfig`, and `withWarehouseCloud`. `withWarehouseCloud` calls `readPlaced`.
- `packages/mcp-server/src/planes/databend-rows.ts`: exports `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, `eventWarehouseRow`, and batch/cap constants.

## Contracts

- `createAndaClient` returns `not-configured` and performs no request when `config` is null; it validates space names, non-empty inputs, limits, and command length before constructing KIP envelopes, and maps transport, HTTP, KIP, and parse failures to `NexusReason` values.
- The Brain client maps substrate spaces through `toBrainSpace`, refuses unmappable names, caches only spaces confirmed or created successfully, sets a `refused` flag on HTTP 401, clears it on a successful non-`info` response, and returns `NexusResult` values from its public methods. `withBrain` mirrors only after a successful Nexus `observe`, drops mirroring at the in-flight bound, merges Brain probe hits only in `enforce` mode, and aggregates Brain maintenance only over listed `sub-` spaces.
- `claudeMemFromEnv` returns null for mode `off`, a missing access token, an unparseable URL, or a non-loopback non-HTTPS URL. Claude-mem call results use `ClaudeMemResult`, cap result and ID counts, truncate item text, and preserve a three-part provenance record.
- ClickHouse statement and table checks throw `ClickHouseArgumentError` before the plane run; `assertReadOnlyStatement` accepts one `SELECT` or `WITH` statement after stripping comments and single-quoted literals. `BatchInserter` retains failed batches up to `maxBuffered`, drops overflow or skipped batches, and increments `dropped`.
- `loadCloudPlaneSettings` throws `PlaneConfigError` for invalid URL/mode combinations and for a `cloud-tls` index URL without `sslmode=verify-full`. `readPlaced` returns the local result when no plane exists, when routing does not select the plane, or when the cloud read does not succeed, except that it rethrows non-`CloudWriteRefused` exceptions.
- Databend row builders throw on invalid identifiers, mismatched row key sets, invalid batch sizes, and non-finite numeric values; `toIsoTimestamp` falls back to `EPOCH_ISO` for unrecognized values.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `../anda/port.ts`, `../anda/fsm.ts`, generated types in `packages/mcp-server/src/planes/anda-types.generated.ts`, and `PlaneFetch`/`BreakerOpenError` from `@​substrate/observability`.
- `packages/mcp-server/src/planes/anda-brain.ts` depends on `../anda/port.ts`, helpers from `packages/mcp-server/src/planes/anda.ts`, and injected `PlaneFetch`.
- `packages/mcp-server/src/planes/claude-mem.ts` depends on `../redact.ts`; the fake imports JSON fixtures under `packages/mcp-server/src/planes/__fixtures__/`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `packages/mcp-server/src/planes/plane-kit.ts`; cloud code also depends on `../dataplane-router.ts`, `../db-endpoints.ts`, and `../fabric/status.ts`.
- `packages/mcp-server/src/planes/databend-cloud.ts` depends on `packages/mcp-server/src/planes/cloud.ts`, `packages/mcp-server/src/planes/databend.ts`, `../config.ts`, and cloud settings types. `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`.

## Review notes

- Check any change to space mapping, idempotency keys, escaping, KIP language selection, write-verb classification, or `onWrite` journaling against both read and write paths in `packages/mcp-server/src/planes/anda.ts`.
- Check Brain changes for changes to space creation caching, 401 handling, forget-state mapping, probe hit construction, settlement freshness checks, mirror backpressure, and `shadow` versus `enforce` recall behavior.
- Check Claude-mem changes for session-header handling, SSE/JSON parsing order, HTTP-status classification, redaction, result caps, provenance kinds, and write-acknowledgement logic.
- Check ClickHouse changes for bypasses in comment/literal stripping, forbidden-word matching, table-prefix enforcement, parameter encoding, and `BatchInserter` retention/drop accounting.
- Check cloud changes for endpoint classification, `verify-full` enforcement, reprobe throttling, last-failure preservation, fallback behavior in `readPlaced`, and deadline/signal composition in `withWarehouseCloud`.
- Treat `packages/mcp-server/src/planes/anda-types.generated.ts` as generated: verify that edits come from regeneration rather than manual changes.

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

- `packages/mcp-server/src/planes/anda-brain.ts`
- `packages/mcp-server/src/planes/anda-types.generated.ts`
- `packages/mcp-server/src/planes/anda.ts`
- `packages/mcp-server/src/planes/claude-mem-fake.ts`
- `packages/mcp-server/src/planes/claude-mem.ts`
- `packages/mcp-server/src/planes/clickhouse.ts`
- `packages/mcp-server/src/planes/cloud-settings.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/databend-cloud.ts`
- `packages/mcp-server/src/planes/databend-rows.ts`
