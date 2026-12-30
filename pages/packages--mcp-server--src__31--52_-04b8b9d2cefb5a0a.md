<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/52)","sourcesHash":"4af118ccda529015784382b227b23e5721a3b7189f82cdb2f72afb8c35770a49","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts","packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts"]} -->
# packages/mcp-server/src (31/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop support modules for human-in-the-loop questions, phase state, recall, metrics, replay, and operator reporting.

## Interface

- `packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus`, `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `HtilBusError`, `htilShapeFingerprint`, `normaliseShapeText`, `askersFromJsonb`, `htilEventInput`, `routeMembers`, `nextSeverity`, and action, gate, severity, and status constants. `HtilBus` provides `ask`, `get`, `answer`, `expireOverdue`, `escalate`, `sweepEscalating`, `answered`, and `queue`.
- `packages/mcp-server/src/loop-learning.ts` exports `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, `renderEffectReport`, `LINEAGE_STEPS`, `PROMOTION_REFUSAL_CODE`, and `LineagePromotionError`.
- `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`.
- `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `LOOP_COUNTER_NAMES`, `LOOP_COUNTER_SERIES`, and `emitLoopCounters`.
- `packages/mcp-server/src/loop-notary.ts` exports `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, and `anchorRecord`; `packages/mcp-server/src/loop-ops-receipts.ts` exports `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsDigest`, `renderLoopOpsInstallNote`, and install constants.
- Phase modules export `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, and `resumeFrom` from `packages/mcp-server/src/loop-phase-checkpoint.ts`; `readySet` and `findCycle` from `packages/mcp-server/src/loop-phase-scheduler.ts`; `snapshotState`, `restoreSnapshot`, `SnapshotError`, and schemas from `packages/mcp-server/src/loop-phase-snapshot.ts`; transition tables and guards from `packages/mcp-server/src/loop-phase-states.ts`; `PHASE_TEMPLATES` and `instantiateTemplate` from `packages/mcp-server/src/loop-phase-templates.ts`; and `phaseSpan` from `packages/mcp-server/src/loop-phase-trace.ts`.
- `packages/mcp-server/src/loop-projection.ts` exports `enrichNodeMetadata`; `packages/mcp-server/src/loop-pstack.ts` exports `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, hosted-origin validators, and `recordPstackLoopEvent`; `packages/mcp-server/src/loop-recall.ts` exports `buildRecallPack`; `packages/mcp-server/src/loop-recall-cache.ts` exports `getRecallPackCached` and `invalidateRecallCaches`; `packages/mcp-server/src/loop-recovery.ts` exports `recoverFromFailure`; `packages/mcp-server/src/loop-replay-fast.ts` exports `takeSnapshot`, `replayFromSnapshot`, and `briefReplayFindings`.
- Within the supplied sources, `getRecallPackCached` can call `buildRecallPack`, `briefReplayFindings` calls `replayFromSnapshot` and imported `replayFindings`, and `HtilBus` calls its injected driver and emitter. Other external callers are not shown.

## Contracts

- `HtilBus.ask` validates names, severity, boolean `blocking`, instants, options, and routing lists; routing allows at most eight distinct names of at most 64 characters. It throws `HtilBusError` with rules including `bad_request`, `not_found`, `not_open`, `redaction_refused`, `io`, and `forbidden`. Text rejected by `scanWorkbook` is refused. An open question with the same fingerprint is reused and gains an asker; reusing an ID for another fingerprint is refused. `answer` and `escalate` require status `open`. Escalation raises severity, recomputes `due_at`, increments route level, and updates escalation metadata.
- Drivers clone rows on storage and return. `PostgresHtilBusDriver.insertQuestion` uses `ON CONFLICT (question_id) DO NOTHING`; failed SQL operations are wrapped as `HtilBusError` with rule `io`.
- `walkLineage` in `packages/mcp-server/src/loop-learning.ts` requires lesson, source-session, governance-review, registry-promotion, and brief-citation links in order; the first missing link is reported. `detectSupersession` returns one review item for either contradiction type and none for `none`.
- `validateToolInput` requires base and discriminator-dependent fields, then checks present fields for type, enum, and minimum string length. `matchesType` returns `true` for an unrecognised declared type.
- `BatchingMetricWriter` throws `TypeError` without a send function and `RangeError` for an invalid batch size. `flush` detaches the buffer before sending chunks in order; if a send throws, remaining detached rows are not requeued. `emitLoopCounters` catches errors and returns `{ emitted: false }`.
- `batchGateTransitions` returns only batches ending at `verify` or `ship`; trailing transitions are omitted. `gateBatchRoot` throws for an empty batch. `computeLoopOpsDigest` returns `no-data` when no night is present, `attention` for failures, missed hours, or absent nights, and otherwise `pass`.
- `buildSnapshotNote` returns null for no reflected transition, no nodes, more than `SNAPSHOT_MAX_NODES`, or a `SnapshotError` from serialisation. `parseSnapshotNote` returns null for mismatched graph/action, non-string snapshot, or failed restoration. `resumeFrom` deduplicates sequence numbers with first occurrence winning, caps reported gaps at `RESUME_GAPS_MAX`, and sets `complete` only when no gaps were collected.
- `readySet` and `findCycle` ignore invalid node IDs, dangling edges, and duplicate edges or nodes. `findCycle` returns null for an acyclic graph. `snapshotState` and `restoreSnapshot` validate through Zod schemas and throw `SnapshotError` on invalid data. `PHASE_TRANSITIONS` gives `PHASE_AUDITED` no successors. `instantiateTemplate` throws `TemplateError` for unknown names, version mismatch, or missing, empty, or non-string inputs.
- `enrichNodeMetadata` uses only transitions matching the node and, when present, its graph; `reworkCount` is always present. `pstackToLoopTransition` throws for an unmapped host state, while `recordPstackLoopEvent` returns a typed refusal. `recoverFromFailure` calls `apply` before `buildPack` and returns `{ recovered: false }` on any dependency throw. `replayFromSnapshot` skips already-applied events, keeps the first duplicate sequence, and stops before the first missing sequence.

## Connections

- `packages/mcp-server/src/loop-htil-bus.ts` imports Bun `SQL`, `loop-clock.ts`, `loop-contract-registry.ts`, `loop-workbook-registry.ts`, and types from `types.ts`.
- `packages/mcp-server/src/loop-metrics-batch.ts` and `packages/mcp-server/src/loop-metrics-emit.ts` depend on `MetricSampleRow` from `metrics-history.ts`.
- `packages/mcp-server/src/loop-notary.ts` imports `bytesToHex` and `merkleRoot` from `@​substrate/ledger`, plus loop event types.
- `packages/mcp-server/src/loop-phase-checkpoint.ts` imports Node `crypto`, `loop-phase-snapshot.ts`, and `loop-state-as-of.ts`. `packages/mcp-server/src/loop-phase-snapshot.ts` imports Zod.
- `packages/mcp-server/src/loop-projection.ts` imports `TERMINAL_STATES` from `../../graph/src/frontier.ts`, phases from `loop-event.ts`, and graph types from `loop-graph.ts`.
- `packages/mcp-server/src/loop-recall-cache.ts` imports `loop-recall.ts`; `packages/mcp-server/src/loop-recovery.ts` imports its `RecallPack` type; `packages/mcp-server/src/loop-replay-fast.ts` imports replay types and `replayFindings` from `loop-replay.ts`.

## Review notes

- Check fingerprint normalisation, ID generation, asker attachment, and `due_at` changes together, since they jointly determine deduplication and expiry.
- Check driver JSON parsing and row cloning when changing stored askers, options, routes, answers, or timestamps.
- Check emitter payload construction separately for ask, answer, expiry, and escalation records; only the answer report adds the answer text in the supplied code.
- Check cache invalidation by global version, graph version, caller version, key kind, and invalidation during construction.
- Check snapshot cursor, gap, duplicate-sequence, and node-limit behaviour against full replay behaviour.
- Check phase transition, template, scheduler, and pstack mappings for exhaustive handling of newly added states or values.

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
