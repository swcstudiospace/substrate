<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"203894730c551cb13edf8ddf42837cb9e22b56b7c9a5c7496443f94ecd62d07d","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/callability-inputs.ts","packages/mcp-server/src/dataplane/callability-run.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/live-facts-migration.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts","packages/mcp-server/src/dataplane/server-receipts.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the ct2 memory-bank hierarchy and routes, provisions, and retains ledger events, memory entries, and tool-call receipts into it, alongside a data-plane callability harness.

## Interface

In `packages/mcp-server/src/dataplane/bank-tree.ts`: `BANK_TREE`, `BANK_GENERATION`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, `treeProblems`, and types `AreaName`, `LeafKey`, `BankKey`, `TreeLevel`, `TreeNode`, `TreeEdge`. In `packages/mcp-server/src/dataplane/bank-router.ts`: `routeReceipt`, `routeMemory`, `routeEvent`. In `packages/mcp-server/src/dataplane/bank-provision.ts`: `planBankTree`, `applyBankTree`, `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`; `applyBankTree` calls `planBankTree`. In `packages/mcp-server/src/dataplane/bank-sink.ts`: `BankSink` with `event`, `memory`, `replay`, `missing`, `counts`, `idle`, plus `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts`, `BankReplayResult`.

In `packages/mcp-server/src/dataplane/contracts.ts`: `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `SERVER_RECEIPT_MARK`, `REPORT_HEADER`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `memberForTool`, `ownToolName`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, `parseToolCallCapture`, and capture/receipt types. In `packages/mcp-server/src/dataplane/receipts.ts`: `isReceiptEvent`, `captureOf`, `inputCapture`, `pinReceipt`, `receiptKey`, `buildToolCallReceipt`, used by the router, sink, and store files shown. In `packages/mcp-server/src/dataplane/receipts-store.ts`: `ToolReceiptStore`, `PostgresToolReceiptStore.insert`, `ReceiptWriter.record/counts/idle`, `ReceiptCounts`, `ReceiptWriteResult`. In `packages/mcp-server/src/dataplane/server-receipts.ts`: `ServerReceipts.offer/hold/reported/flush`, `ServerCall`, `restReport`.

In `packages/mcp-server/src/dataplane/callability-inputs.ts`: `candidates`, `Schema`, `Seeds`, `Json`, `SHA40`, `SHA64`; `packages/mcp-server/src/dataplane/callability-run.ts` is an executable script consuming them, with no exports shown. In `packages/mcp-server/src/dataplane/fixtures.testkit.ts`: `event`, `receiptEvent`, `memoryEntry`. Migrations export SQL strings: `LIVE_FACTS_TABLE_SQL` in `packages/mcp-server/src/dataplane/live-facts-migration.ts`, and `TOOL_RECEIPTS_TABLE_SQL`, `TIMESCALE_INSTALLED_SQL`, `TOOL_RECEIPTS_HYPERTABLE_SQL` in `packages/mcp-server/src/dataplane/receipts-migration.ts`. No call sites outside this module are shown in the given source.

## Contracts

`treeProblems` requires exactly one top bank, no duplicate keys, names parseable via `parseBankName`, and leaf→area→top parent levels. `planBankTree` throws on tree problems or an unreadable bank list; it reports truncation, non-`chunks` retain mode, unreadable config, missing `*` readers, mission mismatch, and edge weight mismatch as `drift`, and returns no links when `store` is null. `applyBankTree` creates only planned banks, sets `reflect_mission` only after a created bank, records per-bank and per-edge failures in `failed`, and increments `linked` only on `linkBanks` success.

`BankSink.route` drops silently for guest surfaces, refuses items where `redact(text) !== text` over content and metadata values, and withholds `agent:`-scoped or restricted memory and restricted-repo events. In `shadow` mode it counts `routed` without retaining; in `enforce` with no config it counts `dropped`. Its queue defaults to capacity 500 and concurrency 2; `admit` returning false sheds, while a throwing `admit` admits. `send` counts `retained` only on success, and on a 404 calls `forgetEnsuredBank`. `replay` and `missing` return null unless mode is `enforce` with config present; `missing` also returns null on lookup error.

`parseToolCallCapture` rejects missing/oversized `call_id`/`tool`, outcomes outside `TOOL_OUTCOMES`, unparseable `started_at`, non-finite or out-of-range `duration_ms`, non-64-hex digests, and oversized `args_keys`/`summary`. `PostgresToolReceiptStore.insert` runs in a read-committed transaction, takes an advisory lock on the receipt id, and inserts only when no row with that id exists. `ReceiptWriter.record` drops and counts when in-flight writes reach capacity (default 500), and counts both rejection and duplicate outcomes through its tally/observer. `ServerReceipts` holds at most 256 receipts by default for 10,000 ms, drops and counts overflow or emit failures, and `sameCall` requires matching surface plus call id, or matching member/tool with digest (or shell) conditions.

`callability-run.ts` exits 2 without `SUBSTRATE_TEST_PG_URL`, and also when the Postgres port is `25432`, the database is `/substrate`, or the Greptime port is `24000`; it classifies outcomes into `ok`, `refused`, `invalid-input`, `dependency-not-configured`, `internal-error`, `thrown`, `hang` (30,000 ms timeout), and exits 1 when any failure-class entries exist.

## Connections

Bank files depend on `../memory-banks.ts`, `../planes/hindsight.ts`, `../memory-retain.ts`, `../redact.ts`, and `../types.ts`. Receipt files depend on `../event.ts`, `../tool-names.ts`, `../observe.ts`, and `../redact.ts`. `callability-run.ts` dynamically imports `../config.ts`, `../observe.ts`, and `../service.ts` after clearing the environment, and uses `bun` `SQL` plus `./engine/types.ts`. `receipts-store.ts` depends on `bun` `SQL`.

## Review notes

Check that new leaves are added consistently across `AREAS`, `LEAF_MISSIONS`, `KIND_LEAVES`, `SUBJECT_LEAVES`, and `ACTION_ROUTES`, and that edge weights in `hierarchyEdges`/`surfaceEdges` still match what `planBankTree` compares. Verify any change to `CAPTURE_LIMITS`, digest formats, or `receiptId` inputs against `parseToolCallCapture`, `buildToolCallReceipt`, and the `(receipt_id, started_at)` primary key. When changing queue capacities, hold times, or `admit`/`restricted` handling, check the `routed`/`retained`/`failed`/`dropped`/`refused` counters and `idle()`/`flush()` draining. For `callability-run.ts`, confirm production-port guards, egress blocking, and candidate generation in `candidates` still exercise every operation class.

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
- `packages/mcp-server/src/dataplane/callability-inputs.ts`
- `packages/mcp-server/src/dataplane/callability-run.ts`
- `packages/mcp-server/src/dataplane/contracts.ts`
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts`
- `packages/mcp-server/src/dataplane/live-facts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
- `packages/mcp-server/src/dataplane/server-receipts.ts`
