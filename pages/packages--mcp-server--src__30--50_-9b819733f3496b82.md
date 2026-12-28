<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/50)","sourcesHash":"4af118ccda529015784382b227b23e5721a3b7189f82cdb2f72afb8c35770a49","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts","packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts"]} -->
# packages/mcp-server/src (30/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the cross-project HTIL question bus and a set of pure loop helpers for lineage, recall, metrics, phase state, scheduling, projection, and replay.

## Interface

- `packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus` (`ask`, `get`, `answer`, `expireOverdue`, `escalate`, `sweepEscalating`, `answered`, `queue`), `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `HtilBusError`, `htilShapeFingerprint`, `normaliseShapeText`, `routeMembers`, `nextSeverity`, `htilEventInput`, `askersFromJsonb`, and action/status constants including `HTIL_ASK_ACTION`, `HTIL_ANSWER_ACTION`, `HTIL_EXPIRED_ACTION`, `HTIL_ESCALATED_ACTION`, and `HTIL_QUESTION_STATUSES`. Its driver interface is `HtilBusDriver`; lifecycle output goes through the injected `HtilBusEmitter`.
- `packages/mcp-server/src/loop-learning.ts` exports `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, `renderEffectReport`, `LineagePromotionError`, and `LINEAGE_STEPS`.
- `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`.
- `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `LOOP_COUNTER_NAMES`, `LOOP_COUNTER_SERIES`, and `emitLoopCounters`, which calls only `writer.enqueue`.
- `packages/mcp-server/src/loop-notary.ts` exports `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, and `anchorRecord`.
- `packages/mcp-server/src/loop-ops-receipts.ts` exports `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsDigest`, `renderLoopOpsInstallNote`, `LOOP_OPS_INSTALL_COMMANDS`, and `LOOP_OPS_INSTALL_STATE`.
- `packages/mcp-server/src/loop-phase-checkpoint.ts` exports `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, and `resumeFrom`; `packages/mcp-server/src/loop-phase-snapshot.ts` exports `snapshotState`, `restoreSnapshot`, `SnapshotError`, `PhaseSnapshotSchema`, `SNAPSHOT_VERSION`, and `SNAPSHOT_INITIAL_CURSOR`.
- `packages/mcp-server/src/loop-phase-scheduler.ts` exports `readySet` and `findCycle`; `packages/mcp-server/src/loop-phase-states.ts` exports `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `isLoopPhaseState`, `isValidTransition`, and `transitionError`; `packages/mcp-server/src/loop-phase-templates.ts` exports `PHASE_TEMPLATES`, `instantiateTemplate`, and `TemplateError`; `packages/mcp-server/src/loop-phase-trace.ts` exports `phaseSpan`.
- `packages/mcp-server/src/loop-projection.ts` exports `enrichNodeMetadata`; `packages/mcp-server/src/loop-pstack.ts` exports `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, `recordPstackLoopEvent`, `validateHostedOrigin`, `parseHostedActor`, and `hostedActor`.
- `packages/mcp-server/src/loop-recall.ts` exports `buildRecallPack`; `packages/mcp-server/src/loop-recall-cache.ts` exports `getRecallPackCached` and `invalidateRecallCaches`; `packages/mcp-server/src/loop-recovery.ts` exports `recoverFromFailure`; `packages/mcp-server/src/loop-replay-fast.ts` exports `takeSnapshot`, `replayFromSnapshot`, and `briefReplayFindings`.

## Contracts

- `HtilBus.ask` validates names, severity, options, `blocking`, and instants; scans header, question, why, default, and option text with `scanWorkbook` and throws `HtilBusError` with rule `redaction_refused` when the scan fails. It dedupes by `htilShapeFingerprint` over normalised header, question, and sorted option labels only; a repeat open ask attaches an asker and returns `deduped: true` without changing the first ask's `asked_at` or `due_at`. Reusing a `question_id` for a different fingerprint throws `bad_request`; reusing a non-open id throws `not_open`.
- `HtilBus.answer` requires an open row, throws `not_found` or `not_open` otherwise, and with `options.lock` throws `forbidden` when `answered_by` is neither an operator nor in `routeMembers`. `expireOverdue` flips only open rows with `nowMs > due_at`; `escalate` and `sweepEscalating` raise severity via `nextSeverity`, reset `due_at`, and expire only overdue critical rows through `expireOverdue`.
- Drivers clone rows on store and return; `PostgresHtilBusDriver` wraps SQL failures in `HtilBusError` rule `io`, uses `ON CONFLICT (question_id) DO NOTHING` on insert, and reports insert/update success by returned row count.
- `validateToolInput` checks required and `conditionalRequired` fields, then type, enum, and `minLength` for present fields, returning `{ ok: false, error }` rather than throwing. `BatchingMetricWriter` floors `batchSize`, throws `TypeError`/`RangeError` for invalid constructor input, detaches the buffer before sending in `flush`, and propagates send errors after the buffer is cleared. `emitLoopCounters` and `recoverFromFailure` catch dependency errors and return `{ emitted: false }` or `{ recovered: false }`.
- `walkLineage` in `loop-learning.ts` requires linked `source-session`, `lesson`, `governance-review`, `registry-promotion`, and `brief-citation` events; missing links produce `code: "unbroken-lineage-required"` with the first broken step. `detectSupersession` returns at most one `suggest: "review"` item.
- `restoreSnapshot` and `snapshotState` validate against the Zod schemas and throw `SnapshotError` on invalid input. `takeSnapshot` deep-copies and freezes `nodeState` and `gaps`. `replayFromSnapshot` sorts a copy, keeps the first event per `seq`, skips `seq <​= snapshot.lastSeq`, and stops before the first gap. `resumeFrom` does the same first-wins handling after the snapshot cursor and reports `complete: false` via `gap_seqs` when the tail is not contiguous.
- `PHASE_TRANSITIONS` has no self-loops and `PHASE_AUDITED: []`. `instantiateTemplate` throws `TemplateError` for unknown name, version mismatch, or missing/empty required input, and returns copied `steps`. `buildSnapshotNote` returns `null` when `through_seq` is null, node count is zero, node count exceeds `SNAPSHOT_MAX_NODES`, or `snapshotState` throws `SnapshotError`.

## Connections

- `loop-htil-bus.ts` imports `HTIL_THRESHOLDS_MS` and `computeSlaBurn` from `packages/mcp-server/src/loop-clock.ts`, canonical JSON/digest helpers from `packages/mcp-server/src/loop-contract-registry.ts`, `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`, `SQL` from `bun`, and types from `packages/mcp-server/src/types.ts`.
- `loop-metrics-batch.ts` and `loop-metrics-emit.ts` depend only on the `MetricSampleRow` type from `packages/mcp-server/src/metrics-history.ts`. `loop-notary.ts` uses `bytesToHex` and `merkleRoot` from `@​substrate/ledger` and types from `packages/mcp-server/src/loop-event.ts`. `loop-projection.ts` imports `TERMINAL_STATES` from `packages/graph/src/frontier.ts`, `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`, and types from `packages/mcp-server/src/loop-graph.ts`.
- `loop-phase-checkpoint.ts` uses `createHash` from `node:crypto`, `snapshotState`/`restoreSnapshot` from `packages/mcp-server/src/loop-phase-snapshot.ts`, and types from `packages/mcp-server/src/loop-state-as-of.ts`. `loop-phase-snapshot.ts` uses `zod`. `loop-pstack.ts` uses `LOOP_TRANSITION_SCHEMA_VERSION` and types from `packages/mcp-server/src/loop-event.ts`. `loop-recall-cache.ts` calls `buildRecallPack` from `packages/mcp-server/src/loop-recall.ts`; `loop-recovery.ts` types its pack from the same file. `loop-replay-fast.ts` calls `replayFindings` from `packages/mcp-server/src/loop-replay.ts`.

## Review notes

- Check any change to `htilShapeFingerprint`, `normaliseShapeText`, `HTIL_THRESHOLDS_MS` use, or `askers` JSON parsing against dedup, `due_at`, and Postgres/InMemory parity, including the `route` field carried only on `askers[0]`.
- Check `HtilBus` emit payloads: `#report` always adds `action`, ids, and `fingerprint`; the answer text is added only in the `answer` call's extra payload.
- Check cache changes in `loop-recall-cache.ts` for generation/global/graph/caller-version invalidation and for the string-key path deleting both the opaque entry and graph entries.
- Check boundary changes in `readySet`, `findCycle`, `batchGateTransitions`, `resumeFrom`, and `replayFromSnapshot` for sorting, duplicate handling, ignored unknown ids/edges, and gap behaviour.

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
