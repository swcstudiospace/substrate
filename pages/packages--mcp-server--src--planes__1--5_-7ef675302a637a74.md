<!-- openwiki:v1 {"module":"packages/mcp-server/src/planes (1/5)","sourcesHash":"0b8ed5bbd6f37b2521b843d404bfe2cc7ae016e23d5546083e9a33f19da3a720","sourceSha":"85ee287100e809016c8e4d7052521656038122b8","sources":["packages/mcp-server/src/planes/anda-brain.ts","packages/mcp-server/src/planes/anda-types.generated.ts","packages/mcp-server/src/planes/anda.ts","packages/mcp-server/src/planes/claude-mem-fake.ts","packages/mcp-server/src/planes/claude-mem.ts","packages/mcp-server/src/planes/clickhouse.ts","packages/mcp-server/src/planes/cloud-settings.ts","packages/mcp-server/src/planes/cloud.ts","packages/mcp-server/src/planes/databend-cloud.ts","packages/mcp-server/src/planes/databend-rows.ts"]} -->
# packages/mcp-server/src/planes (1/5)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module contains plane clients and adapters that connect the MCP server to external memory, analytics, and warehouse stores behind bounded, typed result types.

## Interface

- `packages/mcp-server/src/planes/anda.ts` exports `createAndaClient`, `AndaClientConfig`, `AndaWriteEvent`, `AndaSnapshot`, `andaOp`, `kipVerb`, `kipReadOnly`, `kipNamesWriteVerb`, `KIP_WRITE_VERBS`, `KIP_READ_VERBS`, `MAX_ANDA_TEXT_CHARS`, `MAX_ANDA_QUERY_CHARS`, `MAX_ANDA_COMMAND_CHARS`, `classify`, `asRecord`, `stringField`, and `numberField`. `createAndaClient` returns a `NexusPort` implementation plus `snapshot()`; its methods call internal `executeOps`/`sendKip` helpers.
- `packages/mcp-server/src/planes/anda-brain.ts` exports `BrainClientConfig`, `BrainClient`, `BrainMaintenance`, `BrainForgetState`, `BRAIN_SPACE_TIER`, `BRAIN_PROBE_TIMEOUT_MS`, `BRAIN_PROBE_LIMIT`, `BRAIN_MIRROR_MAX_IN_FLIGHT`, `toBrainSpace`, `brainOp`, `createBrainClient`, and `withBrain`. `withBrain` wraps a `NexusPort`, overriding `observe`, `recall`, `maintain`, and `forgetObservation`; other properties are spread from the wrapped port.
- `packages/mcp-server/src/planes/anda-types.generated.ts` exports KIP wire types including `KipExecuteRequest`, `KipRequestEnvelope`, `KipOperation`, `KipResponse`, `KipOperationResult`, `KipErrorObject`, `KipReceipt`, plus `ObserveReceipt`, `RecallRequest`, `RecallHit`, `ForgetRequest`, `NexusHealth`, `SleepScope`, and `SettlementReport`.
- `packages/mcp-server/src/planes/claude-mem.ts` exports `parseClaudeMemMode`, `claudeMemFromEnv`, `claudeMemOp`, `DEFAULT_CLAUDE_MEM_URL`, `CLAUDE_MEM_TIMEOUT_MS`, `MAX_CLAUDE_MEM_RESULTS`, `MAX_CLAUDE_MEM_IDS`, result/item/receipt types, and `memorySearch`, `timeline`, `getObservations`, `getSummaries`, `saveObservations`, `saveSessionSummary`, `saveMemory`, `sessionStart`. Each public call delegates to internal `callTool`.
- `packages/mcp-server/src/planes/claude-mem-fake.ts` exports `RecordedClaudeMemRequest`, `FAKE_SESSION_ID`, and `ClaudeMemFake`, whose `fetch` serves imported fixtures and records requests; `toolCalls()` returns recorded `tools/call` names.
- `packages/mcp-server/src/planes/clickhouse.ts` exports `ClickHouseArgumentError`, `ClickHousePort`, `ClickHousePlane`, `BatchInserter`, `FakeClickHousePort`, `assertReadOnlyStatement`, `assertTable`, `createFakeClickHousePort`, `createClickHousePort`, `startClickHousePlane`, and row/time constants. `ClickHousePlane` exposes `insertRows` and `query`.
- `packages/mcp-server/src/planes/cloud-settings.ts` exports `CloudPlaneSettings` and `loadCloudPlaneSettings`; `packages/mcp-server/src/planes/cloud.ts` exports `CLOUD_REPROBE_MS`, `CloudPlane`, and `readPlaced`; `packages/mcp-server/src/planes/databend-cloud.ts` exports `databendCloudConfig` and `withWarehouseCloud`.
- `packages/mcp-server/src/planes/databend-rows.ts` exports pure row builders `escapeSqlString`, `contentHashOf`, `shouldInsert`, `assertIdentifier`, `qualifiedTable`, `buildInsertSql`, `buildInsertSqlBatches`, `scrubCapped`, `toIsoTimestamp`, `eventWarehouseRow`, and related constants.

## Contracts

- `createAndaClient` with `config === null` returns `not-configured` from its public methods and `configured: false`; internal senders also return that reason without calling `fetch`. Space, emptiness, limit, and command-length checks return `space-refused` or `input-refused` before `executeOps` sends. `executeOps` increments request ids, builds a KIP `2.0` envelope, and maps transport and operation failures to `NexusReason` values via `classify`, `mapError`, and `opFailure`.
- In `packages/mcp-server/src/planes/anda.ts`, `maintain` always resolves to `not-configured`, `exportDigest` resolves to `bad-response` after an operation settles without failure, and `exactRead` returns `not-configured` unless `config.exactRead === true`; an empty exact-read result returns `unavailable`.
- `packages/mcp-server/src/planes/anda-brain.ts` maps spaces only when `MAPPABLE_SPACE` matches, converting `-` to `_`; otherwise `space-refused`. `observe` and `forget` reject empty or over-limit keys/text with `input-refused` before ensuring a space. Brain HTTP results pass through `refusal`, `resultOf`, and `classify` into `NexusResult`; `probe` returns an empty array on a 404 or when `found !== true`.
- `withBrain` mirrors only after a successful Nexus `observe`, increments `mirroring` before calling `brain.observe`, decrements it in `then`, and drops new mirrors when `mirroring >= BRAIN_MIRROR_MAX_IN_FLIGHT`. Its `maintain` skips listed spaces not starting with `sub-` or not mappable, sums only `settled` reports, returns the first recorded failure reason if any space failed, and returns `unavailable` when none settled and at least one was busy.
- `claudeMemFromEnv` in `packages/mcp-server/src/planes/claude-mem.ts` returns `null` when mode parses to `off`, no trimmed access token exists, the URL does not parse, protocol/host checks fail, or a non-loopback host is not `cmem.ai` after stripping a trailing dot. `callTool` performs `initialize`, `notifications/initialized`, then `tools/call`, and returns `ClaudeMemResult` failures rather than throwing for fetch/status/parse paths shown.
- `packages/mcp-server/src/planes/clickhouse.ts` throws `ClickHouseArgumentError` from `assertTable` and `assertReadOnlyStatement`; `insertRows` and `query` call those assertions before `PlaneCore.run`. `assertReadOnlyStatement` strips comments and single-quoted literals, rejects empty or multi-statement input, requires leading `SELECT` or `WITH`, and rejects listed forbidden words.
- `packages/mcp-server/src/planes/cloud-settings.ts` throws `PlaneConfigError` for invalid index/Databend configuration described by its checks, including non-`verify-full` cloud-TLS index URLs. `packages/mcp-server/src/planes/databend-rows.ts` throws on invalid identifiers, mismatched row key sets, empty column sets, invalid batch sizes, and non-finite numeric values.

## Connections

- `packages/mcp-server/src/planes/anda.ts` depends on `@​substrate/observability`, `../anda/fsm.ts`, `../anda/port.ts`, and `./anda-types.generated.ts`. `packages/mcp-server/src/planes/anda-brain.ts` depends on `@​substrate/observability`, `../anda/port.ts`, and helpers/constants from `./anda.ts`.
- `packages/mcp-server/src/planes/claude-mem.ts` depends on `../redact.ts`; `packages/mcp-server/src/planes/claude-mem-fake.ts` imports JSON fixtures from `./__fixtures__/`.
- `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/cloud.ts`, and `packages/mcp-server/src/planes/cloud-settings.ts` depend on `./plane-kit.ts`; `cloud.ts` also uses `../dataplane-router.ts`, `../db-endpoints.ts`, and `../fabric/status.ts`. `packages/mcp-server/src/planes/databend-cloud.ts` uses `./cloud.ts`, `./databend.ts`, `../config.ts`, and `./cloud-settings.ts`.
- `packages/mcp-server/src/planes/databend-rows.ts` depends on `node:crypto` and `../redact.ts`.

## Review notes

- Check any change to space validation or mapping in `packages/mcp-server/src/planes/anda.ts` and `packages/mcp-server/src/planes/anda-brain.ts` against the two different patterns in those files, and against length checks that run before network calls.
- Check changes to `kipVerb`, `kipNamesWriteVerb`, `kipReadOnly`, and the journaling wrappers in `packages/mcp-server/src/planes/anda.ts` together, since write reporting depends on verb classification and on which calls bypass `journaled`.
- Check Brain settlement changes for the `started` timestamp comparison, the `settledAt <​ started` rejection, and scope-specific `archived` handling in `maintain`.
- Check Claude-Mem changes for the order in `callTool`: status classification occurs before body parsing, session id is captured from response headers, and `payloadOf` accepts only the shapes handled in that function.
- Check ClickHouse changes for assertion placement before `PlaneCore.run`, the forbidden-word list after noise stripping, and `BatchInserter.flushTable` handling of `skipped` versus other failure outcomes.
- Check `readPlaced` changes for when `plane.revive()` is called, which errors are caught locally, and how `CloudPlane.run` preserves `lastFailure`.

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
