<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/51)","sourcesHash":"bf75b71a7f642d2f35a71e62fe4b6059edce8538dcfa05d974a01129164f6809","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/consistency-run.ts","packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/feed.ts","packages/mcp-server/src/context-window/store.ts"]} -->
# packages/mcp-server/src (8/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase checks and repairs drift between memory stores, tracks consumers and consolidation health, gates context-matrix promotion, and maintains bounded per-session context windows.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `scrubReason`, `defaultDocumentId`, `findContender`, related constants including `STORES`, `FINDING_CODES`, `MAX_ENTRIES_CEILING`, and reader/report/repair types.
- `packages/mcp-server/src/consistency-run.ts` exports `CONSISTENCY_USAGE`, `ConsistencyUsageError`, `ConsistencyArgs`, `parseConsistencyArgs`, `RepairPorts`, `RepairOutcome`, `RepairRun`, `executeRepairPlan`, `RunnerContext`, `RunnerDeps`, `RunResult`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, and `openRealContext`; its `import.meta.main` block calls `runConsistency` and exits with its code.
- `packages/mcp-server/src/consolidation-watch.ts` exports `BankConsolidationState`, `ConsolidationWatchOutcome`, `ConsolidationWatchDeps`, `createConsolidationWatch`, `ConsolidationWatchSweep`, and attempt, backoff, pending-threshold, sweep-interval, and alert-subject constants.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, `cleanReason`, and checkpoint constants; `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `CandidateEntry`, `PromotionDecision`, and `decidePromotion`.
- `packages/mcp-server/src/context-window/assemble.ts` exports `estimateTokens` and `assemble`; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `CONTEXT_PREFIX` and `DragonflyContextStore`; `packages/mcp-server/src/context-window/feed.ts` exports `FEED_CAPACITY`, `FedItem`, and `WindowFeed`; `packages/mcp-server/src/context-window/store.ts` exports size/TTL constants and `MemoryContextStore`.

## Contracts

- `parseConsistencyArgs` in `packages/mcp-server/src/consistency-run.ts` accepts only seven named flags, each at most once, value flags only as separate arguments, no positionals; it validates bank, limit, and ISO `since`, rejects `--repair-orphans` or `--server-stopped` without `--repair`, and rejects `--repair` without `--server-stopped`.
- `runConsistency` returns codes 0, 1, 2, or 3: 2 for usage/refusal, 3 when a store is unreadable or checks were skipped even if drift was found, otherwise 1 for findings and 0 for none; repair is skipped unless index and plane both read `ok`.
- `executeRepairPlan` requires each action to have a known name/class and exactly one final write of its kind; it re-evaluates `require` steps and re-reads the starting entry row before writing, yields `repaired`/`already_consistent`/`skipped`/`failed`, scrubs failure reasons, continues after a throwing port, and after a retain deletes a recreated document if the entry was meanwhile forgotten and not shared.
- `verifyConsistency` in `packages/mcp-server/src/consistency-verify.ts` applies per-reader timeout and total deadline, marks a throwing reader's store `store_unreachable`, keeps prior findings, bounds entries/documents/ledger events/findings, sorts findings, caps listed findings while preserving totals, and sets `ok` only with zero findings, all stores `ok`, and no skipped checks.
- `planRepairs` maps missing-plane and forgotten-in-plane findings to `safe` actions, orphan/duplicate findings with needed ids to `orphan` actions, and hash or ledger findings and id-less orphans to `unrepairable`.
- `createConsolidationWatch.check` in `packages/mcp-server/src/consolidation-watch.ts` returns `off` when disabled, otherwise counts per-bank read/recovery/alert failures without stopping other banks, limits recovery to `maxAttempts` with doubling backoff, triggers consolidation for large pending backlogs, and enqueues at most one terminal alert per episode when `enqueue` is non-null.
- `decideCheckpoint` in `packages/mcp-server/src/consumer-checkpoint.ts` allows forward or equal cursors and rejects backward cursors; `foldPosition` ignores checkpoints from other surfaces or with unparseable cursors and resets lacking name, consumer surface, or reason.
- `decidePromotion` in `packages/mcp-server/src/context-matrix-gate.ts` applies checks in order: malformed, unsourced, secret, pii/speculative held, conflict held, already-accepted, then accepted.
- `assemble` in `packages/mcp-server/src/context-window/assemble.ts` estimates tokens as `ceil(length/4)`, fills by `ITEM_KINDS` order newest-first within kind, and once an `output` item does not fit, drops all older output items.

## Connections

- `packages/mcp-server/src/consistency-run.ts` depends on `./config.ts`, `./consistency-verify.ts`, `./greptime.ts`, `./index-store.ts`, `./memory-forget.ts`, `./memory-retain.ts`, `./planes/hindsight.ts`, and `./types.ts`.
- `packages/mcp-server/src/consistency-verify.ts` depends on `./event.ts`, `./memory-forget.ts`, `./memory-policy.ts`, `./memory-retain.ts`, `./memory-write.ts`, `./redact.ts`, and `./types.ts`.
- `packages/mcp-server/src/consolidation-watch.ts` depends on `./fabric-outbox.ts` and `./metrics-history.ts` types; `packages/mcp-server/src/consumer-checkpoint.ts` and `packages/mcp-server/src/consumer-registry.ts` depend on `./redact.ts`, with the latter also on `./env-flag.ts`.
- `packages/mcp-server/src/context-matrix-gate.ts` depends on `./memory-classify.ts` and `./redact.ts`; the context-window files depend on `./types.ts` within that directory plus `../cache.ts`, `../config.ts`, `../repo-scope.ts`, `../types.ts`, and `./tool.ts` as shown.

## Review notes

- Check any flag, exit-code, repair-shape, or re-read change in `packages/mcp-server/src/consistency-run.ts` against the strict parser, the `--server-stopped` gate, scrubbed output, and no index/ledger writes through `RepairPorts`.
- Check changes to `packages/mcp-server/src/consistency-verify.ts` for reader-timeout/deadline handling, truncated-scan ledger windowing, legacy-event pairing and ambiguity, shared/forgotten document handling, and `ok` only when stores and coverage are complete.
- Check watch, checkpoint, registry, and lag changes for per-bank isolation, episode reset on clean reads, forward-only checkpoints, chain-order folding, and retired/no-position handling.
- Check gate and window changes for rule ordering, redaction/classification use, per-kind bounds, TTL/expiry, duplicate-id handling, and token-estimate reporting.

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

- `packages/mcp-server/src/consistency-run.ts`
- `packages/mcp-server/src/consistency-verify.ts`
- `packages/mcp-server/src/consolidation-watch.ts`
- `packages/mcp-server/src/consumer-checkpoint.ts`
- `packages/mcp-server/src/consumer-lag.ts`
- `packages/mcp-server/src/consumer-registry.ts`
- `packages/mcp-server/src/context-matrix-gate.ts`
- `packages/mcp-server/src/context-window/assemble.ts`
- `packages/mcp-server/src/context-window/dragonfly-store.ts`
- `packages/mcp-server/src/context-window/feed.ts`
- `packages/mcp-server/src/context-window/store.ts`
