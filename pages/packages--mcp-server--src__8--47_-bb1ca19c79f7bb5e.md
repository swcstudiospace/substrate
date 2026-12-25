<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/47)","sourcesHash":"542c8465eeeaaf0461602234234013b4cda75303baefd654ca779d1c349256f4","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts","packages/mcp-server/src/cross-layer-reconcile-repair-run.ts"]} -->
# packages/mcp-server/src (8/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` contains pure consistency, consumer-position, promotion, court, and crew logic, plus operator-run executables for contract seeding and cross-layer repair.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency(readers, options)`, `planRepairs(report)`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, and the `IndexReader`, `PlaneReader`, `LedgerReader`, `OutboxReader`, `ConsistencyOptions`, `ConsistencyReport`, `Finding`, and `RepairPlan` types, plus limit and finding-code constants. `verifyConsistency` returns a `ConsistencyReport`; `planRepairs` returns data only.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`. `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`. `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion(candidate, accepted)`. `packages/mcp-server/src/court.ts` exports `parseCourtMode`, `parseRef`, `parseRefs`, `parseQuestion`, `caseId`, `caseSubject`, `isCaseId`, `parseOutcome`, `outcomeText`, `encodeCase`, `decodeCase`, `precedentText`, and `disputedEntryIds`. `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, and adapters `pairLedgerFrom`, `pairIndexFrom`, `pairCacheFrom`.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable accepting `--admitted-by`. `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` exports `parseRepairArgs` and, when run as main, dispatches plan, apply, and cache-index modes; no other caller is shown in the given source.

## Contracts

- `verifyConsistency` throws `ConsistencyOptionError` for out-of-range options, including an unparseable `since`, empty `bank`, or empty entries in `configuredBanks`. Reader failures become `ReaderFailure` and mark that store `store_unreachable`; findings already collected are retained. `ok` requires zero findings, every store `ok`, and no skipped checks. Findings are sorted by code, bank, id, and document id, then capped at `maxFindings`, while `findings_total` keeps the full count. Entry hashes are checked against both digest forms in `hashMatches`; an empty `entry_hash` is counted unchecked, not failed.
- Ledger pairing in `verifyConsistency` separates exact `entry_id` events from legacy events. Legacy events are matched by writer, canonical scope, kind, and the `[-ledgerSkewMs, ledgerLagMs]` window; when an unmatched entry could own a legacy event already paired to an entry also named exactly, it emits `ledger_pairing_ambiguous` instead of `index_entry_without_ledger_write`. `findContender` binary-searches pairs assumed sorted by event time.
- `decideCheckpoint` allows forward or equal cursors and rejects backward movement as `checkpoint-regression`. `foldPosition` counts checkpoints only from the consumer's own surface and resets only when they name the consumer, carry a non-empty reason, and parse. `lagState` prioritises retired, then no-position, then caught-up, then stalled over behind by `oldestWaitS`. `parseRegister` enforces name and programme patterns, a purpose of at least 8 trimmed characters, and at most 12 allowed kinds.
- `decidePromotion` applies rules in fixed order: malformed, unsourced, secret, pii or speculative, conflict, already-accepted, accepted. `parseRefs` requires 2 to 4 distinct refs and returns them sorted by ref text; `caseId` hashes scope, sorted ref texts, and question. `planCrew` requires 2 to 5 phases strictly increasing in `LOOP_PHASES` order. `seamVerdict` returns the first passing packet, otherwise the newest packet's failure reason, or `no-packet`.
- `reconcileIndexLedger` and `reconcileCacheIndex` return `clean`, `drift`, `incomplete`, or `unavailable`; truncated reads and a generation change during cache comparison produce `incomplete` with no drift claim. `reconcileDatabendIndex` catches index read failures into null counts and yields `unknown` when any count is missing, invalid, or truncated. `applyCacheIndexRepair` writes nothing unless `confirm` equals `planId`, the stored plan digest matches, and a fresh read digests to the recorded `stateSha256`.

## Connections

- `packages/mcp-server/src/consistency-verify.ts` depends on `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`. `packages/mcp-server/src/consumer-checkpoint.ts` and `packages/mcp-server/src/consumer-registry.ts` depend only on `redact.ts` in the shown imports. `packages/mcp-server/src/context-matrix-gate.ts` depends on `memory-classify.ts` and `redact.ts`.
- `packages/mcp-server/src/court.ts` depends on `node:crypto` and `repo-scope.ts`. `packages/mcp-server/src/crew-loops.ts` depends on `loop-event.ts`, `capability-routing.ts`, and `repo-scope.ts`.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` depends on `@​substrate/observability`, `cache.ts`, `corpus/validate.ts`, `greptime.ts`, `cross-layer-reconcile.ts`, `redact.ts`, `index-store.ts`, and `types.ts`. `packages/mcp-server/src/contract-seed-run.ts` depends on `config.ts`, `greptime.ts`, `loop-contract-registry.ts`, `loop-contract-seed.ts`, and `service.ts`. `packages/mcp-server/src/cross-layer-reconcile-repair-run.ts` depends on `cache.ts`, `config.ts`, `cross-layer-reconcile-run.ts`, `cross-layer-reconcile-pairs.ts`, `cross-layer-reconcile.ts`, `direct-note-writer.ts`, `greptime.ts`, `index-store.ts`, and `redact.ts`.

## Review notes

- Check any change to option bounds, paging-progress guards, or deadline and timeout handling in `verifyConsistency`, since these control truncation and `store_unreachable` reporting. Check token handling in `token` and `scrubReason` before adding fields to findings.
- Check ordering assumptions: index pages newest first, ledger and checkpoint rows oldest first, `pairs` sorted for `findContender`, and refs sorted before `caseId`.
- Check canonicalisation in `bucketOf`, `parseScope` use, `checkpointSession`, `cacheBumpItems`, `planDigest`, and `stateDigest`, since mismatches there change pairing or invalidate plans silently.
- Check that new finding codes are added to `FINDING_CODES`, `emptyCounts`, `formatReportText`, and the `planRepairs` switch, and that executables preserve their exit-code and argument-refusal paths.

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
