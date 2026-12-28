<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/49)","sourcesHash":"cee9d539366e2a9ce9eb0657d5211c9e32ad1dd368444049edaa63963ef9dc6d","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts","packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts"]} -->
# packages/mcp-server/src (9/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements cross-layer and cross-resource consistency checking and repair, plus durable cross-repository branch fan-out operations.

## Interface

- `packages/mcp-server/src/cross-layer-reconcile.ts` exports `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, and `ledgerFromSubstrate`, with ports `ReconcileLedger`, `ReconcileIndex`, `ReconcileCache`, `LedgerReads`, and `NoteWriter`.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` exports `EXIT`, `reconcileOptionsFor`, `scheduledDeps`, `renderReport`, `runTick`, `graphIdsFrom`, `runPairsTick`, `renderPairs`, `runPlanesTick`, `combineExit`, `parseCacheIndexArgs`, `runCacheIndexPlan`, and `runCacheIndexApply`; its `main` runs when executed directly.
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs`; `runPlan` calls `planRepair`, `runApply` calls `storedPlanItems`, `previewRepair`, `freshItemsWithinPlan`, then `applyRepair`, and `main` dispatches plan, apply, and cache-index modes.
- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply`, over the `CrossRepoStore` port.
- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`; `packages/mcp-server/src/cross-repo-fake.ts` exports `MemoryCrossRepoStore`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract`; `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports fixture helpers `repos`, `world`, `runnerWith`, `depsFor`, `request`.
- `packages/mcp-server/src/cross-resource-run.ts` exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, and `openStores` for the `verify`, `triple`, `parity`, `forget`, and `backfill` commands.

## Contracts

- Reconcile coverage is incomplete if the ledger window or key set is truncated, or any note is malformed or partial; `planRepair` then returns no items and plans nothing, and plans over `RECONCILE_PLAN_MAX_ITEMS` are also refused. Only `index-mark` and `cache-mark` items are repairable; index-to-ledger and cache-to-index findings are report-only.
- A stored plan must parse, contain at most one `cache-mark`, pair any `index-mark` with a `cache-mark`, and match its `itemsSha256` digest. `applyRepair` returns `not-confirmed` unless `confirm` equals `planId`, re-reads each planned entry, skips absent, already-marked, other-forget, superseded, and raced entries, and invalidates cache generations and the forget mark when a cache item exists. `freshItemsWithinPlan` accepts only items identical to stored plan items.
- Exit codes are shared via `EXIT`: 0 clean or applied, 1 failed, 2 usage or missing configuration, 3 mismatch. `combineExit` gives mismatch precedence over incomplete reads. Argument parsers in the three run files return a `refused` mode before opening stores.
- Cross-repo requests require 2 to `CROSS_REPO_MAX_REPOS` distinct repositories, validated key, branch, and base names, and a SHA-256 fingerprint; a reused key with a different fingerprint is refused. Steps move only through named `from` states via `moveStep`; creates use `update-ref` with a zero old value, deletes name the planned SHA, outcomes are decided by re-reading `refs/heads/<​branch>`, adopted refs are parked rather than deleted, and parked steps force status `needs-attention`.
- `crossRepoStatus` returns null unless every step repository passes both session and scope checks. `compensateBranchFanout` refuses non-operators before reading the store. Cross-resource argument parsing validates periods, sample bounds, forget-id shape, backfill plane, ranges, batch and row limits, and that `--apply` has a cursor; `cursorFilePorts` throws when a cursor file's scope differs.

## Connections

- `packages/mcp-server/src/cross-layer-reconcile.ts` depends on `cache.ts`, `corpus/validate.ts`, `greptime.ts`, `memory-forget.ts`, `redact.ts`, and `types.ts`.
- The run files depend on `config.ts`, `greptime.ts`, `index-store.ts`, `cache.ts`, `direct-note-writer.ts`, `cross-layer-reconcile-pairs.ts`, `fabric/consistency-events.ts`, `fabric/consistency-live.ts`, `fabric/reconcile-rows.ts`, `extra-planes.ts`, and `planes/databend.ts`.
- `packages/mcp-server/src/cross-repo-ops.ts` depends on `event.ts`, `repo-allowlist.ts`, `repo-executor.ts`, and `repo-scope.ts`; `packages/mcp-server/src/cross-repo-store.ts` uses Bun `SQL` and a `RunUnderGate` from `worktree-registry.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on `fabric/backfill.ts`, `fabric/consistency-live.ts`, `fabric/manifest.ts`, `fabric/presence.ts`, `iceberg-lakehouse-open.ts`, `ledger-period-archive.ts`, `timescale-ledger.ts`, and several `planes/` clients.

## Review notes

- Check any change to note parsing, ID patterns, digest computation, or plan parsing against both `planRepair` writing and `applyRepair` and `storedPlanItems` reading.
- Check coverage, truncation, and report-cap changes for effects on `repairable`, plan refusal, and exit-code selection in `runTick` and `combineExit`.
- Check `KeyedLock`, `applyStep`, `undoStep`, and `drive` together: state transitions, ref re-reads, and compensation order are interdependent.
- Check `PgCrossRepoStore` and `MemoryCrossRepoStore` against `crossRepoStoreContract` whenever store semantics change, especially compare-and-set behaviour in `moveStep`.
- Check new CLI options in all three run files for parser rejection, cursor and scope handling, and resource cleanup in `finally` blocks.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/cross-repo-fake.ts`
- `packages/mcp-server/src/cross-repo-ops.testkit.ts`
- `packages/mcp-server/src/cross-repo-ops.ts`
- `packages/mcp-server/src/cross-repo-store.testkit.ts`
- `packages/mcp-server/src/cross-repo-store.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
