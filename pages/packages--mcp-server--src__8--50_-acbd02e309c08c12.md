<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/50)","sourcesHash":"042b0378f67540c5f0f3fca9bce95993765947a1c0ad4a48a9598ce8b0aa8a95","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/store.ts","packages/mcp-server/src/context-window/tool.ts","packages/mcp-server/src/context-window/types.ts","packages/mcp-server/src/contract-seed-run.ts","packages/mcp-server/src/court.ts","packages/mcp-server/src/crew-loops.ts"]} -->
# packages/mcp-server/src (8/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements cross-store memory consistency verification, consumer position and lag tracking, consolidation failure watching, context-window storage, and pure governance gates for promotion, court cases, and crew handoffs.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency(readers, options)`, `formatReportJson`, `formatReportText`, `planRepairs`, `defaultDocumentId`, `findContender`, `scrubReason`, error classes `ConsistencyOptionError` and `ReaderUnsupported`, constants including `FINDING_CODES`, `STORES`, and reader/report/repair types. `planRepairs` consumes the report produced by `verifyConsistency`.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch(deps)` returning `{check()}`, `ConsolidationWatchSweep` with `start()`, `stop()`, and `tick()`, plus `BankConsolidationState`, `ConsolidationWatchDeps`, `ConsolidationWatchOutcome`, and threshold constants.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`. `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`. `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion(candidate, accepted)`. `packages/mcp-server/src/court.ts` exports ref, question, outcome, and case-record parsers, `caseId`, `caseSubject`, `encodeCase`, `decodeCase`, `precedentText`, and `disputedEntryIds`. `packages/mcp-server/src/crew-loops.ts` exports mode and requirement parsers, `crewPhaseOf`, `seamsFor`, `planCrew`, and `seamVerdict`.
- `packages/mcp-server/src/context-window/types.ts` defines `ITEM_KINDS`, `ContextItem`, `Scope`, and `ContextStore`. `packages/mcp-server/src/context-window/assemble.ts` exports `estimateTokens` and `assemble`; `packages/mcp-server/src/context-window/store.ts` exports `MemoryContextStore`; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `DragonflyContextStore`. Both stores implement `ContextStore`.
- `packages/mcp-server/src/context-window/tool.ts` exports `ContextWindow` with `append`, `window`, and `backingStore`, plus `contextWindowFor(config)`, `registerContextWindowTools(server, contextWindow, callerSurface)`, and the Zod inputs `APPEND_INPUT` and `WINDOW_INPUT`.
- `packages/mcp-server/src/contract-seed-run.ts` is an executable entry point with no exports shown; it parses `--admitted-by`, builds services, migrates the index, and seeds contract v1.

## Contracts

- `verifyConsistency` throws `ConsistencyOptionError` for invalid `since`, empty bank names, and out-of-range bounded options. Reader failures are captured as `store_unreachable`; `ok` requires zero findings, every store `ok`, and no `skipped_checks`. Bounds set `truncated`. Index and plane paging that makes no progress becomes a reader failure. Findings are sorted before slicing to `maxFindings`, while counts retain totals.
- Ledger pairing in `verifyConsistency` first pairs events without `entry_id` by writer surface, canonical scope, kind, and the `[-ledgerSkewMs, ledgerLagMs]` window, then applies exact `entry_id` matches. Unmatched entries that could share a legacy event with an exactly named entry produce `ledger_pairing_ambiguous`.
- `parseCursor` requires an ISO timestamp that round-trips and an id matching the shown pattern. `decideCheckpoint` rejects backward movement, treats equal cursors as deduplicated, and accepts unparsable current values as forward. `foldPosition` ignores checkpoints from other surfaces and resets lacking name, consumer surface, or reason; the last counted row wins.
- `lagState` gives `retired` precedence, then `no-position` for a null cursor, then `caught-up` for zero lag; otherwise it uses strict `>` comparisons against 60 and 3600 seconds. `summarizeLags` excludes retired consumers and caps `worst` at 10.
- `parseRegister` enforces name and programme patterns, a trimmed purpose of at least 8 characters, and at most 12 allowed kinds. `foldConsumers` replaces by surface and name, preserves the first `registered_at`, revives on re-register, and ignores retire rows for unknown consumers.
- `decidePromotion` applies rules in order: `malformed`, `unsourced`, `secret`, `pii` or `speculative`, `conflict`, `already-accepted`, then `accepted`. Conflict and identity use realm, entry kind, and source path.
- `assemble` fills kinds in `ITEM_KINDS` order, newest first within a kind, and drops all older `output` items after the first that does not fit. Both context stores reject duplicate ids per session; `MemoryContextStore` evicts the oldest item beyond per-kind limits and hides expired sessions.
- `ContextWindow.append` and `window` return refusals when disabled, unauthenticated, or claiming a foreign surface. Store exceptions become `degraded` results rather than thrown errors. Text is redacted before storage and truncated to `MAX_ITEM_CHARS`.
- `createConsolidationWatch` returns `{state:"off"}` when disabled. A failed bank read increments `failed` and continues. Recovery attempts increment before calling recovery operations, use doubling backoff, and terminal alerts are attempted once per in-memory episode. `ConsolidationWatchSweep.tick` is single-flight and catches pass failures into the log.
- Court refs must number 2 to 4, be distinct, and are sorted by ref text before case-id derivation. `decodeCase` returns `null` for malformed or non-v1 records. Crew phases must be strictly increasing; `seamVerdict` returns the first passing packet or the newest packet's failure reason.

## Connections

- `packages/mcp-server/src/consistency-verify.ts` imports from `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`. `packages/mcp-server/src/consumer-registry.ts` uses `env-flag.ts` and `redact.ts`; `packages/mcp-server/src/context-matrix-gate.ts` uses `memory-classify.ts` and `redact.ts`.
- `packages/mcp-server/src/context-window/dragonfly-store.ts` depends on `cache.ts`; `packages/mcp-server/src/context-window/tool.ts` depends on `cache.ts`, `config.ts`, `mcp-attribution.ts`, `redact.ts`, `types.ts`, Zod, and the MCP SDK. `packages/mcp-server/src/consolidation-watch.ts` uses `fabric-outbox.ts` types and `metrics-history.ts` timer types.
- `packages/mcp-server/src/contract-seed-run.ts` calls `loadConfig`, `GreptimeClient`, `Substrate`, `index.migrate()`, `index.contractRegistry()`, and `seedLoopContractV1`. `packages/mcp-server/src/crew-loops.ts` depends on `loop-event.ts` and `capability-routing.ts`; several pure modules use `repo-scope.ts` outcome types.

## Review notes

- Check changes to bounds, ceilings, cursor-progress guards, and deadline handling in `verifyConsistency`, and verify truncated runs never report `ok` through skipped checks.
- Check ledger bucket keys, event deduplication, grace and window boundaries, and the ambiguity path before changing pairing order.
- Check that findings still carry only ids, codes, and fixed-template details, with `token` and `scrubReason` applied to store-derived values.
- Check fold-input ordering assumptions: checkpoint, registry, and ledger folds consume rows in the order their interfaces specify.
- Check parity between `MemoryContextStore` and `DragonflyContextStore` for duplicate handling, per-kind limits, removal, and malformed stored items.
- Check alert episode reset, backoff calculation, and dedupe-key construction in the consolidation watch, plus single-flight behaviour in the sweep.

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
