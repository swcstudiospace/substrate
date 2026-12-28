<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/48)","sourcesHash":"dda964fc8c1407e6328840f859398ea2592ab3ea3f02a6464fb7c6733586f4d1","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts"]} -->
# packages/mcp-server/src (8/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure consistency, consumer-position, promotion-gating, dispute, and reconciliation logic, plus one operator-run contract seeding script.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, `ReaderUnsupported`, `ConsistencyOptionError`, and the reader, option, finding, coverage, counts, and repair types. `verifyConsistency` consumes injected `IndexReader`, `PlaneReader`, `LedgerReader`, and optional `OutboxReader` implementations.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, whose returned `check()` performs one sweep, and `ConsolidationWatchSweep`, which schedules `check()` through injected timers.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`.
- `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion` over `CandidateEntry` values.
- `packages/mcp-server/src/court.ts` exports ref, question, and outcome parsers, `caseId`, `caseSubject`, `isCaseId`, `encodeCase`, `decodeCase`, `precedentText`, and `disputedEntryIds`.
- `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and adapters `pairLedgerFrom`, `pairIndexFrom`, and `pairCacheFrom`.
- `packages/mcp-server/src/contract-seed-run.ts` exports nothing; its top-level code parses `--admitted-by`, builds services, migrates the index, seeds the registry, and exits `0` or `1` according to event-emission failures, or `2` for usage errors.

## Contracts

`verifyConsistency` throws `ConsistencyOptionError` for invalid options, but converts reader failures and timeouts into per-store `store_unreachable` states. Its `ok` result requires zero findings, every store `ok`, and no skipped checks. Findings are sorted and capped for display while `findings_total` retains the full count. `planRepairs` emits plane-only instruction data for missing, forgotten, orphan, and duplicate documents; hash and ledger findings are returned as unrepairable.

`foldPosition` ignores checkpoints from another surface, mismatched names, and malformed cursors; `decideCheckpoint` accepts equal or forward cursors and rejects backward movement. `foldConsumers` lets later register or retire rows replace earlier state for the same surface and name, skipping malformed rows. `lagState` gives retired and missing-position states precedence, and uses strict `>` comparisons against the behind and stalled thresholds.

`decidePromotion` applies its checks in fixed order: malformed, unsourced, secret, held personal-data or speculative content, conflict, already-accepted, then accepted. Court parsing requires 2–4 distinct refs, derives case ids from scope, sorted refs, and question, and `decodeCase` returns `null` for malformed stored records. Crew seams consider only same-loop `requires` or `gated_by` edges to an earlier phase; `seamVerdict` returns the first passing packet or the newest packet’s failure reason.

Cross-layer comparisons claim `clean` or `drift` only from complete reads; truncated reads produce `incomplete`, and unreadable or breaker-blocked layers produce `unavailable`. `reconcileDatabendIndex` converts unreadable or invalid counts to `null` and state `unknown`. Cache repair requires `confirm` to equal the plan id, validates plan and state digests against a fresh read, and only then bumps the recorded keys.

## Connections

`packages/mcp-server/src/consistency-verify.ts` depends on helpers from `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`. Checkpoint, registry, gate, and reconcile code uses `redact.ts`; registry and checkpoint folds operate on caller-supplied rows rather than performing reads themselves.

`packages/mcp-server/src/court.ts` uses Node `crypto` and the `ParseOutcome` type from `repo-scope.ts`. `packages/mcp-server/src/crew-loops.ts` uses phase definitions from `loop-event.ts` and requirement parsing from `capability-routing.ts`. `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` depends on cache keys, Greptime query types, cross-layer reconcile ledger types, index-store types, corpus validation, and `BreakerOpenError` from `@​substrate/observability`. `packages/mcp-server/src/contract-seed-run.ts` wires `config.ts`, `greptime.ts`, `loop-contract-seed.ts`, and `service.ts`.

## Review notes

Check option bounds, deadline and timeout handling, pagination-progress guards, and deterministic sorting when changing `consistency-verify.ts`. Preserve the legacy-ledger pairing order and ambiguity reporting.

Check that checkpoint and registry inputs remain in oldest-first chain order, because both folds let later rows win. Preserve cursor round-tripping, exact threshold comparisons, and capped worst-consumer output.

Check promotion-rule precedence, court ref sorting, crew phase ordering, and packet-check order. For reconciliation, verify that truncation, generation movement, malformed cache data, and breaker failures never become drift claims. For cache repair, test unconfirmed, stale-plan, changed-state, and partial-bump paths.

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
- `packages/mcp-server/src/consolidation-watch.ts`
- `packages/mcp-server/src/consumer-checkpoint.ts`
- `packages/mcp-server/src/consumer-lag.ts`
- `packages/mcp-server/src/consumer-registry.ts`
- `packages/mcp-server/src/context-matrix-gate.ts`
- `packages/mcp-server/src/contract-seed-run.ts`
- `packages/mcp-server/src/court.ts`
- `packages/mcp-server/src/crew-loops.ts`
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`
