<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/50)","sourcesHash":"112df45826a3fb1f9cbad3fd5b7a737ea395b7d032bfc3bb51c0180b9a29d69b","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts"]} -->
# packages/mcp-server/src (8/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` compares memory, ledger, cache, and consumer-position records for drift, gates selected promotions and loop handoffs, and emits data-only repair plans without performing most repairs itself.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, `ReaderUnsupported`, `ConsistencyOptionError`, constants including `CONSISTENCY_SCHEMA`, `FINDING_CODES`, `STORES`, and reader/report/repair types. `verifyConsistency` consumes injected `IndexReader`, `PlaneReader`, `LedgerReader`, and optional `OutboxReader`.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, `ConsolidationWatchSweep`, consolidation limits, `CONSOLIDATION_ALERT_SUBJECT`, and state/dependency/outcome types.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`.
- `packages/mcp-server/src/consumer-lag.ts` exports `lagState`, `summarizeLags`, lag thresholds, and lag types.
- `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, `withOrphans`, registry constants, and consumer types.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `CandidateEntry`, `PromotionDecision`, and `decidePromotion`.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable script; it exports nothing and accepts `--admitted-by`.
- `packages/mcp-server/src/court.ts` exports mode/ref/question/outcome parsers, `caseId`, `caseSubject`, `isCaseId`, `encodeCase`, `decodeCase`, `precedentText`, and `disputedEntryIds`.
- `packages/mcp-server/src/crew-loops.ts` exports mode/requirement parsers, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, adapters `pairLedgerFrom`, `pairIndexFrom`, `pairCacheFrom`, pair constants, and report/plan types.

## Contracts

- `verifyConsistency` validates options through bounded integer checks and throws `ConsistencyOptionError`; reader failures become per-store `store_unreachable`, while findings already collected remain. Its `ok` requires zero findings, all stores `ok`, and no skipped checks. Findings are sorted, capped for display, counted exactly in `counts`, and carry tokenized identifiers through `token`.
- Plane checks exclude forgotten, superseded, expired, unsourced, underivable, and parked entries from missing-document findings as encoded in the scan. Ledger pairing uses exact `entry_id` matches plus a writer/scope/kind/time heuristic for legacy events, emitting `ledger_pairing_ambiguous` when that heuristic and an exact match contend.
- `planRepairs` only returns steps; `hash_mismatch` and ledger findings become `unrepairable`, as does an orphan naming no entry.
- Consolidation recovery is bounded by attempts and doubling backoff stored per bank in memory; a clean read deletes the episode, and terminal alerting requires `enqueue !== null` and an unalerted episode.
- Checkpoint movement permits forward or equal cursors and rejects regression; registry and court folds skip malformed rows/refs rather than throwing for those rows.
- `decidePromotion` applies malformed, unsourced, secret, pii/speculative, conflict, already-accepted, then accepted checks in that order.
- Cross-layer pairs return `unavailable` or `incomplete` instead of drift for unreadable or truncated layers. Cache repair requires `confirm === planId`, a digest-valid stored plan, and a fresh state digest match before any `bump`.

## Connections

- Consistency depends on `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`.
- Consolidation depends on `fabric-outbox.ts` types, `metrics-history.ts` timer types, and `node:crypto`.
- Consumer modules depend on `redact.ts` and, for registry enablement, `env-flag.ts`; court depends on `repo-scope.ts` types and `node:crypto`; crew loops depend on `loop-event.ts` and `capability-routing.ts`.
- Context gate depends on `memory-classify.ts` and `redact.ts`.
- The seed script depends on `config.ts`, `greptime.ts`, `loop-contract-registry.ts`, `loop-contract-seed.ts`, and `service.ts`.
- Reconcile pairs depend on `@​substrate/observability`, `cache.ts`, `corpus/validate.ts`, `greptime.ts`, `cross-layer-reconcile.ts`, `redact.ts`, `index-store.ts`, and `types.ts`.

## Review notes

- Check bound, truncation, cursor-progress, timeout, and deadline paths in `verifyConsistency`; any skipped bank or check must keep `ok` false.
- Check ledger bucket canonicalization, skew/lag boundaries, grace/window handling, and ambiguity detection against both exact and legacy events.
- Check shared subject documents, parked retains, and truncated scans before accepting forgotten/orphan findings.
- Check consolidation episode reset, attempt consumption on thrown recovery calls, backoff timing, alert dedupe hashing, and sweep single-flight/stop behavior.
- Check cursor round-tripping, fold ordering, programme/name validation, and lag severity ordering when consumer formats change.
- Check repair-plan completeness flags and that `applyCacheIndexRepair` writes only the two planned generation keys after reconfirmation.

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
