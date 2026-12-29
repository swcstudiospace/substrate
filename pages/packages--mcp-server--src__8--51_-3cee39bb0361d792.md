<!-- openwiki:v1 {"module":"packages/mcp-server/src (8/51)","sourcesHash":"49a38cdc623147c1cea142b8d0377fe7e19fa762526667d52dae876d0782fa1b","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/consistency-run.ts","packages/mcp-server/src/consistency-verify.ts","packages/mcp-server/src/consolidation-watch.ts","packages/mcp-server/src/consumer-checkpoint.ts","packages/mcp-server/src/consumer-lag.ts","packages/mcp-server/src/consumer-registry.ts","packages/mcp-server/src/context-matrix-gate.ts","packages/mcp-server/src/context-window/assemble.ts","packages/mcp-server/src/context-window/dragonfly-store.ts","packages/mcp-server/src/context-window/store.ts","packages/mcp-server/src/context-window/tool.ts","packages/mcp-server/src/context-window/types.ts"]} -->
# packages/mcp-server/src (8/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides cross-store consistency checking and repair, consolidation and consumer monitoring, a context-matrix promotion gate, and the bounded per-session context window.

## Interface

- `packages/mcp-server/src/consistency-verify.ts` exports `verifyConsistency`, `planRepairs`, `formatReportJson`, `formatReportText`, `scrubReason`, `defaultDocumentId`, `findContender`, `ReaderUnsupported`, `ConsistencyOptionError`, and the reader, report, finding, and repair-plan types. `packages/mcp-server/src/consistency-run.ts` calls it and exports `parseConsistencyArgs`, `executeRepairPlan`, `runConsistency`, `listBankDocuments`, `ledgerWriteReader`, `outboxFileReader`, `configuredBanks`, `openRealContext`, `CONSISTENCY_USAGE`, and `ConsistencyUsageError`; as main it runs `runConsistency` and exits with its code.
- `packages/mcp-server/src/consolidation-watch.ts` exports `createConsolidationWatch` and `ConsolidationWatchSweep`.
- `packages/mcp-server/src/consumer-checkpoint.ts` exports `checkpointSession`, `parseCursor`, `compareCursor`, `formatCursor`, `foldPosition`, `decideCheckpoint`, and `cleanReason`. `packages/mcp-server/src/consumer-lag.ts` exports `lagState` and `summarizeLags`. `packages/mcp-server/src/consumer-registry.ts` exports `consumersFromEnv`, `parseRegister`, `foldConsumers`, `isUnchanged`, and `withOrphans`.
- `packages/mcp-server/src/context-matrix-gate.ts` exports `decidePromotion`.
- `packages/mcp-server/src/context-window/types.ts` exports `ITEM_KINDS`, `ContextItem`, `Scope`, and `ContextStore`. `packages/mcp-server/src/context-window/assemble.ts` exports `estimateTokens` and `assemble`; `packages/mcp-server/src/context-window/dragonfly-store.ts` exports `DragonflyContextStore`; `packages/mcp-server/src/context-window/store.ts` exports `MemoryContextStore` and the size, length, and TTL bounds; `packages/mcp-server/src/context-window/tool.ts` exports `ContextWindow`, `contextWindowFor`, `registerContextWindowTools`, and the MCP input schemas.

## Contracts

- `verifyConsistency` throws `ConsistencyOptionError` for out-of-range options; reader failures, timeouts, and deadline expiry are recorded per store as `store_unreachable`, preserve earlier findings, and make `ok` false. Findings are sorted, capped for display while `findings_total` remains exact, and contain ids and fixed details rather than entry text. `planRepairs` emits at most one terminal plane write per action; `hash_mismatch`, ledger findings, and entry-less orphans are unrepairable.
- `parseConsistencyArgs` accepts only known flags once, requires values as separate arguments, validates bank, limit, and ISO `since`, and rejects `--repair` without `--server-stopped` and orphan or server-stopped flags without `--repair`. Exit codes are `0` consistent, `1` drift, `2` usage or refusal, `3` when any store is unread or a check was skipped. `executeRepairPlan` rejects malformed actions, re-reads and re-requires state immediately before writing, re-checks after a retain, isolates a throwing action as `failed`, and continues.
- The consolidation watch returns `off` when disabled, continues past per-bank read or recovery errors, consumes an attempt even when recovery throws, doubles backoff between rounds, and alerts at most once per episode through the injected enqueue function. `ConsolidationWatchSweep` is single-flight, idempotent on `start`, and its `tick` promise does not reject.
- `parseCursor` requires an ISO timestamp that round-trips and an id matching its pattern. `foldPosition` ignores checkpoints from another surface or with an invalid cursor and lets the last counted note win; `decideCheckpoint` accepts forward or equal moves and rejects backward moves. `lagState` gives retired, then no-position, then caught-up precedence before stalled and behind thresholds. `parseRegister` validates names, programme, purpose length, and at most 12 allowed kinds; `foldConsumers` lets later notes replace or retire earlier ones and ignores retire notes for unknown consumers.
- `decidePromotion` applies malformed, unsourced, secret, held, conflict, already-accepted, then accepted checks in that order.
- Context assembly fills kinds in `ITEM_KINDS` order, newest first within a kind; once an output item does not fit, older output is also dropped. Both stores reject duplicate ids within a window, bound each kind separately, and expire windows. `ContextWindow` refuses when disabled, unauthenticated, or claiming a foreign surface, redacts and truncates append text, and converts store failures into `degraded` results.

## Connections

`consistency-run.ts` depends on `config.ts`, `greptime.ts`, `index-store.ts`, `memory-forget.ts`, `memory-retain.ts`, and `planes/hindsight.ts`; `consistency-verify.ts` depends on `event.ts`, `memory-forget.ts`, `memory-policy.ts`, `memory-retain.ts`, `memory-write.ts`, `redact.ts`, and `types.ts`. The consumer modules depend on `redact.ts` and, for the registry, `env-flag.ts`. The gate depends on `memory-classify.ts` and `redact.ts`. The context window depends on `cache.ts`, `config.ts`, `mcp-attribution.ts`, `redact.ts`, `types.ts`, Zod, the MCP SDK, and Node crypto and filesystem APIs where shown.

## Review notes

Check that repair still performs no index or ledger write, that every write remains last and re-validated, and that exit `3` still overrides drift. Check reader cursor progress, timeout, deadline, truncation, shared-document, and ledger-pairing changes against counts and `ok`. For consumer folds, verify ordering, surface attribution, and malformed-row handling. For the window, verify kind bounds, duplicate handling across kinds, expiry refresh, malformed Dragonfly replies, and that store errors remain degraded rather than thrown to callers.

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
- `packages/mcp-server/src/context-window/store.ts`
- `packages/mcp-server/src/context-window/tool.ts`
- `packages/mcp-server/src/context-window/types.ts`
