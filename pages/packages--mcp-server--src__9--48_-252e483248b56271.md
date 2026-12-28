<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/48)","sourcesHash":"cee9d539366e2a9ce9eb0657d5211c9e32ad1dd368444049edaa63963ef9dc6d","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts","packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts"]} -->
# packages/mcp-server/src (9/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` reconciles memory-forget state across ledger, index and cache, repairs drift through confirmed plans, runs durable cross-repository branch fan-outs, and runs operator cross-resource consistency checks.

## Interface

- Core reconcile in `packages/mcp-server/src/cross-layer-reconcile.ts`: `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, `ledgerFromSubstrate`, plus port types `ReconcileDeps`, `ReconcileLedger`, `ReconcileIndex`, `ReconcileCache` and result types `CrossLayerReport`, `Mismatch`, `RepairItem`, `PlanRun`, `ApplyRun`.
- Scheduled tick in `packages/mcp-server/src/cross-layer-reconcile-run.ts`: `EXIT`, `RECONCILE_WINDOW_MS`, `reconcileOptionsFor`, `scheduledDeps`, `renderReport`, `runTick`, `graphIdsFrom`, `runPairsTick`, `renderPairs`, `runPlanesTick`, `combineExit`, `parseCacheIndexArgs`, `runCacheIndexPlan`, `runCacheIndexApply`; its `main` runs when executed directly.
- Repair CLI in `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts`: `RepairArgs`, `parseRepairArgs`; its `main` dispatches plan, apply, and cache-index plan/apply modes.
- Cross-repo engine in `packages/mcp-server/src/cross-repo-ops.ts`: `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and HTTP/MCP reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply`; store port `CrossRepoStore` is implemented by `MemoryCrossRepoStore` in `packages/mcp-server/src/cross-repo-fake.ts` and `PgCrossRepoStore` in `packages/mcp-server/src/cross-repo-store.ts`.
- Cross-resource CLI in `packages/mcp-server/src/cross-resource-run.ts`: `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, `openStores`, `ConsistencyStores`, `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`.
- Test support: `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports `repos`, `world`, `runnerWith`, `depsFor`, `request`, `git`, `refIn`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract`.

## Contracts

- Reconcile coverage is complete only with no ledger truncation, no key truncation, no malformed notes, and no partial forget notes; `planRepair` refuses incomplete reads and plans over `RECONCILE_PLAN_MAX_ITEMS` (50), and returns `plan-not-recorded` when the plan note is not stored.
- Only ledger→index `in-force` and ledger→cache `stale-forget-mark` findings become `RepairItem`s; index→ledger `unnoted-forget` and cache→index `forget-not-in-index` findings stay in the report without repair items.
- `applyRepair` requires `confirm === planId`, a well-formed id, and a stored plan whose items parse, contain at most one cache-mark, include a cache-mark when index-marks exist, number 1–50, and match `itemsSha256`; it skips absent, already-marked, forgotten-by-other, superseded, and raced entries, then records a `reconcile.applied` note, with `recorded: false` reported when that note fails.
- Repair-run apply re-reads the layers and refuses when coverage is incomplete or `freshItemsWithinPlan` finds a fresh item outside the stored plan; runners map outcomes to `EXIT` 0 clean, 1 failed, 2 usage, 3 mismatch.
- Cross-repo requests require 2–16 distinct repositories, validated key/branch/base shapes, and a matching SHA-256 fingerprint for key reuse; steps move `pending → applying` before git effects, use create-only `update-ref` and compare-and-delete undo, and end as `done`, `rolled-back`, or `needs-attention`.
- Cross-resource parsing refuses unknown commands/options before stores open, requires finished UTC periods, samples 1–500, and backfill `--apply` with `--cursor`; `cursorFilePorts` throws when a cursor file's scope differs.

## Connections

- Reconcile files depend on `cache.ts`, `config.ts`, `greptime.ts`, `index-store.ts`, `direct-note-writer.ts`, `redact.ts`, `memory-forget.ts`, `cross-layer-reconcile-pairs.ts`, and fabric/plane modules for pair and plane reports.
- Cross-repo files depend on `repo-allowlist.ts`, `repo-scope.ts`, `repo-executor.ts`, `event.ts`, and `worktree-registry.ts` gating in the Postgres store.
- `packages/mcp-server/src/cross-resource-run.ts` depends on `fabric/backfill.ts`, `fabric/consistency-events.ts`, `fabric/consistency-live.ts`, `fabric/manifest.ts`, `fabric/presence.ts`, plane clients, `iceberg-lakehouse-open.ts`, and `timescale-ledger.ts`.

## Review notes

- Check any change to `observe` against all four mismatch directions, the settle-lag window math, and the `RECONCILE_REPORT_MAX` slicing that keeps counts exact while naming only the first items.
- Check plan/apply changes for digest validation, subset comparison, partial-apply recording via `recordPartialApply`, and cache invalidation ordering in `invalidateForgets`.
- Check cross-repo changes for the per-key `KeyedLock`, CAS semantics of `moveStep`, adopted-ref handling in `undoStep`, and visibility filtering in `crossRepoStatus`.
- Check CLI changes for exit-code precedence in `combineExit`, redacted 300-character error output, and store cleanup in `finally` blocks.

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
