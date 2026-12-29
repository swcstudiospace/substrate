<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"1beb6212bca590546252d6722e3fca71dda3d91220a7163ad99d8f48473192b5","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module provides client and adapter planes for external memory, analytics, and warehouse stores, including the Nexus/Brain clients and hosted-copy fallbacks.

## Interface

`packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, which returns a `NexusPort` implementation plus `snapshot()`, and helpers `classify`, `asRecord`, `stringField`, `numberField`, `andaOp`, `kipVerb`, `kipReadOnly`, and `kipNamesWriteVerb`, with limits `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, and `MAX_ANDA_COMMAND_CHARS`. `packages/mcp-server/src/planes/anda-brain.ts` exports `createBrainClient`, `withBrain`, `toBrainSpace`, `brainOp`, `BrainClient`, `BrainClientConfig`, `BrainMaintenance`, and `BrainForgetState`; `withBrain` wraps a `NexusPort` and calls the `BrainClient` methods. `packages/mcp-server/src/planes/anda-types.generated.ts` exports only KIP wire types, including `KipExecuteRequest`, `KipResponse`, `ObserveReceipt`, and `SettlementReport`. `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `ClickHousePort`, `assertReadOnlyStatement`, `assertTable`, `createFakeClickHousePort`, `createClickHousePort`, and `startClickHousePlane`. `packages/mcp-server/src/planes/cloud-settings.ts` exports `loadCloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane` and `readPlaced`; `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`. `packages/mcp-server/src/planes/databend-rows.ts` exports pure row builders `buildInsertSql`, `buildInsertSqlBatches`, `contentHashOf`, `eventWarehouseRow`, `scrubCapped`, and `toIsoTimestamp`.

## Contracts

In `packages/mcp-server/src/planes/anda.ts`, a null config makes methods return `not-configured` without sending; invalid spaces return `space-refused` and oversized or empty inputs return `input-refused`. Interpolated KIP text passes through `escapeField`, and every public method shown catches thrown causes and maps them through `classify`. `maintain` always returns `not-configured`, and `exportDigest` returns `bad-response` even after a successful operation result. `exactRead` returns `not-configured` unless `exactRead === true` and accepts only ids matching `^([CE])-[0-9]+$`.

In `packages/mcp-server/src/planes/anda-brain.ts`, `toBrainSpace` accepts only `^[a-z0-9-]{1,64}$` and replaces `-` with `_`; unmappable spaces return `space-refused`. `spaceFor` rejects an empty or overlong idempotency key and empty or overlong text before ensuring the space. `forget` returns `busy` when formation or maintenance processing is true, and maps `completed` to `erased`, rootless `partial` to `erased`, and other `partial` results to `unverified`. `maintain` returns `absent` for a 404 formation status, `busy` while processing, and `bad-response` when the settlement predates the request start or carries error fields. `withBrain` mirrors at most `BRAIN_MIRROR_MAX_IN_FLIGHT` observations, dropping further ones with a report, and probes Brain hits only in `enforce` mode without re-sorting.

In `packages/mcp-server/src/planes/clickhouse.ts`, `assertReadOnlyStatement` throws `ClickHouseArgumentError` for empty, multi-statement, non-`SELECT`/`WITH`, or forbidden-word statements after stripping comments and string contents; `assertTable` requires the configured prefix. `BatchInserter.flushTable` discards a batch on `skipped` and otherwise requeues it capped at `maxBuffered`, counting drops. In `packages/mcp-server/src/planes/cloud-settings.ts`, invalid hosted URLs and modes throw `PlaneConfigError`, and a `cloud-tls` index requires exactly `verify-full`. In `packages/mcp-server/src/planes/databend-rows.ts`, `buildInsertSql` throws on mismatched row keys, bad identifiers, or non-finite numbers.

## Connections

`packages/mcp-server/src/planes/anda.ts` depends on `PlaneFetch` and `BreakerOpenError` from `@​substrate/observability`, FSM transitions from `../anda/fsm.ts`, and port types from `../anda/port.ts`. `packages/mcp-server/src/planes/anda-brain.ts` depends on the same port types, `SHARED_SPACE`, and helpers from `packages/mcp-server/src/planes/anda.ts`. `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend-cloud.ts` build on `packages/mcp-server/src/planes/plane-kit.ts`; `packages/mcp-server/src/planes/cloud.ts` also uses routing from `../dataplane-router.ts` and status from `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-rows.ts` uses `node:crypto` and `../redact.ts`.

## Review notes

Check space validation and escaping in `packages/mcp-server/src/planes/anda.ts`, because `validSpace`, `escapeField`, and command construction guard every KIP call site shown. Check the fresh forget key using `clock()` and the settlement `settledAt <​ started` rejection in `packages/mcp-server/src/planes/anda-brain.ts`, together with the `mirroring` counter increment and decrement paths. Check that `kipNamesWriteVerb` tokenisation still ignores string literals, comments, and sigil- or dot-led names, since journaling depends on it. Check `assertReadOnlyStatement` against semicolons or forbidden words split across comments and literals, and `readPlaced` for fallback behaviour when the hosted copy fails or throws.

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
