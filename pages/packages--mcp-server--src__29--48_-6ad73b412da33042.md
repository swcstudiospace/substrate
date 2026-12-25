<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/48)","sourcesHash":"146b4256df9e960fa3e4b717d6e43ae0ed7f042e63bd455f076499677cdcbb31","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts","packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts"]} -->
# packages/mcp-server/src (29/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the cross-project HTIL question bus and a set of pure loop helpers for lineage, recall, replay, phase state, metrics, and ops reporting.

## Interface

`packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus` with `ask`, `answer`, `get`, `answered`, `queue`, `expireOverdue`, `escalate`, and `sweepEscalating`, plus `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `HtilBusError`, `htilShapeFingerprint`, `normaliseShapeText`, `routeMembers`, `nextSeverity`, `htilEventInput`, and action/status constants. `packages/mcp-server/src/loop-learning.ts` exports `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, and `renderEffectReport`. `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`. `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `emitLoopCounters`, `LOOP_COUNTER_NAMES`, and `LOOP_COUNTER_SERIES`. `packages/mcp-server/src/loop-notary.ts` exports `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, and `anchorRecord`. `packages/mcp-server/src/loop-ops-receipts.ts` exports `computeLoopOpsDigest` and rendering functions. `packages/mcp-server/src/loop-phase-checkpoint.ts` exports `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, and `resumeFrom`. `packages/mcp-server/src/loop-phase-scheduler.ts` exports `readySet` and `findCycle`; `packages/mcp-server/src/loop-phase-snapshot.ts` exports `snapshotState`, `restoreSnapshot`, and `SnapshotError`; `packages/mcp-server/src/loop-phase-states.ts` exports `PHASE_TRANSITIONS`, `isValidTransition`, and `transitionError`; `packages/mcp-server/src/loop-phase-templates.ts` exports `PHASE_TEMPLATES` and `instantiateTemplate`; `packages/mcp-server/src/loop-phase-trace.ts` exports `phaseSpan`. `packages/mcp-server/src/loop-projection.ts` exports `enrichNodeMetadata`; `packages/mcp-server/src/loop-pstack.ts` exports `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, and hosted-origin recording helpers. `packages/mcp-server/src/loop-recall.ts` exports `buildRecallPack`; `packages/mcp-server/src/loop-recall-cache.ts` exports `getRecallPackCached` and `invalidateRecallCaches`; `packages/mcp-server/src/loop-recovery.ts` exports `recoverFromFailure`; `packages/mcp-server/src/loop-replay-fast.ts` exports `takeSnapshot`, `replayFromSnapshot`, and `briefReplayFindings`.

## Contracts

`HtilBus.ask` validates names, severity, options, `blocking`, and timestamps, runs `scanWorkbook` over stored text, and throws `HtilBusError` with `bad_request` or `redaction_refused` on failure. Its fingerprint uses normalised header, question, and sorted option labels only; an open fingerprint match attaches an asker and returns `deduped: true`, while reusing a caller `question_id` for a different fingerprint is refused and reusing a non-open id gives `not_open`. `answer` and `escalate` require an existing open row, throw `not_found` or `not_open`, and in F19 routing paths throw `forbidden` when `answered_by`/`escalated_by` is neither operator nor in `routeMembers`. `expireOverdue` flips only open rows with `nowMs > due_at`; `sweepEscalating` escalates non-critical overdue rows and expires critical rows through `expireOverdue`. `BatchingMetricWriter` floors `batchSize`, throws `TypeError`/`RangeError` for invalid construction, detaches the buffer before sending, and drops failed and later chunks after rethrowing. `emitLoopCounters` catches all errors and returns `{ emitted: false }`. `validateToolInput` checks required, conditional, type, enum, and `minLength` rules without mutation. `snapshotState`/`restoreSnapshot` validate through Zod and throw `SnapshotError`; `resumeFrom` and `replayFromSnapshot` stop at the first missing sequence and report gaps. `findCycle`, `readySet`, `buildRecallPack`, `lessonEffect`, `computeLoopOpsDigest`, `batchGateTransitions`, and `enrichNodeMetadata` copy or sort copies rather than mutating inputs as shown.

## Connections

`loop-htil-bus.ts` imports Bun `SQL`, `HTIL_THRESHOLDS_MS`/`computeSlaBurn` from `loop-clock.ts`, canonical digest helpers from `loop-contract-registry.ts`, `scanWorkbook` from `loop-workbook-registry.ts`, and types from `types.ts`. `loop-phase-checkpoint.ts` uses `loop-phase-snapshot.ts` and `loop-state-as-of.ts`; `loop-recall-cache.ts` calls `buildRecallPack` from `loop-recall.ts`; `loop-replay-fast.ts` uses `loop-replay.ts`; `loop-projection.ts` imports from `../../graph/src/frontier.ts`, `loop-event.ts`, and `loop-graph.ts`; `loop-notary.ts` imports `merkleRoot`/`bytesToHex` from `@​substrate/ledger`; `loop-phase-snapshot.ts` depends on `zod`.

## Review notes

Check fingerprint changes against dedup, SLA `due_at`, and asker attachment, especially that route data stays on `askers[0]`. Check Postgres row parsing in `askersFromJsonb`, `optionsFromJsonb`, and timestamp formatting. Check emitter payloads never add answer text except `loop.htil.answer`. Check cache invalidation in `loop-recall-cache.ts` for global, graph, string-key, and pre-`kind` object cases. Check sequence-gap handling in `resumeFrom` and `replayFromSnapshot`, and batch-drop behaviour in `BatchingMetricWriter.flush`.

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

- `packages/mcp-server/src/loop-htil-bus.ts`
- `packages/mcp-server/src/loop-learning.ts`
- `packages/mcp-server/src/loop-mcp-schema.ts`
- `packages/mcp-server/src/loop-metrics-batch.ts`
- `packages/mcp-server/src/loop-metrics-emit.ts`
- `packages/mcp-server/src/loop-notary.ts`
- `packages/mcp-server/src/loop-ops-receipts.ts`
- `packages/mcp-server/src/loop-phase-checkpoint.ts`
- `packages/mcp-server/src/loop-phase-scheduler.ts`
- `packages/mcp-server/src/loop-phase-snapshot.ts`
- `packages/mcp-server/src/loop-phase-states.ts`
- `packages/mcp-server/src/loop-phase-templates.ts`
- `packages/mcp-server/src/loop-phase-trace.ts`
- `packages/mcp-server/src/loop-projection.ts`
- `packages/mcp-server/src/loop-pstack.ts`
- `packages/mcp-server/src/loop-recall-cache.ts`
- `packages/mcp-server/src/loop-recall.ts`
- `packages/mcp-server/src/loop-recovery.ts`
- `packages/mcp-server/src/loop-replay-fast.ts`
