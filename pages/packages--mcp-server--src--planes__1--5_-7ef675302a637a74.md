<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"c9d9f23a2ec3309899687737e0845feacd0d345ce3b75db6f3b4ca53447ad48f","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the external data-plane clients for the Nexus/Brain memory services, ClickHouse and hosted cloud copies, and the Databend warehouse row and read paths.

## Interface

- `packages/mcp-server/src/planes/anda.ts`: `createAndaClient(config, {fetch})` returns a `NexusPort` plus `snapshot()`. Exports include `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, `andaOp`, `classify`, `asRecord`, `stringField`, `numberField`, and the `MAX_ANDA_*_CHARS` limits.
- `packages/mcp-server/src/planes/anda-brain.ts`: `createBrainClient(config, {fetch, now?})` returns `BrainClient` with `observe`, `forget`, `probe`, `maintain`, and `ready`. `withBrain(nexus, brain, mode, report)` wraps a `NexusPort`, overriding `observe`, `recall`, `maintain`, and `forgetObservation`. Also exports `toBrainSpace`, `brainOp`, `BrainClientConfig`, `BrainMaintenance`, `BrainForgetState`, and the `BRAIN_*` constants.
- `packages/mcp-server/src/planes/anda-types.generated.ts`: exports only generated KIP wire types, including `KipExecuteRequest`, `KipResponse`, `KipOperation`, and `SettlementReport`.
- `packages/mcp-server/src/planes/clickhouse.ts`: exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `assertReadOnlyStatement`, `assertTable`, `createClickHousePort`, `createFakeClickHousePort`, and `startClickHousePlane`.
- `packages/mcp-server/src/planes/cloud-settings.ts`: exports `CloudPlaneSettings` and `loadCloudPlaneSettings`. `packages/mcp-server/src/planes/cloud.ts`: exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`.
- `packages/mcp-server/src/planes/databend-cloud.ts`: exports `databendCloudConfig` and `withWarehouseCloud`. `packages/mcp-server/src/planes/databend-rows.ts`: exports pure row helpers including `buildInsertSql`, `buildInsertSqlBatches`, `contentHashOf`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.

## Contracts

- `createAndaClient` returns `not-configured` and sends nothing when `config` is null. It validates spaces against `/^[a-z0-9][a-z0-9_-]{0,79}$/`, rejects empty or over-limit text, queries, and commands, escapes interpolated KIP field values, and maps failures to the closed `NexusReason` values. Its `maintain` always returns `not-configured`; `exportDigest` returns `bad-response` even after a successful operation; `exactRead` returns `not-configured` unless `config.exactRead === true`.
- `createBrainClient` maps spaces with `toBrainSpace` only for `/^[a-z0-9-]{1,64}$/`, converting `-` to `_`, otherwise returning `space-refused`. It caches only successfully confirmed spaces, creates a missing space after a 404 from `formation_status`, treats a 401 as setting its internal `refused` flag, and makes `ready` require a 200 from `info` plus `!refused`. `maintain` returns `absent` on 404, `busy` when processing flags are true, and `bad-response` if the latest settlement is missing, stale, or carries an error. `withBrain` drops mirrored observations at `BRAIN_MIRROR_MAX_IN_FLIGHT` and reports the drop.
- `ClickHousePlane.insertRows` and `query` call `assertTable` or `assertReadOnlyStatement` before delegating to `PlaneCore.run`; those assertions throw `ClickHouseArgumentError`. `assertReadOnlyStatement` accepts only one `SELECT` or `WITH` statement after stripping comments and single-quoted literals. `BatchInserter.flushTable` counts dropped rows when inserts are skipped or exceed `maxBuffered`.
- `loadCloudPlaneSettings` throws `PlaneConfigError` for malformed or disallowed URLs and for missing fallback configuration. `readPlaced` returns the local result when no plane exists, when placement does not route to the cloud store first, or when the cloud call returns a non-ok result.
- `buildInsertSql` returns `null` for no rows and throws on invalid identifiers, non-finite numbers, empty column sets, or mismatched row keys.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `../anda/port.ts`, `../anda/fsm.ts`, `./anda-types.generated.ts`, and `PlaneFetch`/`BreakerOpenError` from `@​substrate/observability`.
- `packages/mcp-server/src/planes/anda-brain.ts` depends on `../anda/port.ts` and helpers and limits from `./anda.ts`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend-cloud.ts` depend on `./plane-kit.ts`; `cloud.ts` also uses `../dataplane-router.ts` and `../fabric/status.ts`.
- `packages/mcp-server/src/planes/cloud-settings.ts` depends on `../db-endpoints.ts`; `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`.

## Review notes

- Check any change to space validation, `toBrainSpace`, or limit constants against both clients, since they use different patterns and caps.
- Check KIP command construction for escaping and for changes to `kipVerb`, `languageFor`, or the read/write verb sets, which affect both execution and `onWrite` journaling.
- Check `withBrain` for the mirror counter, probe timeout and limit truncation, and maintenance aggregation over only `sub-` spaces.
- Check ClickHouse guards against the stripping logic in `stripNoise`; check warehouse changes against identifier, hashing, redaction, and batch-size handling.
- Do not hand-edit `packages/mcp-server/src/planes/anda-types.generated.ts`; its header states it is generated.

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
- `packages/mcp-server/src/planes/clickhouse.ts`
- `packages/mcp-server/src/planes/cloud-settings.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/databend-cloud.ts`
- `packages/mcp-server/src/planes/databend-rows.ts`
