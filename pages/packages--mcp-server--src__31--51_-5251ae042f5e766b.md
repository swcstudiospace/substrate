<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/51)","sourcesHash":"4af118ccda529015784382b227b23e5721a3b7189f82cdb2f72afb8c35770a49","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts","packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts"]} -->
# packages/mcp-server/src (31/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides the cross-project HTIL question bus plus mostly pure loop helpers for lineage, schemas, metrics, batching, phases, recall, recovery, and replay.

## Interface

- `packages/mcp-server/src/loop-htil-bus.ts`: `HtilBus` (`ask`, `get`, `answer`, `expireOverdue`, `escalate`, `sweepEscalating`, `answered`, `queue`), `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `HtilBusError`, `htilShapeFingerprint`, `normaliseShapeText`, `routeMembers`, `nextSeverity`, `htilEventInput`, and action/status/severity constants. No external caller is shown.
- `packages/mcp-server/src/loop-learning.ts`: `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, `renderEffectReport`, `LINEAGE_STEPS`, `PROMOTION_REFUSAL_CODE`, `LineagePromotionError`.
- `packages/mcp-server/src/loop-mcp-schema.ts`: `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, `validateToolInput`.
- `packages/mcp-server/src/loop-metrics-batch.ts`: `BatchingMetricWriter` (`enqueue`, `flush`, `pending`). `packages/mcp-server/src/loop-metrics-emit.ts`: `emitLoopCounters`, `LOOP_COUNTER_NAMES`, `LOOP_COUNTER_SERIES`.
- `packages/mcp-server/src/loop-notary.ts`: `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, `anchorRecord`. `packages/mcp-server/src/loop-ops-receipts.ts`: `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsDigest`, `renderLoopOpsInstallNote`, and install constants.
- Phase modules: `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, `resumeFrom` in `packages/mcp-server/src/loop-phase-checkpoint.ts`; `readySet`, `findCycle` in `packages/mcp-server/src/loop-phase-scheduler.ts`; `snapshotState`, `restoreSnapshot`, `SnapshotError` in `packages/mcp-server/src/loop-phase-snapshot.ts`; `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `isValidTransition`, `transitionError` in `packages/mcp-server/src/loop-phase-states.ts`; `PHASE_TEMPLATES`, `instantiateTemplate`, `TemplateError` in `packages/mcp-server/src/loop-phase-templates.ts`; `phaseSpan` in `packages/mcp-server/src/loop-phase-trace.ts`.
- Other helpers: `enrichNodeMetadata` in `packages/mcp-server/src/loop-projection.ts`; pstack/hosted-origin mapping in `packages/mcp-server/src/loop-pstack.ts`; `getRecallPackCached`, `invalidateRecallCaches` in `packages/mcp-server/src/loop-recall-cache.ts`; `buildRecallPack` in `packages/mcp-server/src/loop-recall.ts`; `recoverFromFailure` in `packages/mcp-server/src/loop-recovery.ts`; `takeSnapshot`, `replayFromSnapshot`, `briefReplayFindings` in `packages/mcp-server/src/loop-replay-fast.ts`.

## Contracts

`HtilBus.ask` requires non-empty project/graph/header/question, valid severity and timestamps, boolean `blocking`, at most eight distinct route names of at most 64 characters, and passes stored text through `scanWorkbook`; failures are `HtilBusError` with `rule` in `bad_request|not_found|not_open|redaction_refused|io|forbidden`. Its fingerprint uses normalised header/question and sorted option labels only. An open fingerprint match attaches a distinct asker without changing the first ask time or due time; reusing an id for another fingerprint is `bad_request`, and for a non-open item is `not_open`. `answer` and `escalate` require `open`; routing restriction in `answer` applies only when `options.lock` is supplied. `expireOverdue` flips only open rows with `nowMs > due_at`; `sweepEscalating` escalates non-critical overdue rows and delegates critical expiry. Drivers clone rows; Postgres insert uses `ON CONFLICT DO NOTHING`.

`validateToolInput` checks object shape, required and `kind`-conditional fields, and declared type/enum/minimum length for present fields; undeclared fields are not rejected. `BatchingMetricWriter` floors `batchSize`, rejects non-function senders and sizes below 1, detaches the buffer before sending, and propagates send errors without requeueing detached rows. `emitLoopCounters` emits only finite values for the five fixed names and converts any exception to `{emitted:false}`.

Lineage functions return `null` or a typed refusal naming the first missing step; `requirePromotionLineage` throws. `batchGateTransitions` returns only batches closed by `verify`/`ship`; `gateBatchRoot` throws for empty records. Snapshot restore throws `SnapshotError` on invalid data, while checkpoint parsing returns `null` for mismatched or unrestorable notes. `resumeFrom` and `replayFromSnapshot` apply only the contiguous sequence after the cursor, first duplicate wins, and report gaps. Templates throw `TemplateError` for unknown name, version mismatch, or missing/empty inputs. `recoverFromFailure` calls `apply` before `buildPack` and converts any throw to `{recovered:false}`.

## Connections

`loop-htil-bus.ts` imports Bun `SQL`, `loop-clock.ts`, `loop-contract-registry.ts`, `loop-workbook-registry.ts`, and types from `types.ts`. `loop-notary.ts` uses `@​substrate/ledger`; `loop-phase-snapshot.ts` uses `zod`; `loop-projection.ts` uses `../../graph/src/frontier.ts` and loop event/graph types; `loop-phase-checkpoint.ts` uses snapshot and state-as-of modules. Remaining files depend mainly on sibling type/function modules shown in their imports.

## Review notes

Check fingerprint changes against dedup, severity/due-time retention, and generated-id collision handling; check every new HTIL text field passes the redaction scan and every emitter payload field intentionally. Verify route data remains only on `askers[0]`, lock behaviour when `options.lock` is absent, and Postgres JSONB parsing defaults. For cache changes, test global, graph, string-key, and no-`kind` invalidation plus invalidation during a build. For replay/checkpoint changes, test duplicate, out-of-order, and gapped sequences, snapshot size limits, and frozen-snapshot isolation.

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
