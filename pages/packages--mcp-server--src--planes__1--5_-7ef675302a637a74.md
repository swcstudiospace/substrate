<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"69c01699df40677727d08f12210e3e40d75099b18f5e69fed90bc19a54eeb188","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts","packages/mcp-server/src/planes/databend-sources.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides clients and adapters for the external memory, analytics, and hosted-copy planes used by the MCP server.

## Interface

`packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `classify`, `asRecord`, `stringField`, `numberField`, `kipVerb`, `kipReadOnly`, `kipNamesWriteVerb`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, and the `MAX_ANDA_*_CHARS` limits. The returned object implements the imported `NexusPort` plus `snapshot()`.

`packages/mcp-server/src/planes/anda-brain.ts` exports `createBrainClient`, `BrainClient`, `BrainClientConfig`, `BrainMaintenance`, `BrainForgetState`, `toBrainSpace`, `brainOp`, `withBrain`, `BRAIN_SPACE_TIER`, `BRAIN_PROBE_TIMEOUT_MS`, `BRAIN_PROBE_LIMIT`, and `BRAIN_MIRROR_MAX_IN_FLIGHT`. `withBrain(nexus, brain, mode, report)` spreads a `NexusPort` and overrides `observe`, `recall`, `maintain`, and `forgetObservation`. `packages/mcp-server/src/planes/anda-types.generated.ts` exports the KIP wire types used by `anda.ts`.

`packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, `assertReadOnlyStatement`, `assertTable`, `ClickHouseArgumentError`, and mode/limit constants. `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`. `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`. `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`.

`packages/mcp-server/src/planes/databend-rows.ts` exports pure row/SQL helpers: `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`. `packages/mcp-server/src/planes/databend-sources.ts` exports source readers including `readAllPages`, `readMemorySource`, `readGraphSource`, `countSourceRows`, ledger/cache/Hindsight/journal readers, and payload/line parsers. No callers outside these files are shown.

## Contracts

In `anda.ts`, a null config makes methods return `{ ok: false, reason: "not-configured" }` without sending. Space names must match `SPACE_PATTERN`; text, query, limit, and command sizes are checked before requests. Interpolated KIP field values pass through `escapeField`. `sendKip` parses a body as a KIP response on any HTTP status when it has a string `status` and a `results` array. `maintain` always returns `not-configured`. `exportDigest` returns `bad-response` even after a successful `EXPORT CAPSULE` operation. `exactRead` returns `not-configured` unless `config.exactRead === true`, then accepts only `C-`/`E-` numeric ids. Most methods catch thrown causes and return `classify(cause)`; `journaled` reports a thrown write through `onWrite` and then rethrows it.

In `anda-brain.ts`, `toBrainSpace` accepts only `/^[a-z0-9-]{1,64}$/` and replaces `-` with `_`, otherwise returning null. `observe` and `forget` reject unmappable spaces with `space-refused` and empty or oversized keys/text with `input-refused`. `forget` returns `busy` when formation or maintenance processing is true, `excluded` when staging returns 404 with “excluded from memory”, `erased` for `completed` or a rootless `partial`, and `unverified` for other `partial` results. `maintain` returns `absent` on a 404 formation status, `busy` while processing, and `bad-response` when the settlement is missing, older than the request start, or carries an error. In `withBrain`, mirroring is fire-and-forget, capped at 32 in flight, and excess observations are reported and dropped.

In `clickhouse.ts`, `assertTable` and `assertReadOnlyStatement` throw `ClickHouseArgumentError` before `PlaneCore.run` is called. The statement check strips comments and single-quoted literal contents, permits exactly one `SELECT`/`WITH` statement, and rejects listed DDL/DML words. `BatchInserter.flushTable` drops buffered rows after a `skipped` result, otherwise requeues them up to `maxBuffered` and increments `dropped` for overflow.

In `cloud-settings.ts`, invalid hosted URLs, missing fallback configuration, or a non-`verify-full` cloud-tls index URL throw `PlaneConfigError` naming the variable. In `cloud.ts`, `readPlaced` calls the local function when there is no plane, when placement does not route first to the plane’s store, or when the cloud result is not `ok`; it calls `plane.revive()` when routed elsewhere and the cloud state is not `ok`.

In `databend-rows.ts`, `buildInsertSql` returns null for no rows and throws for invalid identifiers, non-finite numbers, empty column sets, or mismatched row keys. In `databend-sources.ts`, limits and offsets are validated before interpolation; several readers return null when their source is unconfigured, while `pgSelect` and `ledgerQuery` throw on read failures.

## Connections

`anda.ts` depends on `PlaneFetch` and `BreakerOpenError` from `@​substrate/observability`, FSM transitions from `../anda/fsm.ts`, port types from `../anda/port.ts`, and generated types from `anda-types.generated.ts`. `anda-brain.ts` depends on the same port types, `PlaneFetch`, and helpers/limits from `anda.ts`. `clickhouse.ts`, `cloud.ts`, and `cloud-settings.ts` depend on `plane-kit.ts`; `cloud.ts` also uses `../dataplane-router.ts`, `../db-endpoints.ts`, and `../fabric/status.ts`. `databend-cloud.ts` uses `cloud.ts`, `databend.ts`, and `cloud-settings.ts` types. `databend-sources.ts` uses Bun `RedisClient`/`SQL`, Node filesystem APIs, `../cache.ts`, `../redact.ts`, `../index-store.ts`, and `hindsight.ts`.

## Review notes

Check KIP escaping, verb classification, and operation-result mapping together: a change to `KIP_TOKEN`, `kipVerb`, or `languageFor` affects both language selection and write journaling. Check any new Brain status or message string against the exact branches in `observe`, `forget`, and `maintain`, especially settlement freshness and forget replay behaviour. Check that `withBrain` still bounds in-flight mirrors and does not merge Brain hits when the Nexus answer fails. For ClickHouse, test forbidden words inside literals, comments, quoted strings, and second statements separately. For cloud reads, verify local fallback, caller-signal forwarding, and reprobe throttling. For warehouse rows and sources, verify identifier validation, NUL-joined hash parts, page deduplication, and any change to `MIRROR_SOURCE_FROM` in both reads and counts.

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
- `packages/mcp-server/src/planes/databend-sources.ts`
