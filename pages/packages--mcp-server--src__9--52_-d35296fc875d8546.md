<!-- openwiki:v1 {"module":"packages/mcp-server/src (9/52)","sourcesHash":"3ae773df1c0b4556125e29840a3f94db3f6068f8d7b5eab2a86cf2467e0b4bca","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/context-window/tool.ts","packages/mcp-server/src/context-window/types.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts","packages/mcp-server/src/cross-layer-reconcile-repair-run.ts","packages/mcp-server/src/cross-layer-reconcile-run.ts","packages/mcp-server/src/cross-layer-reconcile.ts","packages/mcp-server/src/cross-repo-fake.ts","packages/mcp-server/src/cross-repo-ops.testkit.ts"]} -->
# packages/mcp-server/src (9/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the gated context window, pure dispute and crew-loop validators, cross-layer reconcile checks with confirmed repairs, an operator contract seed, and in-memory cross-repository test fixtures.

## Interface

- `packages/mcp-server/src/context-window/tool.ts` exports `ContextWindow`, `contextWindowFor`, `useContextWindow`, `registerContextWindowTools`, `APPEND_INPUT`, `WINDOW_INPUT`, `CONTEXT_WINDOW_DISABLED`, `CONTEXT_WINDOW_DISABLED_MESSAGE`, `DEFAULT_BUDGET_TOKENS`, `MAX_BUDGET_TOKENS`, and the `Appended`, `Window`, `Refused`, and `WindowPlane` types; `registerContextWindowTools` registers `context_append` and `context_window` on an `McpServer`, delegating to `ContextWindow.append` and `ContextWindow.window`.
- `packages/mcp-server/src/context-window/types.ts` exports `ITEM_KINDS`, `ItemKind`, `ContextItem`, `Scope`, `AppendOutcome`, and the `ContextStore` port with `append`, `read`, and `remove`.
- `packages/mcp-server/src/court.ts` exports mode, ref, question, outcome, and case-record parsers and helpers including `parseCourtMode`, `parseRef`, `parseRefs`, `caseId`, `decodeCase`, `precedentText`, and `disputedEntryIds`.
- `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, and `seamVerdict`, plus `PacketFacts` and `SeamVerdict`.
- `packages/mcp-server/src/cross-layer-reconcile.ts` exports `runScheduledReconcile`, `planRepair`, `previewRepair`, `applyRepair`, `storedPlanItems`, `freshItemsWithinPlan`, `repairDigest`, and `ledgerFromSubstrate`; `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and the `pairLedgerFrom`, `pairIndexFrom`, and `pairCacheFrom` adapters.
- `packages/mcp-server/src/cross-layer-reconcile-run.ts` and `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` are executable entry points exporting tick, rendering, argument-parsing, and cache-index plan/apply helpers for their own `main` functions.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable with no exports shown.
- `packages/mcp-server/src/cross-repo-fake.ts` exports `MemoryCrossRepoStore`; `packages/mcp-server/src/cross-repo-ops.testkit.ts` exports git repository fixtures and helpers including `repos`, `world`, `runnerWith`, `depsFor`, `request`, `opOf`, and `stepStates`.

## Contracts

- `ContextWindow.admit` checks enablement before authentication and surface-claim refusal; `append` redacts text, truncates to `MAX_ITEM_CHARS`, derives or hashes ids, deduplicates through the store outcome, and converts store exceptions or a null store into `degraded` results rather than throwing; `window` similarly returns an assembled empty or partial window with `degraded` set.
- `parseRefs` requires 2 to 4 distinct refs and sorts them; `decodeCase` returns null for malformed JSON or malformed v1 records; `planCrew` requires 2 or more phases in strictly increasing canonical order; `seamVerdict` returns the first passing packet or the newest failing packet's reason.
- Reconcile comparisons return `clean`, `drift`, `incomplete`, or `unavailable` verdicts; truncated reads produce `incomplete` with no mismatch claim, and layer failures caught as unavailable produce `unavailable`. `reconcileDatabendIndex` never throws and maps any unreadable or invalid count to `unknown`.
- `planRepair` and `planCacheIndexRepair` write one ledger plan note only for repairable drift on a complete read; both apply functions refuse without `confirm` equal to the plan id, refuse malformed or digest-mismatched plans, and `applyCacheIndexRepair` also refuses when a fresh read digests differently from the planned state.
- `MemoryCrossRepoStore.create` returns the existing operation without writing when the key already exists; `moveStep` returns false when the step is missing or its state is not in the allowed `from` list.

## Connections

- `packages/mcp-server/src/context-window/tool.ts` depends on `../cache.ts`, `../config.ts`, `../mcp-attribution.ts`, `../redact.ts`, `../types.ts`, `./assemble.ts`, `./dragonfly-store.ts`, and `./store.ts`.
- `packages/mcp-server/src/court.ts` depends only on `node:crypto` and the `ParseOutcome` type from `./repo-scope.ts`; `packages/mcp-server/src/crew-loops.ts` depends on `./loop-event.ts`, `./capability-routing.ts`, and `./repo-scope.ts`.
- The reconcile files depend on `./cache.ts`, `./config.ts`, `./greptime.ts`, `./index-store.ts`, `./redact.ts`, `./memory-forget.ts`, `./corpus/validate.ts`, and, in the runner files, `./direct-note-writer.ts`, `./extra-planes.ts`, fabric consistency modules, and `./planes/databend.ts`.
- `packages/mcp-server/src/contract-seed-run.ts` depends on `./config.ts`, `./greptime.ts`, `./loop-contract-registry.ts`, `./loop-contract-seed.ts`, and `./service.ts`.
- `packages/mcp-server/src/cross-repo-ops.testkit.ts` depends on `./cross-repo-ops.ts`, `./cross-repo-fake.ts`, `./repo-allowlist.ts`, `./repo-executor.ts`, `./repo-scope.ts`, and `./types.ts`.

## Review notes

- Check that `admit` ordering, redaction before storage and id hashing, and the pinned-item slot derivation in `ContextWindow.append` are unchanged together, since they jointly determine identity and deduplication.
- Check that any new mismatch reason or verdict in the reconcile pairs is handled by the renderers and exit-code combination in `packages/mcp-server/src/cross-layer-reconcile-run.ts`, and that truncated or unavailable reads still plan nothing.
- Check that plan digest, stored-plan parsing, and fresh-read comparison change together across `packages/mcp-server/src/cross-layer-reconcile.ts` and `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`; a change to one without the others makes stored plans unappliable.
- Check that `MemoryCrossRepoStore` state transitions and copy-on-read behaviour in `packages/mcp-server/src/cross-repo-fake.ts` still match the `CrossRepoStore` contract exercised through `packages/mcp-server/src/cross-repo-ops.testkit.ts`.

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
