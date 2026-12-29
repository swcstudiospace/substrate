<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/50)","sourcesHash":"c8f03cff2070d86d4d84ef8577b3d016a0830dd550e65b9ac6a52e1650f98ef6","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-settings.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts"]} -->
# packages/mcp-server/src (26/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` covers ledger period archiving and its CLI, ledger/index/metrics settings, lesson validation and writing, Linear integration, live-session test support, and the Muse work-order queue with GSPL loop admission, fencing, and anchor batching.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts`: `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, `dayStartMs`, `ttlWindowMs`, `chainHeadOf`, `manifestKey`, `ArchiveManifestSchema`, `PERIOD_ARCHIVE_REFUSALS`, `PeriodReadError`, and ports `PeriodArchivePorts`/`ArchiveObjectStore`; `restorePeriod` and `verifyTtlWindow` call `verifyPeriod` internally.
- `packages/mcp-server/src/ledger-run.ts`: executable with no exports shown; dispatches `coverage`, `hour-leaves`, `archive`, `verify-archive`, and `export-period`/`verify-period` parsed by `ledger-archive.ts`.
- `packages/mcp-server/src/ledger-settings.ts`: `loadLedgerSettings`, `isGreptimeDuration`, `boundedInt`, `loadIndexArchiveSettings`, `parseMetricsHistoryTtl`, `loadMetricsHistorySettings`, plus settings types and defaults. `packages/mcp-server/src/ledger-source.ts`: `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts`: `LEGACY_ENV_KEYS`, `LegacyEnvKey`.
- `packages/mcp-server/src/lesson-content.ts`: `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, `lessonWriteIssue`. `packages/mcp-server/src/lessons.ts`: `parseLessonsMode`, `distillLessons`, `writeLesson`, `writeLaneLesson`, `LESSON_SUBJECT_PREFIX`, deadline constants, and candidate/result types.
- `packages/mcp-server/src/linear.ts`: `LinearClient` (`graphql`, `issueContext`, `issueState`, `issueText`, `ensureLabel`, `updateIssue`, `createComment`, `createIssue`, `issueRelations`, `createIssueRelation`, `deleteIssueRelation`), `FreshnessAlerter`, `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, `LinearError`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts`: test-only `RecordingLedger`, `History`, `serveLive`, `settle`, `cleanupLiveHarness`, `call`, `toolValue`, `responseFingerprint`, and caller constants.
- `packages/mcp-server/src/loop-actions-queue.ts`: `ActionsQueue`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, `ActionsQueueError`, status/engine/trigger constants, and row/input types. `packages/mcp-server/src/loop-actions-queue-watch.ts`: `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, `watchActionsQueue`.
- `packages/mcp-server/src/loop-admission.ts`: `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneRollbackRefusal`, `laneLeaseLedgerNote`. `packages/mcp-server/src/loop-anchor-batch.ts`: `recommendBatchSize`, `anchorBatchPlan`.

## Contracts

- Periods must match `YYYY-MM-DD`; `exportPeriod` in `packages/mcp-server/src/ledger-period-archive.ts` sorts by `(ts, id)`, refuses empty periods and stored-hash mismatches, writes blob before manifest, and returns `{ok:false, refusal}` for coded failures while rethrowing non-`PeriodReadError` read errors. `verifyPeriod` checks manifest schema/period, blob digest, strict UTF-8 canonical NDJSON, event hashes, computed chain/order, `count`, `first_seq=1`, `last_seq=count`, and `chain_head`; optional `liveHead:true` additionally compares live head and full ordered live set. `verifyTtlWindow` refuses the whole TTL if any expiring period fails verification or the optional retention check.
- `packages/mcp-server/src/ledger-run.ts` exits `0` on success, `1` on ledger/filesystem/note failures, and `2` on usage/refusals including uncovered-hours breaches and verify mismatches.
- `loadLedgerSettings` in `packages/mcp-server/src/ledger-settings.ts` throws `ConfigError` for a set-but-invalid or zero-total TTL; other numeric settings clamp or fall back. `loadMetricsHistorySettings` collects `problems` instead of throwing for bad values shown. `resolveLedgerSource` returns `timescale` only for exact trimmed case-insensitive `timescale`, otherwise `dual`.
- `lessonContentIssue` in `packages/mcp-server/src/lesson-content.ts` rejects null, empty, placeholder, and clause-less title-like bodies. `writeLesson` in `packages/mcp-server/src/lessons.ts` never throws in the shown code: missing provenance/input, admission rejection in `enforce`, deadline/port failures, unverified persistence, conflict, and governance outcomes return typed `LessonResult` values; `off` writes nothing and `shadow` returns `would_write` without calling the governed write.
- `LinearClient.graphql` in `packages/mcp-server/src/linear.ts` times out via `AbortSignal.timeout`, validates envelope and per-query schemas with `zod`, and throws `LinearError` on transport, HTTP, GraphQL, shape, and not-found failures. State helpers throw when the required state is absent; `updateIssue` only sends `stateId`, `addedLabelIds`, and `removedLabelIds` fields present in its input.
- `ActionsQueue` in `packages/mcp-server/src/loop-actions-queue.ts` throws `ActionsQueueError` with `rule` in `bad_request|not_found|not_open|not_claimant|redaction_refused|io`; claims and closes delegate conditionality to the driver, `stale_after_ms` below `ACTIONS_CLAIM_STALE_MS` is refused, and emitter failures return as `emit_error` after the row write. `watchActionsQueue` in `packages/mcp-server/src/loop-actions-queue-watch.ts` refreshes at startup and per NOTIFY, coalesces concurrent hints to one extra refresh, and logs refresh failures without exiting.
- `hostPressure` in `packages/mcp-server/src/loop-admission.ts` is `high` when `diskFreePct <​ 10` or `loadAvg > 8`; under `enforce` and high pressure, `record` is allowed while `recall`/`anchor` return `record-only`. `laneLeaseFence` always refuses `session_rollback`, and admits checkpoints only for a held, unexpired, holder- and lease-id-matching lease. `recommendBatchSize` in `packages/mcp-server/src/loop-anchor-batch.ts` always clamps to ordered finite bounds; `anchorBatchPlan` caps `toAnchor` at `ANCHOR_BACKLOG_LIMIT` and preserves `toAnchor + wait = count`.

## Connections

- `packages/mcp-server/src/ledger-period-archive.ts` depends on `blob-store.ts` (`BlobStore`, `BlobStoreError`, `sha256Digest`), `event.ts` (`canonicalJson`, `eventHash`, `parseStoredLine`, `StoredEvent`), `types.ts`, and `zod`.
- `packages/mcp-server/src/ledger-run.ts` depends on `config.ts`, `env-flag.ts`, `greptime.ts`, `ledger-archive.ts`, `ledger-period-archive-live.ts`, `service.ts`, `redact.ts`, and `@​substrate/ledger`.
- `packages/mcp-server/src/lessons.ts` depends on `anda/write-admission.ts`, `event.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-write.ts`, and `redact.ts`. `packages/mcp-server/src/loop-actions-queue.ts` depends on Bun `SQL` and `loop-workbook-registry.ts`; its watcher depends on that queue module and `node:fs/promises`. `packages/mcp-server/src/loop-admission.ts` depends on `admission.ts` types and `lease.ts`; `packages/mcp-server/src/loop-anchor-batch.ts` depends on `loop-anchor-economics.ts`.

## Review notes

- Check any change to period ordering, manifest fields, refusal codes, or live-anchor comparisons in `packages/mcp-server/src/ledger-period-archive.ts` against both export and verify paths, including empty, truncated, and rewritten-archive cases.
- Check exit-code and note-retry changes in `packages/mcp-server/src/ledger-run.ts`, TTL validation in `packages/mcp-server/src/ledger-settings.ts`, and mode/deadline/idempotency changes in `packages/mcp-server/src/lessons.ts`.
- Check that `packages/mcp-server/src/linear.ts` still throws only `LinearError` from client methods and never constructs an update payload beyond the shown fields; check queue driver conditional updates and NOTIFY-after-write ordering in `packages/mcp-server/src/loop-actions-queue.ts`.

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

- `packages/mcp-server/src/ledger-period-archive.ts`
- `packages/mcp-server/src/ledger-run.ts`
- `packages/mcp-server/src/ledger-settings.ts`
- `packages/mcp-server/src/ledger-source.ts`
- `packages/mcp-server/src/legacy-env.ts`
- `packages/mcp-server/src/lesson-content.ts`
- `packages/mcp-server/src/lessons.ts`
- `packages/mcp-server/src/linear.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-actions-queue-watch.ts`
- `packages/mcp-server/src/loop-actions-queue.ts`
- `packages/mcp-server/src/loop-admission.ts`
- `packages/mcp-server/src/loop-anchor-batch.ts`
