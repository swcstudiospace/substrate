<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/49)","sourcesHash":"7a3ccdfa57d9b9bdf2ee3af1273110342d0478519cc07cd823d476ef1a9049af","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts"]} -->
# packages/mcp-server/src (25/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides the verifiable one-day ledger archive and TTL gate, its CLI runner, lesson-write helpers, the Linear claim-mirror client, and the Muse work-order queue with its wake watcher.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/ledger-period-archive.ts` exports `PeriodArchivePorts`, `PeriodReadError`, `ArchiveManifestSchema`, `dayStartMs`, `ttlWindowMs`, `chainHeadOf`, `manifestKey`, `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, and `restorePeriod`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts` exports `ExportWindowSource`, `GreptimePeriodReadOptions`, and `greptimePeriodReader`, which implements `PeriodArchivePorts["readPeriod"]`.
- `packages/mcp-server/src/ledger-period-archive-live.ts` exports `livePeriods`, `liveHead`, `runPeriodCommand`, `archiveGateWiring`, and `periodPorts`; `packages/mcp-server/src/ledger-run.ts` calls `periodPorts` and `runPeriodCommand` for `export-period` and `verify-period`, and also handles `coverage`, `hour-leaves`, `archive`, and `verify-archive`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `ArchiveStoreError`, `S3ArchiveObjectStore`, and `createBunS3ArchiveStore`, used by `archivePorts` in `packages/mcp-server/src/ledger-period-archive-live.ts`.
- `packages/mcp-server/src/ledger-source.ts` exports `resolveLedgerSource`; `packages/mcp-server/src/legacy-env.ts` exports `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`.
- `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `distillLessons`, `writeLesson`, and `writeLaneLesson`.
- `packages/mcp-server/src/linear.ts` exports `LinearError`, `LinearClient`, `FreshnessAlerter`, `firstStartedStateId`, `firstUnstartedStateId`, and `inReviewStateId`.
- `packages/mcp-server/src/loop-actions-queue.ts` exports `ActionsQueue`, `ActionsQueueError`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, and the action, engine, trigger, and status constants; `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, and `watchActionsQueue`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test helpers including `RecordingLedger`, `serveLive`, `settle`, `cleanupLiveHarness`, `call`, and `toolValue`.

## Contracts (invariants and failure behaviour the code enforces)

- Periods must match `YYYY-MM-DD`; `exportPeriod` sorts by `(ts, id)`, refuses empty periods, checks `eventHash`, writes the blob before the manifest, and converts `PeriodReadError` to `read_refused`.
- `verifyPeriod` checks manifest shape and period, blob presence, SHA-256, canonical NDJSON, event hashes, chain order, count, `first_seq === 1`, `last_seq === count`, and `chain_head`; with `liveHead: true` it also requires live head and full live event-set equality.
- `verifyTtlWindow` refuses when `livePeriods` is absent or fails, when any expiring period fails verification, or when a required retention check returns false or throws.
- `greptimePeriodReader` pages with a cursor, refuses non-advancing cursors, and throws `PeriodReadError` with rule `invalid_period`, `truncated`, `timeout`, or `unavailable`; defaults are page size 1000, `maxRows` 1,000,000, page timeout 10,000 ms, and deadline 300,000 ms.
- `livePeriods` validates a finite non-empty range, requests `maxDays + 1` rows, and throws `truncated` above the cap.
- `S3ArchiveObjectStore` validates keys before prefixing and wraps client failures in `ArchiveStoreError`; `read` returns `null` only after `exists` reports absence.
- `lessonContentIssue` returns an issue for null, empty, placeholder, or clause-less title-like text; `writeLesson` returns typed `LessonResult` values rather than throwing for provenance, admission, port, governance, and verification failures shown in the code.
- `LinearClient.graphql` throws `LinearError` for fetch failure, non-OK status, non-JSON, GraphQL errors, missing data, or schema mismatch; state helpers throw when the required state is absent.
- `ActionsQueue.open` validates repo, task, requester, engine, ref, head SHA, trigger, and optional `order_id`, and scans task, evidence, and requester text with `scanWorkbook`; `claim` delegates the conditional claim to the driver and rejects `stale_after_ms` below `ACTIONS_CLAIM_STALE_MS`; `#close` requires the standing claimant.

## Connections (what it depends on)

- Archive code depends on `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/service.ts` (`rowToEvent`), `packages/mcp-server/src/blob-store.ts`, `packages/mcp-server/src/blob-store-s3.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/r2.ts`, and `zod`.
- `packages/mcp-server/src/ledger-run.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/ledger-archive.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/redact.ts`, and `@​substrate/ledger`.
- `packages/mcp-server/src/lessons.ts` depends on admission, contradiction, policy, governed-write, event, and redaction modules named in its imports.
- `packages/mcp-server/src/loop-actions-queue.ts` depends on Bun `SQL`, `node:crypto`, and `scanWorkbook`; the watcher depends on `node:fs/promises` and the queue's notify channel.

## Review notes (what to check when it changes)

- Check that archive reads still refuse rather than return partial periods on row cap, timeout, deadline, page failure, or stuck cursor.
- Check that manifest writes remain after blob writes, digest and chain checks remain in `verifyPeriod`, and the TTL path still uses the full live-set comparison.
- Check key validation and prefix handling in `packages/mcp-server/src/ledger-period-archive-s3.ts`, and that missing-object `null` is not broadened to other failures.
- Check lesson provenance, idempotency-key inputs, admission mode, contradiction handling, and deadline behaviour when changing `packages/mcp-server/src/lessons.ts`.
- Check that Linear label updates remain additive in the shown payload construction, state resolution still filters by type or exact `In Review` name, and pagination still rejects non-advancing cursors.
- Check that queue claims and closes remain driver-conditional, emit failures surface as `emit_error` without undoing the shown write path, and the watcher still re-reads the queue after each NOTIFY hint.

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

- `packages/mcp-server/src/ledger-period-archive-greptime.ts`
- `packages/mcp-server/src/ledger-period-archive-live.ts`
- `packages/mcp-server/src/ledger-period-archive-s3.ts`
- `packages/mcp-server/src/ledger-period-archive.ts`
- `packages/mcp-server/src/ledger-run.ts`
- `packages/mcp-server/src/ledger-source.ts`
- `packages/mcp-server/src/legacy-env.ts`
- `packages/mcp-server/src/lesson-content.ts`
- `packages/mcp-server/src/lessons.ts`
- `packages/mcp-server/src/linear.ts`
- `packages/mcp-server/src/live-session-consumer.test-support.ts`
- `packages/mcp-server/src/loop-actions-queue-watch.ts`
- `packages/mcp-server/src/loop-actions-queue.ts`
