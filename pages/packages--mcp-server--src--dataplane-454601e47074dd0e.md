<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"9cfe3b5253160e1bc23802abba4f40c84263a6c01b5993eb5f82b0b90d573096","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataplane/server/corpus-host.ts","packages/mcp-server/src/dataplane/server/planes-port.ts","packages/mcp-server/src/dataplane/server/recall-ports.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module routes ledger events, memory entries, and tool-call receipts into a hierarchical bank tree and derived stores, and provides the server-side ports that corpus, planes, and recall features consume.

## Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_TREE`, `BANK_GENERATION`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, and `treeProblems`, plus `TreeNode`, `TreeEdge`, `BankKey`, `LeafKey`, `AreaName`, and `TreeLevel` types.
- `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory`, and `routeEvent`; `packages/mcp-server/src/dataplane/bank-sink.ts` calls the latter two.
- `packages/mcp-server/src/dataplane/bank-provision.ts` exports `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`, `planBankTree`, and `applyBankTree`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts`, `BankReplayResult`, and `BankSink` with `event`, `memory`, `replay`, `missing`, `counts`, and `idle`.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, and `parseToolCallCapture`.
- `packages/mcp-server/src/dataplane/receipts.ts` exports `captureOf` and `buildToolCallReceipt`. `packages/mcp-server/src/dataplane/receipts-store.ts` exports `ToolReceiptStore`, `PostgresToolReceiptStore`, and `ReceiptWriter`. `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`.
- `packages/mcp-server/src/dataplane/server/corpus-host.ts` exports `CorpusHostDeps` and `createCorpusHost`. `packages/mcp-server/src/dataplane/server/planes-port.ts` exports `PlanesPortDeps`, `reconcileRunOf`, `readSigners`, `createPlanesPort`, `PLANE_WRITES`, and `suspendableFetch`. `packages/mcp-server/src/dataplane/server/recall-ports.ts` exports `PROBE_BANK`, `RecallPortsDeps`, `findDecisionMemo`, and `createRecallPorts`.
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports test builders `event`, `receiptEvent`, and `memoryEntry`.

## Contracts

- `planBankTree` throws on a non-empty `treeProblems` result or a failed bank list; otherwise it returns banks to create, missing `informs` edges, drift strings, and already-registered banks. Drift is reported for truncated listings, unreadable configs, non-`chunks` extraction mode, non-`*` readers, differing registered missions, and differing edge weights; with a null store it returns no links and adds a drift entry.
- `applyBankTree` creates only banks in the plan, sets `reflect_mission` only for newly created banks, and links only planned edges, passing `from_readers`, `to_readers`, and `mission` only for banks not in `plan.registered`. Failures are collected in `failed`; successes increment `created` or `linked`.
- `BankSink` withholds items whose scope starts with `agent:`, whose `restricted` check returns true, or whose content or metadata values are changed by `redact`. Guest surfaces are silently skipped. In `shadow` mode it counts `routed` without queueing; in `enforce` mode a missing config or a full pending map increments `dropped`. `admit` returning false sheds an item; a throwing `admit` is treated as admission. `replay` and `missing` return null outside `enforce` mode or without config.
- `parseToolCallCapture` rejects captures failing bounded-string, outcome, timestamp, duration, digest, or key-count checks. `buildToolCallReceipt` returns null without a valid capture or a session id. `PostgresToolReceiptStore.insert` serializes per receipt id with an advisory transaction lock and inserts only when no row with that receipt id exists.
- `treeProblems` flags trees without exactly one top, duplicate keys, unparseable bank names, and parents whose level does not match the node's level.

## Connections

- Bank code depends on `../memory-banks.ts`, `../planes/hindsight.ts`, `../memory-retain.ts`, `../redact.ts`, `../types.ts`, and `../event.ts`.
- Receipt storage depends on `bun` SQL and the SQL constants in `packages/mcp-server/src/dataplane/receipts-migration.ts`.
- `packages/mcp-server/src/dataplane/server/corpus-host.ts` depends on `@​substrate/corpus`, `../../corpus/ingest.ts`, `../../corpus/reflect-store.ts`, `../../corpus/store.ts`, `../../planes/lightrag-bulk.ts`, and `../../planes/tei.ts`.
- `packages/mcp-server/src/dataplane/server/planes-port.ts` depends on `../../planes/hindsight.ts`, `../../planes/nats-stream.ts`, `../../event-outbox.ts`, `../../memory-forget.ts`, `../../memory-forget-plane.ts`, and `../../reconcile.ts`.
- `packages/mcp-server/src/dataplane/server/recall-ports.ts` depends on `../../anda/port.ts`, `../../anda/ledger-decision.ts`, `../../recall-bandit.ts`, `../../cache.ts`, `../../planes/hindsight.ts`, and `../../planes/tei.ts`.

## Review notes

- Check any change to bank keys, missions, or edge weights in `packages/mcp-server/src/dataplane/bank-tree.ts` against `treeProblems`, `hierarchyEdges`, and the drift comparisons in `packages/mcp-server/src/dataplane/bank-provision.ts`.
- Check routing changes in `packages/mcp-server/src/dataplane/bank-router.ts` against every consumer: `BankSink.event`, `BankSink.memory`, `replayJobs`, and receipt handling in `packages/mcp-server/src/dataplane/receipts.ts`.
- Check changes to `BankSink` queue capacity, concurrency, document ids, and the pending/inflight lifecycle for dropped, duplicated, or never-drained work; `idle` resolves only when both are empty.
- Check capture limit or prefix changes in `packages/mcp-server/src/dataplane/contracts.ts` against `parseToolCallCapture`, `captureOf` caching, and deterministic `receiptId` derivation.
- Check optional members in `createPlanesPort` and `createRecallPorts`: unconfigured backends omit members rather than stubbing them, and `suspendableFetch` in `packages/mcp-server/src/dataplane/server/planes-port.ts` gates only paths matched by `PLANE_WRITES`.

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
