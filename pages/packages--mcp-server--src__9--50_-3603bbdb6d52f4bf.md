<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/50)","sourcesHash":"296e155c1ecf1805b7305dabf1d48dc73c781d49e0e16302f44bdaa68da0795b","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts","packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts","packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts"]} -->
# packages/mcp-server/src (9/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the scheduled and operator-run cross-layer reconcile for memory forgets, durable cross-repository branch fan-out operations, and hand-run cross-resource consistency and backfill checks.

## Interface

- `packages/mcp-server/src/cross-layer-reconcile.ts` exports `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, `ledgerFromSubstrate`, constants `RECONCILE_PLAN_ACTION`, `RECONCILE_APPLIED_ACTION`, `RECONCILE_LEDGER_LIMIT`, `RECONCILE_PLAN_MAX_ITEMS`, `RECONCILE_REPORT_MAX`, and the `ReconcileDeps`, `ReconcileLedger`, `ReconcileIndex`, `ReconcileCache`, `CrossLayerReport`, `RepairItem`, `PlanRun`, `ApplyRun` types.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` exports `EXIT`, `RECONCILE_WINDOW_MS`, `reconcileOptionsFor`, `scheduledDeps`, `renderReport`, `runTick`, `graphIdsFrom`, `runPairsTick`, `renderPairs`, `runPlanesTick`, `combineExit`, `parseCacheIndexArgs`, `runCacheIndexPlan`, `runCacheIndexApply`; its `main` runs under `import.meta.main`.
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs` and `RepairArgs`; it imports `runCacheIndexPlan`/`runCacheIndexApply`, `EXIT`, and `renderReport` from the run file and `planRepair`/`applyRepair`/`previewRepair` from the reconcile core.
- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, the `crossRepoFanoutReply`/`crossRepoStatusReply`/`crossRepoCompensateReply` reply builders, and the `CrossRepoStore`, `CrossRepoDeps`, `CrossRepoOperation`, `CrossRepoStep` types plus state/detail/status constants.
- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`; `packages/mcp-server/src/cross-repo-fake.ts` exports `MemoryCrossRepoStore` with a public `writes` counter. `packages/mcp-server/src/cross-repo-store.testkit.ts` exports `crossRepoStoreContract`; `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports `repos`, `world`, `runnerWith`, `depsFor`, `request`, `git`, `refIn`, `stepStates`.
- `packages/mcp-server/src/cross-resource-run.ts` exports `parseConsistencyArgs`, `cursorFilePorts`, `runConsistency`, `openStores`, `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, and the `ConsistencyArgs`, `BackfillRequest`, `ConsistencyStores` types.

## Contracts

- Reconcile coverage is `complete` only when the ledger window is untruncated, the key set is untruncated, and there are no malformed or partial forget notes; `planRepair` returns `refused: "incomplete-coverage"` or `"too-many-items"` (over `RECONCILE_PLAN_MAX_ITEMS`) without emitting a plan note. Report-only mismatch reasons (`unnoted-forget`, `forget-not-in-index`) produce no `RepairItem`.
- `applyRepair` returns `not-confirmed` unless `confirm === planId`, `plan-invalid` for a malformed id or a stored note failing `parseStoredPlan` (including digest mismatch via `repairDigest`, more than one cache mark, or an index mark without a cache mark), and `plan-not-found` when no note has that id. The repair-run apply path additionally rejects when a fresh `previewRepair` is incomplete or `freshItemsWithinPlan` is false.
- Index marking goes through `markMemoryForgotten` grouped by marker; entries already marked, held by another marker, absent, or un-changed by the write are recorded in `skipped` with reasons `already-marked`, `forgotten-by-other`, `superseded`, `absent`, `raced`. A failure after marks triggers `recordPartialApply`, which swallows its own write error.
- Cross-repo steps move only via `moveStep` compare-and-set on the named `from` states; `create` is insert-on-conflict and returns the stored operation. `runBranchFanout` refuses `key-reused` on fingerprint mismatch, gates every repo via `gateRepo` before any write, creates refs with `update-ref <​ref> <​planned> <​zero-filled>`, and deletes with `update-ref -d <​ref> <​planned>`. Terminal statuses `done`/`rolled-back` short-circuit `drive`; `compensate` parks `applying` steps as `apply-unknown`.
- Exit codes are mapped through `EXIT` (`clean: 0, failed: 1, usage: 2, mismatch: 3`); in `combineExit` a mismatch outranks an incomplete read. `parseConsistencyArgs` rejects unfinished `--period` days, out-of-range `--sample`/`--batch`/`--max-rows`, and `--apply` without `--cursor`.

## Connections

- Reconcile files import from `packages/mcp-server/src/cache.ts`, `config.ts`, `greptime.ts`, `index-store.ts`, `direct-note-writer.ts`, `redact.ts`, `memory-forget.ts`, `corpus/validate.ts`, and `cross-layer-reconcile-pairs.ts`; the scheduled run also imports `extra-planes.ts`, `fabric/consistency-events.ts`, `fabric/consistency-live.ts`, `fabric/reconcile-rows.ts`, and `planes/databend.ts`.
- Cross-repo code imports `repo-allowlist.ts`, `repo-executor.ts`, `repo-scope.ts`, `event.ts`, and `worktree-registry.ts` (only the `RunUnderGate` type in the store).
- `packages/mcp-server/src/cross-resource-run.ts` imports `fabric/backfill.ts`, `fabric/consistency-live.ts`, `fabric/manifest.ts`, `fabric/presence.ts`, `iceberg-lakehouse-open.ts`, `timescale-ledger.ts`, `ledger-period-archive.ts`, and several `planes/*` clients.

## Review notes

- Check that `parseItem`/`parseStoredPlan` and `repairItemsOf` stay symmetric: any new `RepairItem` shape must round-trip the digest, the cache-mark pairing rule, and `sameItem`/`freshItemsWithinPlan`.
- Check exit-code precedence when touching `runTick`, `runPlan`, `runApply`, or `combineExit`, and that truncated/malformed coverage still blocks planning rather than only reporting.
- Check that new git effects in `cross-repo-ops.ts` still read the ref back after the write, remain under `operationLocks.run(key, ...)`, and never widen the `update-ref` old-value arguments.
- Check that both `CrossRepoStore` adapters pass `crossRepoStoreContract` unchanged, including `setStatus` throwing for a missing key.
- Check resource cleanup in the CLI `main` functions: `index.close()`, `sql.close()`, `ExtraPlanes.stop()`, and store closers run in `finally`, and error output stays through `redact(...).slice(0, 300)`.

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
