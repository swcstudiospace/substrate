<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/52)","sourcesHash":"ec8a11663000b11f5fc70f90368feebaeace35c6241e935432d7ad3fbc28ff34","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/consistency-run.ts","packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/feed.ts","packages/mcp-server/src/context-window/peek.ts","packages/mcp-server/src/context-window/store.ts"]} -->
# packages/mcp-server/src (8/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase checks cross-store memory consistency, tracks ledger consumers, watches consolidation, gates context promotion, and assembles bounded context windows.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `defaultDocumentId`, `findContender`, `scrubReason`, `ReaderUnsupported`, `ConsistencyOptionError`, reader/report/finding types, and bound constants. Its only internal caller shown is `packages/mcp-server/src/consistency-run.ts`.
- `packages/mcp-server/src/consistency-run.ts` exports `parseConsistencyArgs`, `runConsistency`, `executeRepairPlan`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, `CONSISTENCY_USAGE`, and related types. Its `import.meta.main` block runs `runConsistency(process.argv.slice(2), { now: Date.now, open: openRealContext })` and exits with the returned code.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch`, `ConsolidationWatchSweep`, `BankConsolidationState`, `ConsolidationWatchDeps`, and attempt/backoff/threshold/interval constants.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `parseCursor`, `compareCursor`, `formatCursor`, `checkpointSession`, `foldPosition`, `decideCheckpoint`, and `cleanReason`; `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`; `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion` and its candidate/decision types. `packages/mcp-server/src/context-window/assemble.ts` exports `estimateTokens` and `assemble`; `packages/mcp-server/src/context-window/store.ts` exports `MemoryContextStore` and size/TTL bounds; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `DragonflyContextStore`; `packages/mcp-server/src/context-window/feed.ts` exports `WindowFeed`; `packages/mcp-server/src/context-window/peek.ts` exports `peekContext`, `PEEK_INPUT`, and peek budget/kind constants.

## Contracts

- `parseConsistencyArgs` accepts only seven named flags, each once, rejects positional arguments and `--flag=value` form, validates `--bank`, `--limit`, and `--since`, requires `--repair` with `--server-stopped`, and allows `--repair-orphans` or `--server-stopped` only with `--repair`. `runConsistency` returns exit `0`, `1`, `2`, or `3` without throwing for usage, refused opening, or verifier failure.
- `verifyConsistency` validates option ranges through `ConsistencyOptionError`, applies per-reader timeouts and a total deadline, converts reader failures into store states, keeps prior findings, bounds entries/documents/ledger events/findings, detects non-progressing pages, sorts findings, and sets `ok` only when findings are zero, all stores are `ok`, and no check was skipped. Reports carry identifiers and counts; `scrubReason` redacts and strips URLs and addresses.
- `planRepairs` emits at most one terminal plane write per action. `executeRepairPlan` rejects malformed actions, re-evaluates `require` steps, re-reads entry rows immediately before a write, skips changed state with a reason, handles a forget landing after a re-retain, gates orphan actions on `allow.orphans`, and converts thrown port errors into per-action `failed` outcomes while continuing.
- `createConsolidationWatch` returns `{ state: "off" }` when disabled, isolates per-bank read/recovery/alert failures, bounds recovery by attempts with doubling backoff stored per bank episode, deletes an episode when a bank reads clean, triggers consolidation for large pending backlogs, and counts banks still failing at pass end. `ConsolidationWatchSweep` is single-flight, idempotent on `start`, and `tick` does not reject.
- `parseCursor` requires an ISO timestamp that round-trips plus an identifier matching its pattern. `decideCheckpoint` allows forward or equal movement and rejects regression; `foldPosition` ignores checkpoints from another surface or mismatched name and applies the last counted note. `lagState` applies retired, no-position, caught-up, behind, and stalled precedence using 60s and 3600s thresholds.
- `parseRegister` enforces name, programme, purpose, and kind limits; `foldConsumers` lets later register/retire notes replace earlier state for the same surface/name. `decidePromotion` applies malformed, unsourced, secret, pii/speculative, conflict, already-accepted, then accepted precedence.
- `assemble` fills by kind order, newest first within a kind, drops older `output` items once one fails to fit, and marks counts estimated. Both context stores reject duplicate ids and enforce per-kind bounds; `peekContext` returns the same not-found shape for disabled, unauthorized, or unnoted targets, redacts served text, and only serves `recall` to the owning surface.

## Connections

- `packages/mcp-server/src/consistency-run.ts` depends on `config.ts`, `greptime.ts`, `index-store.ts`, `memory-forget.ts`, `memory-retain.ts`, `planes/hindsight.ts`, and `types.ts` to build real readers and repair ports.
- `packages/mcp-server/src/consistency-verify.ts` depends on `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`.
- `packages/mcp-server/src/consolidation-watch.ts` uses `fabric-outbox.ts` message types and `metrics-history.ts` timer types; checkpoint/registry code uses `redact.ts` and `env-flag.ts`.
- Context-window code uses `cache.ts`, local `types.ts`/`store.ts`/`tool.ts`, `repo-scope.ts`, `redact.ts`, `dataplane/features/sessions/shadow.ts`, and `zod` in `packages/mcp-server/src/context-window/peek.ts`.

## Review notes

- Check any change to flag grammar, exit-code precedence, repair step shape, re-read-before-write logic, or retain-gate reason classification, as these directly gate plane writes.
- Check reader timeout/deadline handling, paging progress guards, truncation flags, `skipped_checks`, and ledger pairing windows; a change can turn an incomplete run into an apparent clean result.
- Check that findings, reasons, logs, and repair output still exclude entry content and credentials, and that new identifiers pass through the token/scrub paths.
- Check consolidation episode reset, backoff, attempt consumption on thrown recovery calls, and alert dedupe keys; check checkpoint/registry fold ordering and surface/name filtering.
- Check promotion rule ordering, context kind order, duplicate/TTL handling, Lua reply validation in `packages/mcp-server/src/context-window/dragonfly-store.ts`, feed capacity accounting, and peek refusal indistinguishability.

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
