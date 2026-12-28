<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane","sourcesHash":"822570354b1022d1d978cd25b0301d22febaf31478a1c13012e00d86e8f9e65a","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/dataplane/bank-provision.ts","packages/mcp-server/src/dataplane/bank-router.ts","packages/mcp-server/src/dataplane/bank-sink.ts","packages/mcp-server/src/dataplane/bank-tree.ts","packages/mcp-server/src/dataplane/contracts.ts","packages/mcp-server/src/dataplane/fixtures.testkit.ts","packages/mcp-server/src/dataplane/receipts-migration.ts","packages/mcp-server/src/dataplane/receipts-store.ts","packages/mcp-server/src/dataplane/receipts.ts"]} -->
# packages/mcp-server/src/dataplane

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ct2 data plane: routing ledger events, memory entries, and tool-call receipts into a hierarchy of Hindsight banks and a Postgres receipts table.

## Interface

- `packages/mcp-server/src/dataplane/bank-tree.ts` exports `BANK_TREE`, `BANK_GENERATION`, `SURFACE_EDGE_TARGETS`, `treeBankName`, `bankLineage`, `hierarchyEdges`, `surfaceEdges`, and `treeProblems`, with types `AreaName`, `LeafKey`, `BankKey`, `TreeLevel`, `TreeNode`, and `TreeEdge`.
- `packages/mcp-server/src/dataplane/contracts.ts` exports `CONTINUUM_MEMBERS`, `TOOL_OUTCOMES`, `TOOL_RECEIPT_ACTION`, `CAPTURE_LIMITS`, `memberForTool`, `normalizeToolName`, `receiptId`, `argsDigest`, `argsKeys`, and `parseToolCallCapture`, with types `ContinuumMember`, `ToolOutcome`, `ToolCallCapture`, `ToolCallReceipt`, and `ParsedCapture`.
- `packages/mcp-server/src/dataplane/receipts.ts` exports `captureOf` and `buildToolCallReceipt`; `packages/mcp-server/src/dataplane/bank-router.ts` exports `routeReceipt`, `routeMemory`, and `routeEvent`.
- `packages/mcp-server/src/dataplane/bank-sink.ts` exports `BankSink`, `BankTreeMode`, `BankSinkOptions`, and `BankSinkCounts`. `BankSink.event`, `BankSink.memory`, `counts`, and `idle` are its public methods.
- `packages/mcp-server/src/dataplane/bank-provision.ts` exports `planBankTree` and `applyBankTree`, with types `ProvisionDeps`, `ProvisionPlan`, and `ProvisionResult`. `applyBankTree` calls `planBankTree`.
- `packages/mcp-server/src/dataplane/receipts-migration.ts` exports `TOOL_RECEIPTS_TABLE_SQL` and `TOOL_RECEIPTS_HYPERTABLE_SQL`. `packages/mcp-server/src/dataplane/receipts-store.ts` exports `PostgresToolReceiptStore`, `ReceiptWriter`, `ToolReceiptStore`, and `ReceiptCounts`.
- `packages/mcp-server/src/dataplane/fixtures.testkit.ts` exports test fixture builders `event`, `receiptEvent`, and `memoryEntry`. No callers outside this module are shown in the provided sources.

## Contracts

- `bank-tree.ts` builds one top bank, five area banks, and twenty-one leaf banks. `bankLineage(leaf)` returns the leaf, its area, and the top. `hierarchyEdges` emits leaf→area at weight `1`, leaf→top at `0.5`, and area→top at `1`; `surfaceEdges` emits each surface to `lessons-learnt`, `decisions`, `tools`, and `continuum` at weight `1`.
- `treeProblems` reports a tree unless it has exactly one top, no duplicate keys, every `treeBankName(prefix, key)` parses via `parseBankName`, and each parent level matches leaf→area, area→top, top→none.
- `planBankTree` throws on tree problems or a failed bank list. It reports drift for a truncated list, unreadable bank config, `retain_extraction_mode !== "chunks"`, a registered bank whose readers do not include `"*"`, a non-null registered mission that differs, and an existing `informs` edge whose weight differs. When `store` is `null` it returns no links and no registrations. It reads at most `EDGE_READ_LIMIT = 2000` edges.
- `applyBankTree` creates only banks in `plan.create`, sends a `PATCH` mission update only when `ensureBank` reports `created`, records failures per bank, and calls `linkBanks` only for planned missing edges. `from_readers`, `to_readers`, and `mission` are added only for banks not in `plan.registered`.
- `routeMemory` maps subject prefixes `lessons:`, `teachable:`, `research:`, and `docs:` ahead of the kind map. `routeEvent` routes captures via `routeReceipt(memberForTool(tool))`, maps action prefixes for steering, rooms/huddles, loop/GPC, anchor, and skills, returns `[]` for a non-string or unmatched action, and appends `observability` for `kind === "warning"`.
- `BankSink` silently returns for guest writers, withholds `agent:`-scoped or `restricted`-reported memory and restricted events, and withholds any item whose content or metadata value changes under `redact`. In `shadow` mode it increments `routed` and returns; in `enforce` mode a null config increments `dropped`. Default queue capacity is `500` and default concurrency is `2`; `pump` skips keys already in flight.
- `parseToolCallCapture` rejects out-of-bound `call_id`, `tool`, `outcome`, `started_at`, `duration_ms`, `args_digest`, `args_keys`, `result_digest`, and `summary` by returning `{ ok: false, problem }` naming the field. Digests must match `/^[0-9a-f]{64}$/`.
- `captureOf` returns `null` unless `kind === "tool.call"` and the action equals `TOOL_RECEIPT_ACTION`, and caches the parse result per event in a `WeakMap`. `buildToolCallReceipt` returns `null` when there is no valid capture or `session_id` is `null`.
- `TOOL_RECEIPTS_TABLE_SQL` creates `tool_call_receipts` with primary key `(receipt_id, started_at)` and an outcome check. `PostgresToolReceiptStore.insert` takes an advisory transaction lock on the receipt id and inserts only when no row with that `receipt_id` exists. `ReceiptWriter.record` drops and counts when in-flight writes reach capacity (default `500`).

## Connections

- `bank-provision.ts` depends on `../memory-banks.ts` (`linkBanks`) and `../planes/hindsight.ts` (`bankConfig`, `ensureBank`, `listBanks`, `send`).
- `bank-sink.ts` depends on `../planes/hindsight.ts` (`ensureBank`, `forgetEnsuredBank`, `retainMemories`), `../memory-retain.ts`, `../redact.ts`, and `../types.ts`.
- `bank-router.ts` and `receipts.ts` depend on `./contracts.ts` and `./receipts.ts`; `contracts.ts` depends on `node:crypto` and `../event.ts` (`canonicalJson`).
- `receipts-store.ts` depends on `bun` `SQL`, `../redact.ts`, and `./receipts-migration.ts`.

## Review notes

- Check any change to `AREAS`, `LEAF_MISSIONS`, or `SURFACE_EDGE_TARGETS` against `hierarchyEdges`, `surfaceEdges`, and routing in `bank-router.ts`, since names are derived from the same keys.
- Check changes to `MEMBER_PREFIXES` in `contracts.ts` for prefix-boundary attribution: matching is lowercase `startsWith` against the listed prefixes, in array order.
- Check changes to `BankSink.route` for the redact and restricted gates firing before `routed` is incremented, and for guest handling remaining uncounted.
- Check changes to provisioning for the read-only nature of `planBankTree` and for `applyBankTree` not overwriting banks or edges reported as drift.
- Check changes to receipt storage for the lock-before-check insert ordering and the `60_000` ms hypertable retry in `receipts-store.ts`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/hindsight-bank-tree-run.ts`
- `packages/mcp-server/src/index-migrations.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/projector/src/tool-capture-hook.ts`
- `packages/projector/src/tool-capture.ts`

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
