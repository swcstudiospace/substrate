<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/49)","sourcesHash":"dda964fc8c1407e6328840f859398ea2592ab3ea3f02a6464fb7c6733586f4d1","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts","packages/mcp-server/src/cross-layer-reconcile-pairs.ts"]} -->
# packages/mcp-server/src (8/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read-only consistency, consumer-position, promotion, dispute and cross-layer reconciliation logic, plus one operator-run seeding executable, for the memory index, plane, ledger, cache and warehouse counts.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, `ReaderUnsupported`, `ConsistencyOptionError`, reader/report/finding types, and bounds including `FINDING_CODES`, `STORES`, `CONSISTENCY_SCHEMA`, `REPAIR_ACTIONS`. No caller is shown in the given source except internal calls between these functions.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, `ConsolidationWatchSweep`, `BankConsolidationState`, `ConsolidationWatchDeps`, `ConsolidationWatchOutcome`, `CONSOLIDATION_ALERT_SUBJECT` and attempt, backoff, threshold and interval constants.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, `cleanReason` and checkpoint/reset constants. `packages/mcp-server/src/consumer-lag.ts` exports `lagState`, `summarizeLags`, `LAG_BEHIND_S` and `LAG_STALLED_S`. `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, `withOrphans` and registry constants.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `CandidateEntry`, `PromotionDecision` and `decidePromotion`. `packages/mcp-server/src/court.ts` exports `parseCourtMode`, `parseRef`, `parseRefs`, `refText`, `parseQuestion`, `caseId`, `caseSubject`, `isCaseId`, `parseOutcome`, `outcomeText`, `encodeCase`, `decodeCase`, `precedentText`, `disputedEntryIds` and court constants. `packages/mcp-server/src/crew-loops.ts` exports `parseCrewMode`, `parseCrewPhaseRequires`, `crewPhaseOf`, `phaseIndex`, `seamsFor`, `planCrew`, `seamVerdict` and packet/seam types.
- `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` exports `reconcileIndexLedger`, `reconcileCacheIndex`, `reconcileDatabendIndex`, `runPairReconcile`, `planCacheIndexRepair`, `applyCacheIndexRepair`, adapters `pairLedgerFrom`, `pairIndexFrom`, `pairCacheFrom`, and pair/report/plan types and constants. `runPairReconcile` calls the first three reconciles; `applyCacheIndexRepair` calls `reconcileCacheIndex` again.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable with no exports shown; it parses `--admitted-by`, then calls `loadConfig`, `GreptimeClient`, `Substrate`, `index.migrate`, `index.contractRegistry` and `seedLoopContractV1`.

## Contracts

`verifyConsistency` throws `ConsistencyOptionError` for out-of-range options, including non-integer or out-of-bounds limits and an invalid `since`, but converts reader throws and timeouts into `store_unreachable` statuses. Findings are sorted, capped for display while `findings_total` remains exact, and `ok` requires zero findings, every store `ok`, and no `skipped_checks`. Expired, unsourced, underivable, superseded and parked-expected entries are excluded from missing-in-plane findings by the code paths shown; forgotten documents are checked separately and shared documents increment `shared_documents` instead of producing that finding. Ledger pairing uses exact `entry_id` matches plus a bucket heuristic over writer, canonical scope, kind and time window; ambiguous legacy pairing emits `ledger_pairing_ambiguous`. `planRepairs` only returns data and marks `complete` false when listed findings were truncated or any store was unreachable.

`createConsolidationWatch.check` returns `off` when disabled, isolates per-bank read failures into `failed`, deletes an episode when a bank reads clean, consumes an attempt even when recovery calls throw, applies doubling backoff from `baseBackoffMs`, and enqueues at most one terminal alert per episode with a dedupe key built from a SHA-256 hex digest of the bank and a time window. `ConsolidationWatchSweep.start` is idempotent, `stop` clears the interval and awaits an in-flight pass, and `tick` is single-flight and catches pass errors into the log.

`parseCursor` requires an ISO timestamp that round-trips through `Date.toISOString` and an id matching the shown regex. `foldPosition` ignores checkpoint rows from another surface, with a mismatched name or an unparsable cursor, and ignores resets lacking the consumer name, consumer surface or non-empty reason; the last counted row wins. `decideCheckpoint` accepts forward or equal movement and rejects backward movement as `checkpoint-regression`. `cleanReason` requires at least `RESET_REASON_MIN` trimmed characters and truncates the redacted result to `RESET_REASON_MAX`.

`lagState` returns `retired` first, then `no-position` for a null cursor, then `caught-up` for zero lag, otherwise `stalled` or `behind` by strict `>` comparisons against the constants. `summarizeLags` excludes retired consumers, caps `worst` at ten, and orders by severity then lag seconds. `parseRegister` enforces name and programme regexes, a purpose of at least eight trimmed characters, and at most twelve allowed kinds, deduplicated and sorted. `foldConsumers` replaces by surface-plus-name key, revives retired consumers on re-register, keeps the first `registered_at`, and skips malformed rows without throwing.

`decidePromotion` applies its checks in shown order: malformed, unsourced, secret, held `pii` or `speculative`, conflict, already-accepted, then accepted. `decodeCase` returns null for non-JSON, non-object, wrong-version, wrong-status or missing-field input. `parseRefs` requires two to four distinct refs and sorts them by text. `seamVerdict` returns the first passing packet, otherwise the newest packet's failure reason, otherwise `no-packet`. The reconcile pairs return `unavailable` or `incomplete` without drift mismatches for unreadable or truncated reads; `reconcileDatabendIndex` converts missing, invalid or truncated counts to null and never throws in the shown code. `applyCacheIndexRepair` writes nothing unless `confirm` equals `planId`, the stored plan parses and digests match, and a fresh reconcile is neither incomplete nor unavailable and digests to the planned state.

## Connections

`packages/mcp-server/src/consistency-verify.ts` imports from `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts` and `types.ts`. `packages/mcp-server/src/consolidation-watch.ts` imports `node:crypto`, `fabric-outbox.ts` and `metrics-history.ts`. `packages/mcp-server/src/consumer-checkpoint.ts` and `packages/mcp-server/src/consumer-registry.ts` import `redact.ts`. `packages/mcp-server/src/context-matrix-gate.ts` imports `memory-classify.ts` and `redact.ts`. `packages/mcp-server/src/court.ts` imports `node:crypto` and `repo-scope.ts`. `packages/mcp-server/src/crew-loops.ts` imports `loop-event.ts`, `capability-routing.ts` and `repo-scope.ts`. `packages/mcp-server/src/cross-layer-reconcile-pairs.ts` imports `@​substrate/observability`, `cache.ts`, `corpus/validate.ts`, `greptime.ts`, `cross-layer-reconcile.ts`, `redact.ts`, `index-store.ts` and `types.ts`. `packages/mcp-server/src/contract-seed-run.ts` imports `config.ts`, `greptime.ts`, `loop-contract-registry.ts`, `loop-contract-seed.ts` and `service.ts`.

## Review notes

Check option bounds, deadline and timeout handling, pagination progress guards, sorting and truncation flags in `packages/mcp-server/src/consistency-verify.ts`, especially ledger window, grace, skew and lag arithmetic and the ambiguous-pairing search. Check episode deletion, attempt consumption on thrown recovery calls, backoff exponent and alert dedupe window in `packages/mcp-server/src/consolidation-watch.ts`. Check cursor round-trip parsing, fold ordering assumptions and regression handling in `packages/mcp-server/src/consumer-checkpoint.ts`; threshold strictness and retired exclusion in `packages/mcp-server/src/consumer-lag.ts`; and key replacement and revival in `packages/mcp-server/src/consumer-registry.ts`. Check rule ordering in `packages/mcp-server/src/context-matrix-gate.ts`, ref distinctness and case-id inputs in `packages/mcp-server/src/court.ts`, and seam edge filtering plus first-passing-packet behaviour in `packages/mcp-server/src/crew-loops.ts`. Check generation re-read, per-surface comparison, count nulling and confirmed-plan digest checks in `packages/mcp-server/src/cross-layer-reconcile-pairs.ts`, and exit codes for emit failures versus seed success in `packages/mcp-server/src/contract-seed-run.ts`.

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
