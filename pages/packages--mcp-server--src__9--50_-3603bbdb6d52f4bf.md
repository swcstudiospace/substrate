<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/50)","sourcesHash":"1009fa61a2d697fe2e04e24b0f9880321f80d1f4048657702b9a8368594c8bcc","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/cross-layer-reconcile-pairs.ts","packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts","packages/mcp-server/src/cross-repo-ops.ts","packages/mcp-server/src/cross-repo-store.testkit.ts"]} -->
# packages/mcp-server/src (9/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This code implements cross-layer reconciliation for memory forgets and per-graph layer pairs, plus durable cross-repository branch fan-out with compensation.

## Interface

- `packages/mcp-server/src/cross-layer-reconcile.ts` exports `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, and `ledgerFromSubstrate`, with report, mismatch, plan, and port types for ledger, index, and cache access.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and adapters `pairLedgerFrom`, `pairIndexFrom`, `pairCacheFrom`; constants include `PAIR_LEDGER_LIMIT`, `PAIR_INDEX_ROWS`, `PAIR_SURFACES`, `WAREHOUSE_MEMORY_TABLE`, and `WAREHOUSE_GRAPH_NODES_TABLE`.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` exports `runTick`, `runPairsTick`, `runPlanesTick`, `combineExit`, `graphIdsFrom`, `parseCacheIndexArgs`, `runCacheIndexPlan`, `runCacheIndexApply`, `renderReport`, `renderPairs`, and `EXIT`; its `main` runs when executed directly.
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs`; its `main` dispatches plan, forget-pair apply, and cache-index plan/apply modes.
- `packages/mcp-server/src/cross-repo-ops.ts` exports `parseBranchFanoutRequest`, `parseBranchFanoutBody`, `fingerprintOf`, `runBranchFanout`, `crossRepoStatus`, `compensateBranchFanout`, and reply builders `crossRepoFanoutReply`, `crossRepoStatusReply`, `crossRepoCompensateReply`.
- `packages/mcp-server/src/cross-repo-fake.ts` exports in-memory `MemoryCrossRepoStore`; `packages/mcp-server/src/cross-repo-ops.testkit.ts` and `packages/mcp-server/src/cross-repo-store.testkit.ts` export test fixtures and shared contract cases.

## Contracts

- Pair verdicts are `clean`, `drift`, `incomplete`, or `unavailable`; truncated ledger or index reads produce `incomplete` with no mismatches, and layer failures wrapped as `PairUnavailable` produce `unavailable`. `BreakerOpenError` maps to `breaker-open`, other errors to `unreadable`; non-`PairUnavailable` errors propagate.
- `reconcileIndexLedger` skips rows newer than `settleMs`, unsourced rows, and `session:`-prefixed sources; remaining rows are counted as matched or `event-not-in-ledger`, capped in reports by `capped` using `RECONCILE_REPORT_MAX`.
- `reconcileCacheIndex` compares every surface in `PAIR_SURFACES`, returns `unavailable` on disabled or malformed cache states, and returns `incomplete`/`generation-moved` if the generation changes during reads. Node differences are reported as `version-mismatch`, `cache-only`, or `index-only`.
- `reconcileDatabendIndex` converts non-safe-integer, negative, missing, or truncated counts to `null`; any `null` yields `unknown`, equal counts yield `in-sync`, otherwise `count-drift`. It catches index-read errors and returns a report.
- Cache-index repair requires `confirm === planId`, a well-formed plan id, a stored note matching `CACHE_INDEX_PLAN_ACTION`, item digest verification, and a fresh state digest match before calling `bump` for each planned item.
- Forget-pair repair in `packages/mcp-server/src/cross-layer-reconcile.ts` requires complete coverage and at most `RECONCILE_PLAN_MAX_ITEMS` items to plan; apply re-checks stored items and skips absent, already-marked, superseded, or other-forget rows.
- Cross-repo operations validate key, branch, repo count (2 to `CROSS_REPO_MAX_REPOS`), duplicate repos, and bases; stored-key reuse requires matching `fingerprintOf`. Steps move through explicit states, status is `done` only when all steps are `applied`, and parked steps force `needs-attention`.

## Connections

- Reconcile code depends on `node:crypto`, `@​substrate/observability`, and internal `cache.ts`, `greptime.ts`, `index-store.ts`, `config.ts`, `memory-forget.ts`, `redact.ts`, `corpus/validate.ts`, and `types.ts`.
- Runners construct `GreptimeClient`, `IndexStore`, SQL access, cache clients, Databend clients, extra-plane readers, and direct note writers.
- Cross-repo code depends on `repo-allowlist.ts`, `repo-executor.ts`, `repo-scope.ts`, `event.ts`, and the `CrossRepoStore` port implemented by `MemoryCrossRepoStore` in tests and other adapters outside the shown sources.

## Review notes

- Check changes to surface filtering in `PAIR_SURFACES`, generation double-read in `reconcileCacheIndex`, truncation thresholds, and digest canonicalization in `planDigest`, `stateDigest`, and `repairDigest`.
- Check that capped mismatch lists retain exact counts and first-item ordering, and that new mismatch reasons update renderers and exit-code combination.
- For cross-repo changes, verify ref read-back after `update-ref`, adopted-ref handling in `undoStep`, per-key locking in `KeyedLock`, and that refusal messages remain fixed strings without echoing input values.
- When store behaviour changes, run the shared cases in `packages/mcp-server/src/cross-repo-store.testkit.ts` against both adapters and the fixtures in `packages/mcp-server/src/cross-repo-ops.testkit.ts`.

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

- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/cross-repo-fake.ts`
- `packages/mcp-server/src/cross-repo-ops.testkit.ts`
- `packages/mcp-server/src/cross-repo-ops.ts`
- `packages/mcp-server/src/cross-repo-store.testkit.ts`
