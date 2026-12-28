<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/49)","sourcesHash":"112df45826a3fb1f9cbad3fd5b7a737ea395b7d032bfc3bb51c0180b9a29d69b","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts"]} -->
# packages/mcp-server/src (8/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides pure consistency, registry, checkpoint, gating, and reconciliation logic for memory, ledger, and graph state, plus one operator-run contract seeding executable.

## Interface

`packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, `ReaderUnsupported`, `ConsistencyOptionError`, finding/store constants, limits, and reader/report/repair types. `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, `ConsolidationWatchSweep`, alert/backoff/threshold constants, and consolidation types. `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`. `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`. `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`. `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion`. `packages/mcp-server/src/court.ts` exports ref/question/outcome parsers, `caseId`, `caseSubject`, `isCaseId`, `encodeCase`, `decodeCase`, `precedentText`, and `disputedEntryIds`. `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, and `seamVerdict`. `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and the `pairLedgerFrom`, `pairIndexFrom`, and `pairCacheFrom` adapters. `packages/mcp-server/src/contract-seed-run.ts` exports nothing in the shown source; it runs at top level, parses `--admitted-by`, calls the seed, emits registration records, and sets the process exit code. No other callers are shown.

## Contracts

`verifyConsistency` throws `ConsistencyOptionError` for out-of-range options; reader timeout, deadline, or failure marks that store `store_unreachable` and prevents `ok`. It caps entries, findings, documents, ledger events, pages, and concurrency, detects non-progressing cursors, sorts findings, and sets `truncated` when a bound cuts work. Expected plane presence excludes non-current, expired, unsourced, underivable, and parked entries. Forgotten documents shared with a live entry are counted separately rather than reported. Ledger pairing uses exact `entry_id` first in effect alongside the writer/scope/kind/time heuristic for legacy events, reports `ledger_pairing_ambiguous` rather than choosing a contender, and applies window, lag, skew, and grace bounds. `planRepairs` only returns step data; missing ids, `hash_mismatch`, ledger findings, and entry-less orphans become `unrepairable`.

In `packages/mcp-server/src/consolidation-watch.ts`, disabled mode returns `{state:"off"}`. One bank's read failure increments `failed` and does not stop later banks. Recovery consumes an attempt even when a recovery call throws, doubles backoff, and sends at most one terminal alert per in-memory episode. `packages/mcp-server/src/consumer-checkpoint.ts` accepts only round-tripping ISO cursors with matching ids, counts checkpoints only from the consumer's own surface, and rejects backward checkpoints in `decideCheckpoint`. `packages/mcp-server/src/consumer-lag.ts` gives retired precedence, then `no-position`, and uses strict `>` thresholds at 60 and 3600 seconds. `packages/mcp-server/src/consumer-registry.ts` rejects malformed names, programmes, short purposes, and kinds outside the allowed set; `foldConsumers` lets later notes replace or revive earlier ones and ignores retirements for unknown consumers. `packages/mcp-server/src/context-matrix-gate.ts` applies malformed, unsourced, secret, pii/speculative, conflict, already-accepted, then accepted checks in that order.

`packages/mcp-server/src/court.ts` requires 2–4 distinct sorted refs, derives `ct_` ids from scope/refs/question, and returns `null` from `decodeCase` for malformed records. `packages/mcp-server/src/crew-loops.ts` seams are only same-loop `requires`/`gated_by` edges to earlier phases; `seamVerdict` returns the first passing packet or the newest packet's failure reason. In `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`, truncated ledger/index reads return `incomplete` without mismatches, layer failures converted to `PairUnavailable` return `unavailable`, and other errors propagate. Cache repair planning requires `drift`; applying it requires `confirm === planId`, a valid note and digests, and a fresh state digest match before any bump.

## Connections

`packages/mcp-server/src/consistency-verify.ts` depends on `./event.ts`, `./memory-forget.ts`, `./memory-policy.ts`, `./memory-retain.ts`, `./memory-write.ts`, `./redact.ts`, and `./types.ts`. `packages/mcp-server/src/consolidation-watch.ts` uses `node:crypto`, `./fabric-outbox.ts`, and `./metrics-history.ts`. The consumer modules use `./redact.ts` and `./env-flag.ts` where shown. `packages/mcp-server/src/context-matrix-gate.ts` uses `./memory-classify.ts` and `./redact.ts`. `packages/mcp-server/src/court.ts` and `packages/mcp-server/src/crew-loops.ts` use `ParseOutcome` from `./repo-scope.ts`; crew code also uses `./loop-event.ts` and `./capability-routing.ts`. `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` uses `@​substrate/observability`, `./cache.ts`, `./corpus/validate.ts`, `./greptime.ts`, `./cross-layer-reconcile.ts`, `./redact.ts`, `./index-store.ts`, and `./types.ts`. `packages/mcp-server/src/contract-seed-run.ts` uses `./config.ts`, `./greptime.ts`, `./loop-contract-registry.ts`, `./loop-contract-seed.ts`, and `./service.ts`.

## Review notes

Check option bounds and ceiling changes, cursor-progress guards, and whether new exclusions alter expected-entry or ledger counts. Preserve ledger exact/heuristic interaction and ambiguity reporting. Verify shared-document handling still requires current ownership or `documentShared`, and that truncated scans cannot create orphan or missing-entry claims. For watch changes, check attempt consumption, backoff timing, alert dedupe window, and per-bank failure isolation. For checkpoint, registry, court, and crew changes, check fold order, identity keys, strict validation, and sorted deterministic outputs. For cache repair, check plan/state digest inputs and that no bump occurs on refusal paths.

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
