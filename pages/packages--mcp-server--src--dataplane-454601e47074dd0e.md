<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"89a986f5147da7732d2acfab0232efe5466677cbae87eb35f0f48dfa3a2c6097","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/live-facts-migration.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataplane/server-receipts.ts","packages/mcp-server/src/dataplane/server/corpus-host.ts","packages/mcp-server/src/dataplane/server/planes-port.ts","packages/mcp-server/src/dataplane/server/recall-ports.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the Continuum data plane: a bank hierarchy, routing and retention of ledger and memory items, tool-call receipt handling, and server-side adapters for corpus, planes and recall features.

## Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_GENERATION`, `BANK_TREE`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, `treeProblems`, and types `AreaName`, `LeafKey`, `BankKey`, `TreeLevel`, `TreeNode`, `TreeEdge`.
- `packages/mcp-server/src/dataplane/bank-provision.ts` exports `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`, `planBankTree` and `applyBankTree`. `applyBankTree` calls `planBankTree`.
- `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory` and `routeEvent`. `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts`, `BankReplayResult` and `BankSink`, calling those routers.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `SERVER_RECEIPT_MARK`, `REPORT_HEADER`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `memberForTool`, `ownToolName`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, `parseToolCallCapture`, and related types.
- `packages/mcp-server/src/dataplane/receipts.ts` exports `isReceiptEvent`, `captureOf`, `inputCapture`, `pinReceipt`, `receiptKey` and `buildToolCallReceipt`. `packages/mcp-server/src/dataplane/receipts-store.ts` exports `ToolReceiptStore`, `PostgresToolReceiptStore`, `ReceiptCounts`, `ReceiptWriteResult` and `ReceiptWriter`. `packages/mcp-server/src/dataplane/server-receipts.ts` exports `ServerCall`, `restReport` and `ServerReceipts`.
- `packages/mcp-server/src/dataplane/live-facts-migration.ts` exports `LIVE_FACTS_TABLE_SQL`; `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL`, `TIMESCALE_INSTALLED_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`.
- `packages/mcp-server/src/dataplane/server/corpus-host.ts` exports `CorpusHostDeps` and `createCorpusHost`; `packages/mcp-server/src/dataplane/server/planes-port.ts` exports `PlanesPortDeps`, `reconcileRunOf`, `readSigners`, `createPlanesPort`, `PLANE_WRITES` and `suspendableFetch`; `packages/mcp-server/src/dataplane/server/recall-ports.ts` exports `PROBE_BANK`, `RecallPortsDeps`, `findDecisionMemo` and `createRecallPorts`.
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports test constructors `event`, `receiptEvent` and `memoryEntry`.

## Contracts

- `treeProblems` returns problems for other than one top bank, duplicate keys, names rejected by `parseBankName`, or a parent whose level is not area for a leaf, top for an area, or none for the top. `planBankTree` throws if that list is non-empty or `listBanks` fails.
- `planBankTree` reports drift for truncated listing, non-`chunks` `retain_extraction_mode`, unreadable config, registered readers other than `*`, differing registered mission, and existing `informs` edges with differing weight; with `store: null` it returns empty `links` and `registered`.
- `applyBankTree` creates only planned banks, sets `reflect_mission` only after `ensureBank` reports creation, accumulates per-bank and per-edge failures in `failed`, and links only planned edges through `linkBanks`.
- `parseToolCallCapture` returns `{ok:false, problem}` for out-of-bound ids, tools, outcomes, dates, durations, digests, key lists or summaries; unknown payload keys are not copied.
- `BankSink.event` and `BankSink.memory` return `void`. Counts distinguish `routed`, `retained`, `failed`, `dropped` and `refused`. In non-`enforce` mode routing is counted without queueing; with no config in `enforce`, routed copies are counted as `dropped`. `replay` and `missing` return `null` unless mode is `enforce` and config is non-null.
- `BankSink` withholds memory whose scope starts with `agent:` (case/space-insensitive) or for which `restricted` returns true, and withholds items where `redact(text) !== text` for content or any metadata value.
- `PostgresToolReceiptStore.insert` returns whether a row was added. `ReceiptWriter.record` drops and counts when in-flight writes reach capacity.
- `ServerReceipts` holds receipts for `holdMs` (default 10000) up to `capacity` (default 256); `hold` returns `"held"`, `"reported"` or `null`.

## Connections

- Bank code depends on `../memory-banks.ts`, `../planes/hindsight.ts`, `../memory-retain.ts`, `../redact.ts`, `../types.ts` and `./bank-tree.ts` within the shown files.
- Receipt code depends on `../event.ts`, `../tool-names.ts`, `../observe.ts`, `node:crypto` and `bun` `SQL`.
- Server adapters depend on `../../corpus/*`, `../../planes/*`, `../../cache.ts`, `../../recall-bandit.ts`, `../../anda/*`, `@​substrate/corpus`, `node:path` and `node:crypto`.

## Review notes

- Check changes to `BANK_TREE`, weights in `hierarchyEdges` (leaf→area 1, leaf→top 0.5, area→top 1), `SURFACE_EDGE_TARGETS`, and `treeBankName` prefix handling against `treeProblems` and provisioning drift cases.
- Check routing precedence: subject-prefix overrides in `routeMemory`, capture handling before action patterns in `routeEvent`, and added `observability` for warnings.
- Check `BankSink` queue bounds, `pending`/`inflight` key use, admission exception handling (a throw from `admit` admits), and guest or restricted withholding.
- Check receipt identity: `receiptId` inputs, `captureOf` WeakMap caching, `pinReceipt` surface and timestamp choice, and `sameCall` matching in `server-receipts.ts`.
- Check SQL primary keys and hypertable conversion retry, optional members omitted from the objects returned by `createPlanesPort` and `createRecallPorts` when backends are absent, and write classification in `PLANE_WRITES`/`suspendableFetch`.

<!-- openwiki:generated -->

## Used by

- `packages/collectors/src/emit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/bundles.ts`
- `packages/mcp-server/src/dataplane/features/ledger/receipts.ts`
- `packages/mcp-server/src/dataplane/features/ledger/signed.ts`
- `packages/mcp-server/src/dataplane/features/ledger/testkit.ts`
- `packages/mcp-server/src/dataplane/features/ledger/verify-bundle.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/consolidation.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/forget.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/hierarchy.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/promotion.ts`
- `packages/mcp-server/src/dataplane/features/memory/early/shared.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/claims.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/mirror.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/rebuild.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/replay.ts`
- `packages/mcp-server/src/dataplane/features/memory/late/warnings.ts`
- `packages/mcp-server/src/dataplane/features/observability/capture.ts`
- `packages/mcp-server/src/dataplane/features/observability/drops.ts`
- `packages/mcp-server/src/dataplane/features/observability/rollups.ts`
- `packages/mcp-server/src/dataplane/features/observability/trace.ts`

## Files

- `packages/mcp-server/src/dataplane/bank-provision.ts`
- `packages/mcp-server/src/dataplane/bank-router.ts`
- `packages/mcp-server/src/dataplane/bank-sink.ts`
- `packages/mcp-server/src/dataplane/bank-tree.ts`
- `packages/mcp-server/src/dataplane/contracts.ts`
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/live-facts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
- `packages/mcp-server/src/dataplane/server-receipts.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`
