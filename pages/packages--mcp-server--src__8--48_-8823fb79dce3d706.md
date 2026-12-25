<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/48)","sourcesHash":"542c8465eeeaaf0461602234234013b4cda75303baefd654ca779d1c349256f4","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts","packages/mcp-server/src/cross-layer-reconcile-repair-run.ts"]} -->
# packages/mcp-server/src (8/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read-only consistency checks across memory stores, ledger-consumer position and registry logic, several pure promotion and dispute gates, and operator-run seed and repair entry points.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `scrubReason`, `defaultDocumentId`, `findContender`, reader interfaces (`IndexReader`, `PlaneReader`, `LedgerReader`, `OutboxReader`), report and repair types, `FINDING_CODES`, `STORES`, limit constants, `ConsistencyOptionError`, and `ReaderUnsupported`.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`; `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion`; `packages/mcp-server/src/court.ts` exports mode, ref, question, case-id, outcome, case-record, precedent, and disputed-entry helpers; `packages/mcp-server/src/crew-loops.ts` exports mode and phase-requirement parsers, `crewPhaseOf`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and the `pairLedgerFrom`, `pairIndexFrom`, and `pairCacheFrom` adapters.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable script; `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs` and runs `main` only when `import.meta.main`. Within the given source, the latter calls the reconcile, plan, preview, and apply functions from the pair and reconcile modules.

## Contracts

- `verifyConsistency` throws `ConsistencyOptionError` for out-of-range options, including an unparseable `since` or empty bank name. Reader errors and timeouts are converted to `store_unreachable` status for that store; retained findings are kept, and `ok` requires zero findings, every store `ok`, and no skipped checks. Findings are sorted and capped while `counts.findings_total` remains exact for examined data. Expired, unsourced, underivable, superseded, and parked-retain entries are excluded from specific missing-document findings as coded; ledger comparison uses exact `entry_id` matches plus a writer/scope/kind/time heuristic and emits `ledger_pairing_ambiguous` rather than choosing between contenders.
- `parseCursor` accepts only an ISO timestamp that round-trips through `Date.toISOString()` plus an id matching its pattern. `decideCheckpoint` allows forward or equal movement, reports equal as deduplicated, and rejects backward movement. `foldPosition` and `foldConsumers` ignore rows failing their coded field and surface checks; later counted rows replace earlier state as implemented.
- `decidePromotion` applies malformed, unsourced, secret, held, conflict, already-accepted, and accepted outcomes in fixed order.
- `parseRefs` requires 2–4 distinct refs and sorts them; `decodeCase` returns `null` for malformed JSON or malformed v1 records.
- `reconcileIndexLedger` and `reconcileCacheIndex` return `drift` or `clean` only for complete reads; truncated, generation-moved, unreadable, disabled, malformed, or breaker-open cases return `incomplete` or `unavailable`. `reconcileDatabendIndex` converts failed, truncated, or invalid counts to `null` and state `unknown`. `applyCacheIndexRepair` writes nothing unless `confirm` equals `planId`, the stored plan validates against its digest, and a fresh read matches the recorded state digest.

## Connections

- `packages/mcp-server/src/consistency-verify.ts` imports from `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`.
- The consumer modules depend mainly on `redact.ts`; `context-matrix-gate.ts` depends on `memory-classify.ts` and `redact.ts`; `crew-loops.ts` depends on `loop-event.ts`, `capability-routing.ts`, and `repo-scope.ts`; `court.ts` uses `node:crypto` and `repo-scope.ts`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` depends on `@​substrate/observability`, `cache.ts`, `corpus/validate.ts`, `greptime.ts`, `cross-layer-reconcile.ts`, `index-store.ts`, and `types.ts`. The executable scripts depend on `config.ts`, `greptime.ts`, `index-store.ts`, `service.ts`, cache construction, and direct note writing.

## Review notes

- Check changes to bounds, page-progress guards, deadlines, concurrency, and truncation flags in `consistency-verify.ts` and `cross-layer-reconcile-pairs.ts`; these control whether absence of findings can be reported as `ok`, `clean`, or `in-sync`.
- Check that report details, reasons, purposes, and repair details still pass through `scrubReason`, `token`, or `redact` as coded, and that findings carry ids and fixed fields rather than entry text.
- Check shared-document handling for subject-addressed documents, truncated scans, and missing `documentShared` readers before changing orphan or forgotten-entry logic.
- Check ledger bucket construction, canonical scope handling, lag/skew/grace windows, and `findContender` ordering before changing pairing; ambiguity must remain a finding rather than a guessed match.
- Check `planRepairs` remains data-only and that any executor-facing repair retains its preconditions; for cache-index repair, verify plan id confirmation, item digest, state digest, and the generation-moved re-read.
- Check env-mode parsers still default unknown values to `off`, and checkpoint, registry, court, crew, and promotion parsers still reject or ignore malformed input exactly as their current branches do.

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

- `packages/mcp-server/src/consistency-verify.ts`
- `packages/mcp-server/src/consumer-checkpoint.ts`
- `packages/mcp-server/src/consumer-lag.ts`
- `packages/mcp-server/src/consumer-registry.ts`
- `packages/mcp-server/src/context-matrix-gate.ts`
- `packages/mcp-server/src/contract-seed-run.ts`
- `packages/mcp-server/src/court.ts`
- `packages/mcp-server/src/crew-loops.ts`
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
- `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts`
