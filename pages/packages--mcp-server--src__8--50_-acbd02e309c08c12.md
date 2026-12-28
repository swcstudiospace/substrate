<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/50)","sourcesHash":"0b9aeb43682b0beb5ec7bd806282601c5369dbb3f0ac043c9afa796002a2caab","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/store.ts","packages/mcp-server/src/context-window/tool.ts","packages/mcp-server/src/context-window/types.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts"]} -->
# packages/mcp-server/src (8/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides cross-store consistency checks, consumer position and lag tracking, consolidation recovery, and bounded context-window storage for `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency(readers, options)`, `planRepairs(report)`, `formatReportJson(report)`, `formatReportText(report)`, `defaultDocumentId(entry)`, `findContender(...)`, `scrubReason(text)`, plus reader interfaces, finding/store constants, and `ConsistencyOptionError`/`ReaderUnsupported`.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch(deps)` returning `{ check() }`, and `ConsolidationWatchSweep` with `start()`, `stop()`, and `tick()`.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, `cleanReason`, and `checkpointSession`; `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `parseRegister`, `foldConsumers`, `isUnchanged`, `withOrphans`, and `consumersFromEnv`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion(candidate, accepted)`.
- `packages/mcp-server/src/context-window/assemble.ts` exports `assemble` and `estimateTokens`; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `DragonflyContextStore`; `packages/mcp-server/src/context-window/store.ts` exports `MemoryContextStore`; `packages/mcp-server/src/context-window/tool.ts` exports `ContextWindow`, `contextWindowFor(config)`, and `registerContextWindowTools(...)`, which registers `context_append` and `context_window`.
- `packages/mcp-server/src/court.ts` exports ref/question/outcome parsers, `caseId`, `decodeCase`, `precedentText`, and `disputedEntryIds`; `packages/mcp-server/src/crew-loops.ts` exports `parseCrewPhaseRequires`, `crewPhaseOf`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/contract-seed-run.ts` is a top-level executable script with no exported interface.

## Contracts

- `verifyConsistency` throws `ConsistencyOptionError` for out-of-range options; reader failures are recorded per store instead of thrown, and `ok` requires zero findings, every store `ok`, and no skipped checks. Findings are sorted and capped in the list while `findings_total` counts all. Expired, unsourced, underivable, parked, superseded, and forgotten entries are excluded from missing-in-plane findings by explicit branches; ledger pairing uses exact `entry_id` first in effect but preserves legacy heuristic consumption, reporting `ledger_pairing_ambiguous` rather than choosing a contender.
- `createConsolidationWatch.check()` returns `{ state: "off" }` when disabled; a failed bank read increments `failed` and continues the sweep. Recovery consumes an attempt even when a recovery call throws, backs off by doubling, deletes the episode when a bank reads clean, and enqueues at most one terminal alert per in-memory episode.
- `parseCursor` requires an ISO timestamp that round-trips and an id matching its regex; `decideCheckpoint` allows forward or equal movement and rejects regression. `foldPosition` counts checkpoints only from the consumer's own surface and takes the last counted note.
- `lagState` gives `retired` and `no-position` precedence over lag thresholds; `summarizeLags` excludes retired consumers and caps `worst` at 10.
- `parseRegister` validates name/programme syntax, requires a purpose of at least 8 trimmed characters, caps kinds at 12 allowed values, and deduplicates and sorts them. `foldConsumers` lets a later register replace or revive the same `(surface, name)` and ignores a retire for an unknown consumer.
- `decidePromotion` applies rules in a fixed order: malformed, unsourced, secret, pii/speculative, conflict, already-accepted, then accepted.
- The context window deduplicates by item id within a `(surface, session)` window, caps each kind separately in `MemoryContextStore`, and expires sessions after append. `ContextWindow` returns refused results for disabled, unauthenticated, or foreign-surface calls, and degraded results instead of throwing when the store fails.

## Connections

- `packages/mcp-server/src/consistency-verify.ts` depends on `./event.ts`, `./memory-forget.ts`, `./memory-policy.ts`, `./memory-retain.ts`, `./memory-write.ts`, `./redact.ts`, and `./types.ts`.
- `packages/mcp-server/src/consolidation-watch.ts` depends on `./fabric-outbox.ts` and `./metrics-history.ts`; `packages/mcp-server/src/consumer-registry.ts` depends on `./env-flag.ts` and `./redact.ts`; `packages/mcp-server/src/context-matrix-gate.ts` depends on `./memory-classify.ts` and `./redact.ts`.
- `packages/mcp-server/src/context-window/dragonfly-store.ts` depends on `../cache.ts`; `packages/mcp-server/src/context-window/tool.ts` depends on `../config.ts`, `../mcp-attribution.ts`, `../redact.ts`, and `../types.ts`.
- `packages/mcp-server/src/crew-loops.ts` depends on `./loop-event.ts`, `./capability-routing.ts`, and `./repo-scope.ts`. `packages/mcp-server/src/contract-seed-run.ts` builds on `./config.ts`, `./greptime.ts`, `./loop-contract-seed.ts`, and `./service.ts`.

## Review notes

- Check that bound changes in `consistency-verify.ts` keep truncation, `skipped_checks`, and `ok` consistent, and that new finding codes are handled in `planRepairs`.
- Check ledger pairing changes against exact, legacy, replayed, swept, and ambiguous cases, especially window, lag, skew, and grace boundaries.
- Check consolidation changes for attempt consumption on failure, episode reset on clean reads, and alert dedupe across restarts.
- Check checkpoint and registry folds for ordering assumptions: both consume rows oldest first in chain order.
- Check context-window changes for redaction before storage, duplicate-id handling, per-kind caps, TTL refresh, and degraded rather than thrown store failures.
- Check `decidePromotion` rule ordering, since moving one check changes denied versus held outcomes.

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
- `packages/mcp-server/src/context-window/assemble.ts`
- `packages/mcp-server/src/context-window/dragonfly-store.ts`
- `packages/mcp-server/src/context-window/store.ts`
- `packages/mcp-server/src/context-window/tool.ts`
- `packages/mcp-server/src/context-window/types.ts`
- `packages/mcp-server/src/contract-seed-run.ts`
- `packages/mcp-server/src/court.ts`
- `packages/mcp-server/src/crew-loops.ts`
