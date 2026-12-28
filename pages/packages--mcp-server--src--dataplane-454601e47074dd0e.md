<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"b64945940696aadc8e5fc10984123b688aeb4056ebc9727e4d138bd6b827f317","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/hooks/rooms.ts","packages/mcp-server/src/dataplane/hooks/steering.ts","packages/mcp-server/src/dataplane/hooks/substrate.ts","packages/mcp-server/src/dataplane/hooks/testkit.ts","packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts","packages/mcp-server/src/dataplane/hooks/ultrathink.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the ct2 memory-bank hierarchy and routing, tool-call receipt contracts and storage, and hooks that gate rooms, steering, substrate and ultrathink behaviour through the feature engine.

Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_TREE`, `BANK_GENERATION`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, `treeProblems` and the `BankKey`, `LeafKey`, `TreeNode`, `TreeEdge` types; `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory` and `routeEvent`; `packages/mcp-server/src/dataplane/bank-provision.ts` exports `ProvisionDeps`, `ProvisionPlan`, `ProvisionResult`, `planBankTree` and `applyBankTree`, with `applyBankTree` calling `planBankTree`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankSink` with `event`, `memory`, `replay`, `missing`, `counts` and `idle`, plus `BankTreeMode`, `BankSinkOptions`, `BankSinkCounts` and `BankReplayResult`; it calls `routeEvent`, `routeMemory`, `bankLineage` and `treeBankName` internally.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `CAPTURE_LIMITS`, `SPOOL_MANIFEST_ACTION`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `spoolTip`, `mutatingTool`, `argsKeys`, `parseToolCallCapture` and capture/receipt types; `packages/mcp-server/src/dataplane/receipts.ts` exports `captureOf` and `buildToolCallReceipt`, called by the router and sink; `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`; `packages/mcp-server/src/dataplane/receipts-store.ts` exports `ToolReceiptStore`, `PostgresToolReceiptStore`, `ReceiptWriter` and `ReceiptCounts`.
- `packages/mcp-server/src/dataplane/hooks/rooms.ts` exports `noteRoomPost`, `noteHuddleSay`, `orderedRoomPost`, `orderedHuddleSay`, `roomsRunner`, `watcherPorts`, `sealedRefusal`, `withholdForgotten`, `mayWake`, `withThreadLayer` and `threadBriefs`; `packages/mcp-server/src/dataplane/hooks/steering.ts` exports `steeringPersist`, `pushConfirmed`, `claimLongPoll`, `contentionFor` and `deliverableDirectives`; `packages/mcp-server/src/dataplane/hooks/substrate.ts` exports `enforcedMode`, `ShadowComparisons`, `AuthorityWriters` and `briefCompleteness`; `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts` exports `CALL_ID_META`, `DEADLINE_META`, `dispatchTool` and `gateDataplaneCalls`, the latter wrapping later `registerTool` calls; `packages/mcp-server/src/dataplane/hooks/ultrathink.ts` exports `claimRefusal` and `closureRefusal`. Test helpers are `event`, `receiptEvent`, `memoryEntry` in `packages/mcp-server/src/dataplane/fixtures.testkit.ts` and `hookWorld` in `packages/mcp-server/src/dataplane/hooks/testkit.ts`.

Contracts

- `treeProblems` requires exactly one top bank, no duplicate keys, valid parsed bank names, and leaf→area→top parents; `planBankTree` throws on any problem or on a failed bank list, otherwise reports truncated lists, unreadable configs, non-`chunks` extraction, missing readers, differing registered missions and differing edge weights as `drift` strings. `applyBankTree` creates only banks in `plan.create`, writes only edges in `plan.links` via `linkBanks`, and accumulates per-bank and per-edge failures in `failed` instead of aborting.
- `routeMemory` lets subject prefixes `lessons:`, `teachable:`, `research:` and `docs:` override the kind map; `routeEvent` derives leaves from capture or action patterns and appends `observability` for `warning` events. `BankSink.event` and `BankSink.memory` increment `refused` and return when `restricted` matches, when a memory scope starts with `agent:`, or when `redact` would change content or metadata; guest surfaces return without counting. In non-`enforce` mode `route` counts `routed` and sends nothing; in `enforce` mode a null config counts `dropped`, a full `pending` map drops per bank, and `admit` returning false sheds while a throwing `admit` admits. `replay` and `missing` return `null` unless mode is `enforce` with a config, and `missing` also returns `null` on any failed document read.
- `parseToolCallCapture` rejects captures failing `CAPTURE_LIMITS` bounds, non-`TOOL_OUTCOMES` outcomes, unparseable `started_at`, out-of-range `duration_ms`, or non-64-hex digests, ignoring unknown keys. `captureOf` returns null unless kind and action match a valid receipt, caching per event in a `WeakMap`; `buildToolCallReceipt` returns null without a session id. `PostgresToolReceiptStore.insert` takes an advisory transaction lock on the receipt id and inserts only when no row with that id exists; `ReceiptWriter.record` drops and counts beyond `capacity` and counts store failures.
- Hooks fall back when their feature is off: rooms and steering hooks call the supplied `direct` or return empty/default results, `enforcedMode` returns the configured mode, and `claimRefusal`/`closureRefusal` return null. `dispatchTool` refuses only on a readable quarantine or removed contract, deduplicates only mutating non-`SECRET_REPLY` calls with a valid call id, and clamps deadlines to 3,600,000 ms.

Connections

- Bank files depend on `packages/mcp-server/src/planes/hindsight.ts`, `packages/mcp-server/src/memory-banks.ts`, `packages/mcp-server/src/memory-retain.ts` and `packages/mcp-server/src/redact.ts`; routing and receipts depend on `packages/mcp-server/src/types.ts` and `packages/mcp-server/src/event.ts`. Hooks depend on `packages/mcp-server/src/dataplane/engine/engine.ts`, feature modules under `packages/mcp-server/src/dataplane/features/`, and service modules including `packages/mcp-server/src/delta-rooms.ts`, `packages/mcp-server/src/huddle.ts`, `packages/mcp-server/src/planning/steering.ts` and `packages/mcp-server/src/fabric/gather.ts`.

Review notes

- Check prefix and naming changes against `treeBankName`, `parseBankName` and every hardcoded leaf, area and surface-edge target. Check routing edits for prefix order in `SUBJECT_LEAVES` and `ACTION_ROUTES`, and for the `warning` append in `routeEvent`.
- Check sink edits for the guest, `agent:` and `restricted` early returns, the `redact` equality test in `clean`, queue capacity/concurrency defaults, and the `tally` counter each path increments. Check receipt edits for `CAPTURE_LIMITS`, digest formats, `receiptId` inputs, the advisory-lock insert, and hypertable retry timing.
- Check hook edits for the off/guest fallbacks, the 500 ms `within` bounds, retry counts, and status mappings, since several paths deliberately return defaults when reads fail.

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
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`
- `packages/mcp-server/src/dataplane/hooks/steering.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/testkit.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`
- `packages/mcp-server/src/dataplane/hooks/ultrathink.ts`
- `packages/mcp-server/src/dataplane/receipts-migration.ts`
- `packages/mcp-server/src/dataplane/receipts-store.ts`
- `packages/mcp-server/src/dataplane/receipts.ts`
