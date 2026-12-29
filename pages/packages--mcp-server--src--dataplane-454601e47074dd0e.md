<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"5ff0a8c46ffd2385c09d6cb13d026ae7af13ff5cd1cb0d9fb8903b75004f26ed","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataplane/server/corpus-host.ts","packages/mcp-server/src/dataplane/server/planes-port.ts","packages/mcp-server/src/dataplane/server/recall-ports.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ct2 dataplane: the bank hierarchy and routing, bank provisioning, fail-open retention of ledger events and memories, tool-call receipt capture and storage, and the server-side port objects for corpus, planes, and recall features.

## Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_GENERATION`, `BANK_TREE`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, `treeProblems`, and the `AreaName`, `LeafKey`, `BankKey`, `TreeLevel`, `TreeNode`, and `TreeEdge` types. `bankLineage` is called by `BankSink.memory`; the other helpers are called by `planBankTree`, `applyBankTree`, and `BankSink.job`.
- `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory`, and `routeEvent`. `routeEvent` and `routeMemory` are called by `BankSink`; `routeReceipt` is called internally by `actionLeaves`.
- `packages/mcp-server/src/dataplane/bank-provision.ts` exports `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`, `planBankTree`, and `applyBankTree`; `applyBankTree` calls `planBankTree`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts`, `BankReplayResult`, and `BankSink` with `event`, `memory`, `replay`, `missing`, `counts`, and `idle`.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `ToolCallCapture`, `ToolCallReceipt`, `ParsedCapture`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, and `parseToolCallCapture`.
- `packages/mcp-server/src/dataplane/receipts.ts` exports `captureOf` and `buildToolCallReceipt`; `captureOf` is also called by the router and the sink.
- `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`.
- `packages/mcp-server/src/dataplane/receipts-store.ts` exports `ToolReceiptStore`, `PostgresToolReceiptStore`, `ReceiptCounts`, and `ReceiptWriter`.
- `packages/mcp-server/src/dataplane/server/corpus-host.ts` exports `CorpusHostDeps` and `createCorpusHost`, returning a `CorpusHost`. `packages/mcp-server/src/dataplane/server/planes-port.ts` exports `PlanesPortDeps`, `reconcileRunOf`, `readSigners`, `createPlanesPort`, `PLANE_WRITES`, and `suspendableFetch`. `packages/mcp-server/src/dataplane/server/recall-ports.ts` exports `PROBE_BANK`, `RecallPortsDeps`, `findDecisionMemo`, and `createRecallPorts`, returning a `RecallPorts`.
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports the test constructors `event`, `receiptEvent`, and `memoryEntry`.

## Contracts

- `treeProblems` reports an invalid tree when the top count is not one, a key repeats, `parseBankName` rejects a generated name, or a parent level does not match the node level. `planBankTree` throws on any problem or on a failed bank list, and otherwise returns `create`, `links`, `drift`, and `registered` without writing. `applyBankTree` creates only planned banks, sets `reflect_mission` only for banks reported created, links only planned edges, and accumulates per-bank and per-edge failures in `failed` instead of throwing for them.
- Provisioning reports drift rather than overwriting: truncated lists, unreadable configs, `retain_extraction_mode` other than `chunks`, a registered row whose readers do not include `*`, a non-null registered mission that differs, and an existing `informs` edge whose weight differs.
- `BankSink.event` and `BankSink.memory` return `void`. Items are withheld and counted in `refused` when `restricted` returns true, when a memory scope starts with `agent:`, or when `clean` finds content or metadata that `redact` would change; guest surfaces are skipped without counting. In `shadow` mode `route` counts `routed` and returns; in `enforce` mode a null config counts every bank copy as `dropped`, and a full pending map drops additional copies. `admitted` treats a throwing `admit` as admission and a `false` result as `shed`. `missing` and `replay` return `null` unless the mode is `enforce` and a config is present.
- `parseToolCallCapture` rejects captures that fail its bounded checks on `call_id`, `tool`, `outcome`, `started_at`, `duration_ms`, `args_digest`, `args_keys`, `result_digest`, or `summary`, returning `{ ok: false, problem }`; `captureOf` maps a rejected payload to `null`, and `buildToolCallReceipt` also returns `null` when `session_id` is null.
- `PostgresToolReceiptStore.insert` takes an advisory transaction lock on the receipt id and inserts only when no row with that receipt id exists. `ReceiptWriter.record` drops and counts a receipt when the in-flight count reaches capacity.

## Connections

- `packages/mcp-server/src/dataplane/bank-provision.ts` depends on `linkBanks` and the bank types from `../memory-banks.ts`, and on `bankConfig`, `ensureBank`, `listBanks`, and `send` from `../planes/hindsight.ts`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` depends on `retainDocumentId`, `retainJoinKeys`, `redact`, `ensureBank`, `forgetEnsuredBank`, `getDocument`, and `retainMemories`. `packages/mcp-server/src/dataplane/receipts-store.ts` depends on a Bun `SQL` handle and `redact`.
- The `server/` files depend on corpus, cache, bandit, Nexus, Anda, LightRAG, TEI, Hindsight, and reconcile modules outside this directory; each factory omits members whose backend is absent, for example when `hindsight()`, `sql`, `index`, `ledger`, or `nexus` is null or unconfigured.

## Review notes

- Check routing precedence in `packages/mcp-server/src/dataplane/bank-router.ts`: subject-prefix overrides beat kind leaves in `routeMemory`, capture routing beats action routing in `actionLeaves`, and a `warning` event additionally appends `observability`.
- Check that any change to `BANK_TREE`, edge weights, or `SURFACE_EDGE_TARGETS` keeps `treeProblems`, `hierarchyEdges`, `surfaceEdges`, and the drift comparisons in `planBankTree` consistent, since existing banks and edges are reported, not replaced.
- Check document identity paths: `eventItem`, `memory`, `replayJobs`, and `receiptId` determine whether replays replace rather than duplicate documents. Check queue accounting in `route`, `pump`, and `send` so `routed`, `retained`, `failed`, `dropped`, and `refused` stay distinct, including the guest and restricted paths.
- Check the conditional spreads in `createPlanesPort` and `createRecallPorts`: an omitted member is the signal that a backend is unavailable, so adding or removing a spread changes feature behaviour. Check `suspendableFetch` and `PLANE_WRITES` together, since only writes matching those predicates are gated.

<!-- openwiki:generated -->

## Used by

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
- `packages/mcp-server/src/dataplane/features/observability/turns.ts`

## Files

- `packages/mcp-server/src/dataplane/bank-provision.ts`
- `packages/mcp-server/src/dataplane/bank-router.ts`
- `packages/mcp-server/src/dataplane/bank-sink.ts`
- `packages/mcp-server/src/dataplane/bank-tree.ts`
- `packages/mcp-server/src/dataplane/contracts.ts`
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
- `packages/mcp-server/src/dataplane/server/corpus-host.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`
- `packages/mcp-server/src/dataplane/server/recall-ports.ts`
