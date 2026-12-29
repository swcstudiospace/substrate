<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/51)","sourcesHash":"ec8a11663000b11f5fc70f90368feebaeace35c6241e935432d7ad3fbc28ff34","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/consistency-run.ts","packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/feed.ts","packages/mcp-server/src/context-window/peek.ts","packages/mcp-server/src/context-window/store.ts"]} -->
# packages/mcp-server/src (8/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides cross-store memory consistency verification and guarded repair, consolidation failure watching, consumer registry/checkpoint/lag logic, a context-matrix promotion gate, and context-window storage, assembly, feeding, and cross-session peeking.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `scrubReason`, `defaultDocumentId`, `findContender`, finding/store constants, reader interfaces (`IndexReader`, `PlaneReader`, `LedgerReader`, `OutboxReader`), report and repair-plan types, and `ConsistencyOptionError`/`ReaderUnsupported`.
- `packages/mcp-server/src/consistency-run.ts` exports `parseConsistencyArgs`, `runConsistency`, `executeRepairPlan`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, usage/result/port types, and `ConsistencyUsageError`; its `import.meta.main` block runs `runConsistency(process.argv.slice(2), …)`.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, `ConsolidationWatchSweep`, alert subject and attempt/backoff/threshold/interval constants.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, `cleanReason`; `packages/mcp-server/src/consumer-lag.ts` exports `lagState`, `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `CandidateEntry`, `PromotionDecision`, `decidePromotion`.
- `packages/mcp-server/src/context-window/assemble.ts` exports `estimateTokens`, `assemble`; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `DragonflyContextStore`, `CONTEXT_PREFIX`; `packages/mcp-server/src/context-window/store.ts` exports `MemoryContextStore` and bounds; `packages/mcp-server/src/context-window/feed.ts` exports `WindowFeed`, `FEED_CAPACITY`; `packages/mcp-server/src/context-window/peek.ts` exports `PEEK_INPUT`, `peekContext`, budget/kind constants.

## Contracts

- `parseConsistencyArgs` in `packages/mcp-server/src/consistency-run.ts` accepts only the seven documented flags, each once, values as separate arguments; it validates bank, limit and ISO `since`, rejects `--repair-orphans` or `--server-stopped` without `--repair`, and rejects `--repair` without `--server-stopped`. `runConsistency` never throws for parse/open/verifier paths shown; exit codes are `0` consistent, `1` drift, `2` usage/refusal, `3` unreachable/incomplete, with `3` taking precedence in `exitCodeOf`.
- `verifyConsistency` in `packages/mcp-server/src/consistency-verify.ts` is read-only, bounds entries/findings/documents/ledger events/pages/time/concurrency, marks a failing store `store_unreachable`, keeps prior findings, and sets `ok` only when findings are zero, all stores are `ok`, and `skipped_checks` is empty. Findings are sorted and truncated to `maxFindings` while `findings_total` remains exact for examined data.
- `planRepairs` emits only plane writes: `re_retain`, `delete_forgotten_document`, `delete_orphan_document`; hash and ledger findings and entry-less orphans are `unrepairable`. `executeRepairPlan` refuses malformed actions not ending in exactly one write of their own kind, re-evaluates `require` steps and re-reads the entry row immediately before writing, skips orphan actions unless allowed, converts port throws for one action to a scrubbed `failed` outcome, and continues. After a retain it re-reads the entry and deletes the recreated document if the entry became forgotten and unshared.
- `createConsolidationWatch` in `packages/mcp-server/src/consolidation-watch.ts` returns `{state:"off"}` when disabled, isolates per-bank read failures, allows at most the configured recovery attempts with doubling backoff per in-memory episode, consumes an attempt even when recovery calls throw, triggers consolidate for large pending backlogs, and enqueues at most one terminal alert per episode with a bank-hash dedupe key.
- `packages/mcp-server/src/consumer-checkpoint.ts` accepts cursors only as ISO-round-tripping `<​ts>|<​id>` with id matching `[A-Za-z0-9_-]{1,200}`; `foldPosition` counts checkpoints only from the consumer's own surface and resets only with matching consumer and non-empty reason; `decideCheckpoint` allows forward/equal and rejects regression. `cleanReason` requires trimmed length at least `RESET_REASON_MIN` and truncates redacted text to `RESET_REASON_MAX`.
- `packages/mcp-server/src/consumer-registry.ts` validates names/programmes, purpose length, and at most 12 allowed kinds; `foldConsumers` folds oldest-first rows, lets later register/retire replace earlier state for the same `(surface,name)`, ignores retire of unknown consumers, and skips malformed rows.
- `decidePromotion` in `packages/mcp-server/src/context-matrix-gate.ts` applies rules in order: malformed, unsourced, secret, pii/speculative hold, conflict hold, already-accepted, accepted.
- `assemble` in `packages/mcp-server/src/context-window/assemble.ts` estimates tokens as `ceil(length / CHARS_PER_TOKEN)`, fills by `ITEM_KINDS` order newest-first within kind, returns kept kinds oldest-first, and once one `output` item does not fit, drops all older output items. Both context stores deduplicate by item id, bound each kind, expire sessions, and `remove` deletes matching items and ids; `WindowFeed` drops and counts appends beyond capacity or on failure/degradation; `peekContext` returns the same not-found refusal for disabled, unauthorized, or un-noted targets, redacts served text, serves `recall` only to the owning surface, and reports store read failure as `degraded` with empty assembly input.

## Connections

- `packages/mcp-server/src/consistency-run.ts` depends on `packages/mcp-server/src/consistency-verify.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/memory-retain.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/types.ts`; `openRealContext` wires `IndexStore`, `GreptimeClient`, plane `getDocument`/`deleteDocument`/`bankConfig`, and `replayRetain` with ledger emission suppressed.
- `packages/mcp-server/src/consistency-verify.ts` depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-retain.ts`, `packages/mcp-server/src/memory-write.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/context-window/dragonfly-store.ts` depends on `packages/mcp-server/src/cache.ts` and sibling `store.ts`/`types.ts`; `packages/mcp-server/src/context-window/feed.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/repo-scope.ts`, `packages/mcp-server/src/types.ts`, and sibling `tool.ts`/`types.ts`; `packages/mcp-server/src/context-window/peek.ts` depends on `packages/mcp-server/src/dataplane/features/sessions/shadow.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/types.ts`, and sibling `assemble.ts`/`types.ts`.

## Review notes

- Check any change to repair planning against the single-write-last shape, class gating, pre-write re-reads, and the post-retain forgotten-entry cleanup in `packages/mcp-server/src/consistency-run.ts`.
- Check changes to finding eligibility against expired, unsourced, underivable, parked, superseded, forgotten, and shared-document exclusions in `packages/mcp-server/src/consistency-verify.ts`, plus truncation and `skipped_checks` effects on `ok`.
- Check cursor, paging-progress, timeout, and deadline handling in both consistency files; a non-advancing cursor must fail the affected store rather than loop.
- Check consolidation episode reset on a clean read, attempt consumption on thrown recovery calls, and alert dedupe/alerted flag ordering in `packages/mcp-server/src/consolidation-watch.ts`.
- Check consumer folds for row order assumptions and surface/name matching before changing `packages/mcp-server/src/consumer-checkpoint.ts` or `packages/mcp-server/src/consumer-registry.ts`.
- Check context-window changes for kind bounds, TTL refresh, duplicate-id handling, Lua reply validation in `packages/mcp-server/src/context-window/dragonfly-store.ts`, and peek refusal indistinguishability in `packages/mcp-server/src/context-window/peek.ts`.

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
- `packages/mcp-server/src/context-window/peek.ts`
- `packages/mcp-server/src/context-window/store.ts`
