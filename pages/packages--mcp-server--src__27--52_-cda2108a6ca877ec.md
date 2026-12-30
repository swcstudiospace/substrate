<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/52)","sourcesHash":"c8f03cff2070d86d4d84ef8577b3d016a0830dd550e65b9ac6a52e1650f98ef6","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-settings.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts"]} -->
# packages/mcp-server/src (27/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides ledger period archiving and settings, lesson validation and writing, a Linear client, and loop work-order, admission, and anchor-batching utilities.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts` exports `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, `dayStartMs`, `ttlWindowMs`, `chainHeadOf`, `manifestKey`, `ArchiveManifestSchema`, `PERIOD_ARCHIVE_REFUSALS`, `PeriodReadError`, and types including `PeriodArchivePorts`, `ArchiveObjectStore`, `ArchiveManifest`, `PeriodArchiveOutcome`, and `ArchiveGateWiring`.
- `packages/mcp-server/src/ledger-run.ts` is an executable with no exports; it parses commands via `parseLedgerArgs` and dispatches `coverage`, `hour-leaves`, `archive`, `verify-archive`, and, through `periodPorts`/`runPeriodCommand` from `ledger-period-archive-live.ts`, `export-period`/`verify-period`.
- `packages/mcp-server/src/ledger-settings.ts` exports `loadLedgerSettings`, `isGreptimeDuration`, `boundedInt`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `parseMetricsHistoryTtl`, defaults, and settings types. `packages/mcp-server/src/ledger-source.ts` exports `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts` exports `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`. `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `distillLessons`, `writeLesson`, `writeLaneLesson`, and lesson types and deadline constants.
- `packages/mcp-server/src/linear.ts` exports `LinearClient`, `LinearError`, `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, `FreshnessAlerter`, and context/relation types.
- `packages/mcp-server/src/loop-actions-queue.ts` exports `ActionsQueue`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, `ActionsQueueError`, action/status/engine/trigger constants, and row/input types. `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, and `watchActionsQueue`.
- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneRollbackRefusal`, `laneLeaseLedgerNote`, and thresholds. `packages/mcp-server/src/loop-anchor-batch.ts` exports `recommendBatchSize` and `anchorBatchPlan`. `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test helpers including `RecordingLedger`, `serveLive`, `settle`, and `cleanupLiveHarness`.

## Contracts

- `exportPeriod` in `packages/mcp-server/src/ledger-period-archive.ts` returns `{ok:false, refusal}` for invalid period, empty period, and event-hash mismatch; a `PeriodReadError` from `readPeriod` becomes `read_refused`, while other rejections propagate. On success it sorts by `(ts, id)`, writes the blob before the manifest, and sets `first_seq: 1` and `last_seq: count`.
- `verifyPeriod` returns typed refusals for missing/invalid/mismatched manifests, missing/corrupt/unreadable blobs, digest mismatch, invalid or non-canonical NDJSON lines, hash or computed-chain/order mismatches, and count/sequence/chain-head disagreement. `restorePeriod` calls it with `liveHead: false`; `verifyTtlWindow` verifies every expiring period with `liveHead: true`, applies optional retention checks, and returns a refusal naming all failing periods if any fail.
- `loadLedgerSettings` throws `ConfigError` for a set TTL that is not a Greptime duration or totals zero; other numeric settings clamp or fall back via `boundedInt`. `loadMetricsHistorySettings` collects `problems` instead of throwing for bad flag, TTL, or series values.
- `lessonContentIssue` returns a reason for null, empty, placeholder, or clause-less title-like text with fewer than three non-stopword words, and `null` otherwise. `writeLesson` returns `LessonResult` variants rather than throwing for provenance, admission, port, contradiction, and governance failures; `bounded` converts throws/rejections and deadlines into `port-unavailable`.
- `LinearClient.graphql` throws `LinearError` on fetch failure, non-OK status, non-JSON, GraphQL errors, missing data, or schema mismatch. State resolvers throw `LinearError` when the requested state is absent. `ActionsQueue` methods throw `ActionsQueueError` with a `rule`; claim and close driver operations are conditional on stored status/claimant, and `open` rejects duplicate caller-supplied ids.
- `watchActionsQueue` refreshes immediately, coalesces bursts into one extra refresh, logs refresh failures without exiting, and `close()` closes only the LISTEN connection.

## Connections

- `packages/mcp-server/src/ledger-period-archive.ts` depends on `blob-store.ts` (`BlobStore`, `BlobStoreError`, `sha256Digest`), `event.ts` (`canonicalJson`, `eventHash`, `parseStoredLine`, `StoredEvent`), `types.ts`, and `zod`.
- `packages/mcp-server/src/ledger-run.ts` depends on `config.ts`, `greptime.ts`, `ledger-archive.ts`, `ledger-period-archive-live.ts`, `service.ts`, `redact.ts`, `env-flag.ts`, and `@​substrate/ledger`.
- `packages/mcp-server/src/lessons.ts` depends on `anda/write-admission.ts`, `event.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-write.ts`, and `redact.ts`. `packages/mcp-server/src/loop-actions-queue.ts` depends on Bun `SQL` and `loop-workbook-registry.ts`; its watcher depends on `loop-actions-queue.ts` and `node:fs/promises`. `packages/mcp-server/src/loop-admission.ts` depends on `admission.ts` types and `lease.ts`; `packages/mcp-server/src/loop-anchor-batch.ts` depends on `loop-anchor-economics.ts`.

## Review notes

- Check refusal-code changes in `packages/mcp-server/src/ledger-period-archive.ts` against `PERIOD_ARCHIVE_REFUSALS`, and confirm `verifyTtlWindow` still checks the full live event set, not only the chain head.
- Check ordering assumptions: `(ts, id)` in period archiving, `opened_at`/`order_id` in queue listing, and status ordering in `ActionsQueue.queue`.
- Check that new text entering `ActionsQueue.open`/`claim`/`#close` passes `assertCleanText`, and that Linear mutations still avoid sending `labelIds` and completed state ids.
- Check deadline and mode handling in `packages/mcp-server/src/lessons.ts` (`off` returns before port calls, `shadow` does not write) and TTL parsing divergence between `ledger-settings.ts` and `ttlWindowMs`.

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
