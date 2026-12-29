<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"f0728cf3e1e18f79c9cfb1abf54ccc2e327a0ad4fe4c98f4b2d3f01018d46bdb","sourceSha":"77ac700cc25186770bbe1d7586f8cb7980f867e9","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/claude-mem-fake.ts","packages/mcp-server/src/planes/claude-mem-lifecycle.ts","packages/mcp-server/src/planes/claude-mem.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains the plane clients and adapters that connect the MCP server to external memory, analytics, and hosted-copy stores.

## Interface

- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `andaOp`, `classify`, `asRecord`, `stringField`, `numberField`, `kipVerb`, `kipReadOnly`, `kipNamesWriteVerb`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, `MAX_ANDA_COMMAND_CHARS`, `AndaClientConfig`, `AndaWriteEvent`, and `AndaSnapshot`. Its client implements `health`, `executeKip`, `observe`, `recall`, `revise`, `forget`, `probe`, `attention`, `maintain`, `exportDigest`, `exactRead`, and `snapshot`.
- `packages/mcp-server/src/planes/anda-brain.ts` exports `createBrainClient`, `withBrain`, `toBrainSpace`, `brainOp`, `BRAIN_SPACE_TIER`, `BRAIN_PROBE_TIMEOUT_MS`, `BRAIN_PROBE_LIMIT`, `BRAIN_MIRROR_MAX_IN_FLIGHT`, `BrainClientConfig`, `BrainClient`, `BrainMaintenance`, and `BrainForgetState`. `withBrain` wraps a `NexusPort` and overrides `observe`, `recall`, `maintain`, and `forgetObservation`.
- `packages/mcp-server/src/planes/anda-types.generated.ts` exports generated KIP wire types including `KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `ObserveReceipt`, `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.
- `packages/mcp-server/src/planes/claude-mem.ts` exports `parseClaudeMemMode`, `claudeMemFromEnv`, `claudeMemOp`, `memorySearch`, `timeline`, `getObservations`, `getSummaries`, `saveObservations`, `saveSessionSummary`, `saveMemory`, `sessionStart`, result/error/item/receipt types, and result/id/timeout limits. `packages/mcp-server/src/planes/claude-mem-lifecycle.ts` exports lifecycle derivation, guards, `recallClaudeMem`, `captureClaudeMem`, `captureToolOf`, `capturePayloadOf`, and `claudeMemConnectorFromConfig`. `packages/mcp-server/src/planes/claude-mem-fake.ts` exports `ClaudeMemFake`, `FAKE_SESSION_ID`, and `RecordedClaudeMemRequest`.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHousePlane`, `BatchInserter`, `createFakeClickHousePort`, `createClickHousePort`, `startClickHousePlane`, `assertReadOnlyStatement`, `assertTable`, `ClickHouseArgumentError`, and `parseClickHouseMode`.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `loadCloudPlaneSettings` and `CloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CloudPlane`, `readPlaced`, and `CLOUD_REPROBE_MS`; `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`; `packages/mcp-server/src/planes/databend-rows.ts` exports SQL/hash/timestamp helpers including `buildInsertSql`, `buildInsertSqlBatches`, `contentHashOf`, `scrubCapped`, `toIsoTimestamp`, and `eventWarehouseRow`.

## Contracts

- `packages/mcp-server/src/planes/anda.ts` returns `NexusResult` values and catches thrown causes into closed `NexusReason` values. Null config makes calls return `not-configured`; invalid spaces return `space-refused`; empty or oversized text, queries, and commands return `input-refused`. `maintain` always returns `not-configured`. `exportDigest` returns `bad-response` even after a successful `EXPORT CAPSULE` operation. `exactRead` returns `not-configured` unless `exactRead` is true and maps several read failures to `input-refused` or `unavailable`.
- `packages/mcp-server/src/planes/anda-brain.ts` maps non-mappable spaces to `space-refused`, empty/oversized keys or text to `input-refused`, unexpected Brain statuses through `refusal`, and malformed bodies to `bad-response`. `observe` accepts only `pending` or `succeeded` with a receipt reference. `forget` returns `busy` when formation or maintenance processing is true, `excluded` after a 404 staging response containing `excluded from memory`, `erased` for `completed` or rootless `partial`, and `unverified` for other `partial`. `maintain` returns `absent` on 404, `busy` when processing, and `bad-response` when the settlement is missing, stale relative to the request start, or carries settlement errors.
- `packages/mcp-server/src/planes/claude-mem.ts` returns `ClaudeMemResult` and classifies HTTP, timeout, breaker, MCP, and malformed-response failures into `ClaudeMemErrorKind`. `claudeMemFromEnv` returns null for `off` mode, missing token, unparseable URL, non-HTTPS non-loopback URL, or non-loopback host other than `cmem.ai`. Provider and capture strings pass through control-character stripping, `redact`, and length caps; item and id lists are capped.
- `packages/mcp-server/src/planes/claude-mem-lifecycle.ts` allows recall/capture only in `SHADOW` or `ENFORCE`; `off` yields `DISABLED`, null config or mode/config mismatch yields `NOT_CONFIGURED`. `SHADOW` capture returns `mirrored` without calling the connector; `ENFORCE` capture calls the connector. Thrown connector errors become fixed `network` errors.
- `packages/mcp-server/src/planes/clickhouse.ts` throws `ClickHouseArgumentError` for invalid tables and for statements that are empty, multi-statement, not `SELECT`/`WITH`, or contain forbidden words after comment/literal stripping. `BatchInserter` retains failed batches up to `maxBuffered`, counts drops, and counts skipped batches as dropped.
- `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` naming variables for invalid hosted URLs, missing companion local URLs, non-TLS/non-loopback endpoint classes, and cloud index URLs without `sslmode=verify-full`. `packages/mcp-server/src/planes/cloud.ts` falls back to local reads when the hosted copy is unrouted, absent, or returns failure, while rethrowing non-`CloudWriteRefused` thrown causes.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `../anda/port.ts`, `../anda/fsm.ts`, `@​substrate/observability`, and `packages/mcp-server/src/planes/anda-types.generated.ts`. `packages/mcp-server/src/planes/anda-brain.ts` depends on `../anda/port.ts`, `packages/mcp-server/src/planes/anda.ts`, and `PlaneFetch` from `@​substrate/observability`.
- `packages/mcp-server/src/planes/claude-mem.ts` depends on `../redact.ts`; `packages/mcp-server/src/planes/claude-mem-lifecycle.ts` depends on `packages/mcp-server/src/planes/claude-mem.ts`; `packages/mcp-server/src/planes/claude-mem-fake.ts` depends on JSON fixtures under `planes/__fixtures__/`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `packages/mcp-server/src/planes/plane-kit.ts`; cloud code also depends on `../db-endpoints.ts`, `../dataplane-router.ts`, and `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-cloud.ts` depends on `../config.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/databend.ts`. `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`.

## Review notes

- Check changes to space validation, escaping, idempotency keys, timeout handling, and closed-reason mapping in `packages/mcp-server/src/planes/anda.ts` and `packages/mcp-server/src/planes/anda-brain.ts`; check that `withBrain` still returns the Nexus answer and only appends probe hits in `enforce` mode.
- Check Brain `forget` and `maintain` changes against processing flags, settlement timestamps, scope handling, and `partial` outcomes; check mirror in-flight counting and drop reporting.
- Check claude-mem changes for URL eligibility, token handling in headers only, JSON-RPC/SSE parsing, provenance kinds, acknowledgement logic, and shadow capture not calling the connector.
- Check ClickHouse changes for bypasses in `stripNoise`, forbidden-word matching, table prefixes, row caps, and batch retention/drop accounting.
- Check cloud changes for endpoint classification, `verify-full`, reprobe throttling, last-failure preservation, local fallback, and deadline propagation; check Databend row changes for identifier validation, key-set equality, finite numbers, NUL-joined hashes, and scrub-before-cap ordering.
- Treat `packages/mcp-server/src/planes/anda-types.generated.ts` as generated output; verify regeneration rather than hand-editing its type shapes.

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
- `packages/mcp-server/src/claude-mem-governance.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/corpus/census.ts`
- `packages/mcp-server/src/corpus/extraction-audit.ts`
- `packages/mcp-server/src/corpus/index-plane.ts`
- `packages/mcp-server/src/corpus/ingest.ts`
- `packages/mcp-server/src/corpus/recall-suites.ts`

## Files

- `packages/mcp-server/src/planes/anda-brain.ts`
- `packages/mcp-server/src/planes/anda-types.generated.ts`
- `packages/mcp-server/src/planes/anda.ts`
- `packages/mcp-server/src/planes/claude-mem-fake.ts`
- `packages/mcp-server/src/planes/claude-mem-lifecycle.ts`
- `packages/mcp-server/src/planes/claude-mem.ts`
- `packages/mcp-server/src/planes/clickhouse.ts`
- `packages/mcp-server/src/planes/cloud-settings.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/databend-cloud.ts`
- `packages/mcp-server/src/planes/databend-rows.ts`
