<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"ffbc48697eea58d84fb80e5a89f013279ed04a61931ca6fd495076cac5be9b73","sourceSha":"26b75d0900183acca5a12741be814d3badb45e62","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/claude-mem-fake.ts","packages/mcp-server/src/planes/claude-mem.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the outbound plane clients, adapters, fakes, and row builders that connect the MCP server to external memory, analytics, and warehouse services.

## Interface

`packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, which returns a `NexusPort` plus `snapshot()`, and helpers `andaOp`, `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, `classify`, `asRecord`, `stringField`, `numberField`, with constants `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, `MAX_ANDA_COMMAND_CHARS`, `KIP_WRITE_VERBS`, and `KIP_READ_VERBS`. `packages/mcp-server/src/planes/anda-brain.ts` exports `createBrainClient`, `withBrain`, `toBrainSpace`, `brainOp`, `BrainClient`, `BrainMaintenance`, `BrainForgetState`, and limits including `BRAIN_SPACE_TIER` and `BRAIN_MIRROR_MAX_IN_FLIGHT`; `withBrain` wraps a `NexusPort` and overrides `observe`, `recall`, `maintain`, and `forgetObservation`. `packages/mcp-server/src/planes/anda-types.generated.ts` exports only generated KIP, observe, recall, forget, health, and settlement wire types.

`packages/mcp-server/src/planes/claude-mem.ts` exports `claudeMemFromEnv`, `parseClaudeMemMode`, `claudeMemOp`, `memorySearch`, `timeline`, `getObservations`, `getSummaries`, `saveObservations`, `saveSessionSummary`, `saveMemory`, and `sessionStart`. `packages/mcp-server/src/planes/claude-mem-fake.ts` exports `ClaudeMemFake`, `FAKE_SESSION_ID`, and `RecordedClaudeMemRequest` for injected-fetch tests.

`packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `createClickHousePort`, `createFakeClickHousePort`, `startClickHousePlane`, `assertReadOnlyStatement`, and `assertTable`. `packages/mcp-server/src/planes/cloud-settings.ts` exports `loadCloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane` and `readPlaced`; `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`. `packages/mcp-server/src/planes/databend-rows.ts` exports pure builders and validators including `buildInsertSql`, `buildInsertSqlBatches`, `contentHashOf`, `shouldInsert`, `escapeSqlString`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.

## Contracts

`createAndaClient` and the Brain client return closed `NexusResult` values rather than rejecting; null Anda configuration returns `not-configured` without sending. Both validate space, key, text, query, and limit before transport, mapping failures to reasons such as `space-refused`, `input-refused`, `bad-response`, `unavailable`, `timeout`, and `breaker-open`. Anda escapes interpolated KIP fields, bounds commands, parses KIP bodies on non-2xx statuses, and reports settled writes through the optional `onWrite` hook while swallowing hook exceptions. `withBrain` returns the Nexus answer for `observe` and `recall`, mirrors observations fire-and-forget capped at `BRAIN_MIRROR_MAX_IN_FLIGHT`, drops excess mirrors with a report line, and sums Brain maintenance only over listed `sub-` spaces mappable by `toBrainSpace`.

Claude-mem calls return `ClaudeMemResult`, classify HTTP and JSON-RPC failures into `ClaudeMemErrorKind`, redact provider and captured text, strip control characters, cap results, ids, keys, and nesting, and require acknowledgement or a provider id before a receipt is marked acknowledged. ClickHouse argument validators throw `ClickHouseArgumentError` before mode handling; `assertReadOnlyStatement` accepts only one `SELECT` or `WITH` statement after stripping comments and string literals. `loadCloudPlaneSettings` throws `PlaneConfigError` naming only the variable. `buildInsertSql` throws on invalid identifiers, mismatched row keys, empty column sets, or non-finite numbers, and returns null for empty rows.

## Connections

The Anda files depend on `../anda/port.ts` types, `../anda/fsm.ts` in `packages/mcp-server/src/planes/anda.ts`, `PlaneFetch` and breaker types from `@​substrate/observability`, and shared helpers from `packages/mcp-server/src/planes/anda.ts`. Claude-mem depends on `../redact.ts` and JSON fixtures under `planes/__fixtures__/` in the fake. ClickHouse, cloud, and Databend files depend on `packages/mcp-server/src/planes/plane-kit.ts`, `packages/mcp-server/src/planes/databend.ts`, `../dataplane-router.ts`, `../db-endpoints.ts`, and `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-rows.ts` depends only on `node:crypto` and `../redact.ts`.

## Review notes

Check that new exports preserve the never-reject result shapes where they exist, that validation happens before any fetch, and that credentials remain only in authorization headers and out of results, reports, and metric labels. For KIP changes, verify escaping, verb classification, idempotency keys, operation counting, and per-operation failure mapping. For Brain changes, verify space mapping injectivity, `busy`, `absent`, `excluded`, and settlement freshness checks. For Claude-mem, verify SSE and plain JSON parsing, session-id echo, provenance kinds, and capture sanitization. For ClickHouse and Databend rows, verify read-only rejection, table prefixes, batch caps, identifier checks, and content-hash stability. Do not hand-edit `packages/mcp-server/src/planes/anda-types.generated.ts`; its header names the generator command.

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
