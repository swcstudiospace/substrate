<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/48)","sourcesHash":"51f9a1c69360871b9ceacfc5b779a69d83c6763a51957b21e0f1061a33274b9d","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts","packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts"]} -->
# packages/mcp-server/src (9/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements cross-layer consistency reconcile ticks, cross-repository branch fan-out, operator resource checks, dataplane routing, and dataset keying.

## Interface

- `packages/mcp-server/src/cross-layer-reconcile.ts` exports ports `ReconcileLedger`, `ReconcileIndex`, `ReconcileCache`, `ReconcileDeps`, reports `CrossLayerReport`/`ReconcileRun`, and functions `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `repairDigest`, `storedPlanItems`, `freshItemsWithinPlan`, and `ledgerFromSubstrate`.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` is an `import.meta.main` executable; it exports `RECONCILE_WINDOW_MS`, `EXIT`, `reconcileOptionsFor`, `scheduledDeps`, `renderReport`, `runTick`, `graphIdsFrom`, `runPairsTick`, `renderPairs`, `runPlanesTick`, `combineExit`, `parseCacheIndexArgs`, `runCacheIndexPlan`, and `runCacheIndexApply`.
- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply` over the `CrossRepoStore` port.
- `packages/mcp-server/src/cross-repo-fake.ts` provides in-memory `MemoryCrossRepoStore`; `packages/mcp-server/src/cross-repo-store.ts` provides Postgres `PgCrossRepoStore`.
- `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports git fixtures, `repos`, `world`, `runnerWith`, `depsFor`, `request`; `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract` for both store adapters.
- `packages/mcp-server/src/cross-resource-run.ts` is an `import.meta.main` executable; it exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, `openStores`, and `ConsistencyStores`.
- `packages/mcp-server/src/dataplane-router.ts` exports `TODAY`, `PLACEMENT`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `placementProblem`, and `placeRoute`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`.

## Contracts

- `packages/mcp-server/src/cross-layer-reconcile.ts` throws `RangeError` for invalid `windowMs`, `settleMs`, or `markTtlS`; port failures tagged ledger/index/cache-unavailable become `Failure` results, other errors propagate. Coverage is complete only with no ledger truncation, no key truncation, no malformed notes, and no partial notes; `repairable` is zero otherwise. `planRepair` emits one plan note only for complete reads within `RECONCILE_PLAN_MAX_ITEMS`. `applyRepair` refuses unless `confirm` equals `planId`, the stored plan parses and its digest matches, and each index row is re-read before marking; rows held by another superseder are skipped.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` uses exit codes 0 clean, 1 failed/incomplete, 2 usage, 3 mismatch; mismatches outrank incomplete reads in `runTick` and `combineExit`. Its scheduled writer throws on any emit. `graphIdsFrom` trims, de-duplicates, and rejects empty ids or more than `RECONCILE_GRAPHS_MAX` ids. `parseCacheIndexArgs` accepts only one graph id or `--apply PLAN_ID --confirm`.
- `packages/mcp-server/src/cross-repo-ops.ts` validates key, branch, repo count 2–`CROSS_REPO_MAX_REPOS`, unique canonical repos, and bases before planning; a reused key with a different `fingerprintOf` is refused. Steps move through compare-and-set `moveStep` calls, are serialized per key by `KeyedLock`, create refs with `update-ref <​ref> <​planned> <​zero>`, and undo with `update-ref -d <​ref> <​planned>`. Adopted refs and moved refs are parked, not deleted. Status is `done` only when every step is `applied`.
- `packages/mcp-server/src/cross-repo-store.ts` inserts operation and steps in one transaction, reads back closed-set status/state/detail values or throws, and throws from `setStatus` when no row matches. `packages/mcp-server/src/cross-repo-fake.ts` mirrors the same port and counts writes.
- `packages/mcp-server/src/cross-resource-run.ts` rejects unknown commands/options, unfinished `--period` days, out-of-range samples/batches/row caps, and `--apply` without `--cursor`; `cursorFilePorts` throws when a cursor's scope differs.
- `packages/mcp-server/src/dataplane-router.ts` routing functions perform no I/O in the shown code; `placeRoute` filters cloud stores by policy ceiling, residency, access, and `ok` state, and falls back to local `TODAY` stores.
- `packages/mcp-server/src/dataset-identity.ts` returns the mapped repository when `Object.hasOwn(DATASET_REPOS, dataset)` holds, otherwise the dataset name.

## Connections

- `packages/mcp-server/src/cross-layer-reconcile-run.ts` depends on `cache.ts`, `config.ts`, `greptime.ts`, `index-store.ts`, `extra-planes.ts`, `direct-note-writer.ts`, pair reconcile code, and fabric consistency/plane modules.
- `packages/mcp-server/src/cross-layer-reconcile.ts` depends on cache generation/forget-mark keys, Greptime event queries, memory-forget markers, corpus validation, and redaction.
- `packages/mcp-server/src/cross-repo-ops.ts` depends on repo allowlist, repo scope, scoped git execution, event repo-id canonicalisation, and the `CrossRepoStore` port implemented by `packages/mcp-server/src/cross-repo-fake.ts` and `packages/mcp-server/src/cross-repo-store.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` reuses `EXIT`/`TickResult` from `packages/mcp-server/src/cross-layer-reconcile-run.ts` and depends on config, Greptime, IndexStore, ExtraPlanes, Databend, lakehouse, and fabric backfill/manifest/presence modules.
- `packages/mcp-server/src/dataplane-router.ts` depends only on fabric status types in the shown imports.

## Review notes

- Check exit-code precedence, JSON merge handling, and incomplete-versus-mismatch reporting when changing `packages/mcp-server/src/cross-layer-reconcile-run.ts` or `packages/mcp-server/src/cross-resource-run.ts`.
- Check plan digest, item caps, complete-read gating, and skip reasons when changing repair paths in `packages/mcp-server/src/cross-layer-reconcile.ts`.
- Check that fake and Postgres stores still satisfy `packages/mcp-server/src/cross-repo-store.testkit.ts`, and that create/undo remain create-only and compare-and-delete in `packages/mcp-server/src/cross-repo-ops.ts`.
- Check that new stores or classes cannot widen `PLACEMENT` ceilings or route authoritative classes to cloud in `packages/mcp-server/src/dataplane-router.ts`.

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

- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/cross-repo-fake.ts`
- `packages/mcp-server/src/cross-repo-ops.testkit.ts`
- `packages/mcp-server/src/cross-repo-ops.ts`
- `packages/mcp-server/src/cross-repo-store.testkit.ts`
- `packages/mcp-server/src/cross-repo-store.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataset-identity.ts`
