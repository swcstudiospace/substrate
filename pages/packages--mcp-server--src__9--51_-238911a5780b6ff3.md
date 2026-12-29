<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/51)","sourcesHash":"3ae773df1c0b4556125e29840a3f94db3f6068f8d7b5eab2a86cf2467e0b4bca","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/context-window/tool.ts","packages/mcp-server/src/context-window/types.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts","packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts"]} -->
# packages/mcp-server/src (9/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides a gated per-session context window, pure parsers for court and crew-loop rules, cross-layer reconciliation with confirmed repairs, an operator seed script, and in-memory cross-repo test doubles.

## Interface

- `packages/mcp-server/src/context-window/tool.ts` exports `ContextWindow` (`append`, `window`, `backingStore`, public `plane`), `APPEND_INPUT`, `WINDOW_INPUT`, `Refused`, `Appended`, `Window`, `WindowPlane`, `CONTEXT_WINDOW_DISABLED`, `contextWindowFor`, `useContextWindow`, and `registerContextWindowTools`, which registers `context_append` and `context_window` on an `McpServer`.
- `packages/mcp-server/src/context-window/types.ts` exports `ITEM_KINDS`, `ItemKind`, `ContextItem`, `Scope`, `AppendOutcome`, and the `ContextStore` port (`append`, `read`, `remove`).
- `packages/mcp-server/src/court.ts` exports `parseCourtMode`, `parseRef`, `refText`, `parseRefs`, `parseQuestion`, `caseId`, `caseSubject`, `isCaseId`, `parseOutcome`, `outcomeText`, `encodeCase`, `decodeCase`, `precedentText`, `disputedEntryIds`, and related constants and types.
- `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, `seamVerdict`, and seam packet types.
- `packages/mcp-server/src/cross-layer-reconcile.ts` exports `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, `ledgerFromSubstrate`, ports, report types, and limits.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, `pairLedgerFrom`, `pairIndexFrom`, and `pairCacheFrom`.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` exports `EXIT`, `reconcileOptionsFor`, `scheduledDeps`, `renderReport`, `runTick`, `graphIdsFrom`, `runPairsTick`, `renderPairs`, `runPlanesTick`, `combineExit`, `parseCacheIndexArgs`, `runCacheIndexPlan`, and `runCacheIndexApply`; `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs`; both run only under `import.meta.main`.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level script taking `--admitted-by`; `packages/mcp-server/src/cross-repo-fake.ts` exports `MemoryCrossRepoStore`; `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports fixture builders `repos`, `world`, `runnerWith`, `depsFor`, `request`, plus git readers.

## Contracts

- `ContextWindow.admit` checks disabled first, then null caller, then `surfaceClaimRefusal`. `append` redacts text, truncates at `MAX_ITEM_CHARS`, hashes a supplied `id` when redaction would change it, and otherwise derives the id from kind and stored text. Store exceptions in `append` and `window` are caught, throttled by `warn` to one stderr line per 60s, and surface as `degraded: true` with `stored: false` or an empty assembled window. A `pinned` append uses `plane.pin` only when `plane` is non-null and returns non-null; otherwise it falls through to the store.
- Court refs must number 2–4, parse as `memory:` or `loop:...#...=...`, be distinct, and are sorted by ref text; questions are trimmed to 1–400 characters. `decodeCase` returns `null` for non-JSON or malformed v1 records. `parseOutcome` accepts `merge`, `dismiss`, or `uphold:<​n>` with `n` inside the ref count.
- `planCrew` requires 2–5 known phases strictly increasing in `LOOP_PHASES` order. `seamsFor` keeps only `requires` or `gated_by` edges to an earlier phase of the same loop. `seamVerdict` returns the first passing packet; if none passes it returns the first packet's failure reason, or `no-packet`.
- Reconcile pairs map truncated reads to `incomplete` and wrapped layer failures to `unavailable`; non-`PairUnavailable` and non-`Unavailable` errors propagate. `reconcileDatabendIndex` catches its own index reads and reports `unknown` for missing, invalid, or truncated counts. Core reconcile planning requires complete coverage and at most `RECONCILE_PLAN_MAX_ITEMS` items. Both repair applies refuse unless `confirm` equals `planId`, the stored plan parses and matches its digest, and cache-index apply also requires a fresh read whose `stateDigest` still matches.

## Connections

- The context window depends on `bunRedis`, `DragonflyContextStore`, `assemble`, `redact`, `surfaceClaimRefusal`, and `SubstrateConfig` flags and Dragonfly settings; `contextWindowFor` caches one instance per config in a `WeakMap`.
- The reconcile modules depend on `GreptimeClient`, `IndexStore`, `createReadThroughCache`, cache generation keys, `directNoteWriter`, ledger/index/cache ports, and `BreakerOpenError` classification.
- `packages/mcp-server/src/contract-seed-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, its index migrations, and `seedLoopContractV1`.

## Review notes

- Check admission order, redaction before hashing and truncation, duplicate versus degraded outcomes, and the pinned-plane fall-through when changing the context window.
- Check sorted-ref determinism for `caseId`, strict phase ordering, and first-failure reporting in `seamVerdict` when changing court or crew rules.
- Check that truncated, malformed, and unavailable reads never become `drift` or a plan, that apply paths touch only planned keys, and that exit codes in the two reconcile runners and the seed script still match their returned branches.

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

- `packages/mcp-server/src/context-window/tool.ts`
- `packages/mcp-server/src/context-window/types.ts`
- `packages/mcp-server/src/contract-seed-run.ts`
- `packages/mcp-server/src/court.ts`
- `packages/mcp-server/src/crew-loops.ts`
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-layer-reconcile.ts`
- `packages/mcp-server/src/cross-repo-fake.ts`
- `packages/mcp-server/src/cross-repo-ops.testkit.ts`
