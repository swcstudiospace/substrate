<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/49)","sourcesHash":"9f882d92132d891bdc367f52c50f1968f8c2935fa6c3c8322b52fc9905da200a","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/ledger-period-archive-greptime.ts","packages/mcp-server/src/ledger-period-archive-live.ts","packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts"]} -->
# packages/mcp-server/src (25/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements verifiable daily ledger archiving and TTL gating, governed lesson writes, a Linear client and freshness alerter, and an event-driven work-order queue with its wake-signal watcher.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts`: exports `PeriodArchivePorts`, `ArchiveObjectStore`, `PeriodReadError`, `PeriodArchiveRefusal`/`PERIOD_ARCHIVE_REFUSALS`, `ArchiveGateWiring`, `ArchiveManifestSchema`, `dayStartMs`, `ttlWindowMs`, `manifestKey`, `chainHeadOf`, `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, and `restorePeriod`.
- `packages/mcp-server/src/ledger-period-archive-greptime.ts`: exports `ExportWindowSource`, `GreptimePeriodReadOptions`, and `greptimePeriodReader`, which returns a `PeriodArchivePorts["readPeriod"]`.
- `packages/mcp-server/src/ledger-period-archive-live.ts`: exports `LiveLedgerSource`, `LiveRange`, `livePeriods`, `liveHead`, `PeriodCommand`, `PeriodCommandReport`, `runPeriodCommand`, `ArchiveGateSettings`, `ArchiveGateDeps`, `archiveGateWiring`, and `periodPorts`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts`: exports `ArchiveStoreError`, `S3ArchiveObjectStore`, `createBunS3ArchiveStore`, and related option/store types.
- `packages/mcp-server/src/ledger-run.ts`: an executable script dispatching `coverage`, `hour-leaves`, `archive`, `verify-archive`, `export-period`, and `verify-period`; `export-period`/`verify-period` go through `periodPorts` and `runPeriodCommand`.
- `packages/mcp-server/src/ledger-source.ts`: exports `LedgerSource` and `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts`: exports `LegacyEnvKey` and `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts`: exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`. `packages/mcp-server/src/lessons.ts`: exports `parseLessonsMode`, `LESSON_SUBJECT_PREFIX`, read/write deadline constants, `distillLessons`, `writeLesson`, and `writeLaneLesson`.
- `packages/mcp-server/src/linear.ts`: exports `LinearError`, `LINEAR_API_URL`, state resolvers `firstStartedStateId`/`firstUnstartedStateId`/`inReviewStateId`, `LinearClient` (`graphql`, `issueContext`, `issueState`, `issueText`, `ensureLabel`, `updateIssue`, `createComment`, `createIssue`, `issueRelations`, `createIssueRelation`, `deleteIssueRelation`), and `FreshnessAlerter`.
- `packages/mcp-server/src/loop-actions-queue.ts`: exports queue action/status/engine constants, `ActionsQueueError`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, and `ActionsQueue` with `open`, `claim`, `complete`, `fail`, `get`, and `queue`. `packages/mcp-server/src/loop-actions-queue-watch.ts`: exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, and `watchActionsQueue`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts`: exports test constants, `RecordingLedger`, `History`, `serveLive`, `settle`, `cleanupLiveHarness`, `call`, `toolValue`, and `responseFingerprint`.

## Contracts

- Periods must match `YYYY-MM-DD`. `greptimePeriodReader` pages by cursor in one UTC day; exceeding `maxRows`, exceeding per-page or overall time bounds, a page failure, or a non-advancing cursor throws `PeriodReadError` with `truncated`, `timeout`, or `unavailable`. `livePeriods` refuses invalid ranges, failed listing, non-timestamp days, and results over `maxDays`.
- `exportPeriod` sorts by `(ts, id)`, refuses empty periods and events whose stored hash differs from `eventHash` of the remaining fields, writes the blob before the manifest, and sets `first_seq` to 1 and `last_seq` to `count`. `verifyPeriod` requires canonical newline-terminated NDJSON that re-encodes identically, a matching digest, matching count/ordinals/chain head, and, when `liveHead: true` is passed, equality with live head, live count, and ordered live hashes/ids/prevs. `verifyTtlWindow` verifies every live period starting before `now - ttlMs` and the retention port when present; any failure refuses the whole window.
- `S3ArchiveObjectStore` validates keys before prefixing and throws `ArchiveStoreError` (`bad_key` or `io`); `read` returns `null` only when `exists` reports absence.
- `lessonContentIssue` returns an issue for null, empty, placeholder, or clause-less title-like text; `writeLesson` refuses missing provenance or input before port calls, returns typed refusals for deadline/port, admission, unverified, conflict, and governance outcomes, and in `off` mode returns `off` in `writeLesson` after input checks, while `writeLaneLesson` returns `off` immediately.
- `LinearClient.graphql` applies `AbortSignal.timeout`, throws `LinearError` on transport, HTTP, non-JSON, envelope, GraphQL-error, missing-data, and schema failures. State resolvers throw when the required state is absent. `issueRelations` throws when pagination does not advance.
- `ActionsQueue` validates repo, ids, refs, head SHA, trigger, timestamps, claimant/actor, and result fields; drivers make claim and close conditional on stored status/claimant. `claim` rejects `stale_after_ms` below `ACTIONS_CLAIM_STALE_MS`. Emit failures are returned as `emit_error` after the driver write.

## Connections

- The archive core depends on `blob-store.ts` (`BlobStore`, `sha256Digest`), `event.ts` (`canonicalJson`, `eventHash`, `parseStoredLine`, `StoredEvent`), and `zod`. The Greptime reader depends on `greptime.ts` types and `rowToEvent` from `service.ts`; the live adapter also uses `epochMsAnyUnit`, the S3 adapter stores, and `r2RetentionProbe` from `r2.ts`.
- `ledger-run.ts` depends on `config.ts`, `greptime.ts`, `ledger-archive.ts`, `ledger-period-archive-live.ts`, `service.ts`, `redact.ts`, and `@​substrate/ledger`.
- `lessons.ts` depends on `anda/write-admission.ts`, `event.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-write.ts`, and `redact.ts`. `live-session-consumer.test-support.ts` builds on `config.ts`, `greptime.ts`, `observe.ts`, `server.ts`, `service.ts`, `cache.ts`, and planning test support.
- The queue depends on `loop-workbook-registry.ts` (`scanWorkbook`) and Bun `SQL`; the watcher depends on the queue's notify channel and Node filesystem promises.

## Review notes

- Check that any change to paging, timeouts, `maxRows`/`maxDays`, or cursor handling still refuses rather than returning partial periods or lists, and that `withinPage` still clears its timer.
- Check manifest/blob ordering in `exportPeriod`, canonical-form checks in `decodeNdjson`, and that `verifyPeriod` without `liveHead: true` is not treated by callers as a live comparison; check `verifyTtlWindow` still verifies the full live set for expiring periods.
- Check S3 key validation, prefix normalization, and the R2 versus `Bun.S3Client` branch in `createBunS3ArchiveStore`; check `archiveGateWiring` still returns `{flag:"off"}` without building ports when the gate is off and an `unavailable` wiring when the bucket is null.
- Check lesson mode parsing, provenance normalization, deadline handling, and the superseding-subjects hint passed to `governMemoryWrite`; check Linear mutations still send only the fields constructed in `updateIssue` and that label caching remains keyed by team and name.
- Check parity between `InMemoryActionsQueueDriver` and `PostgresActionsQueueDriver` for insert, claim, and close preconditions, and that the watcher still refreshes at startup, coalesces concurrent hints, and writes via a same-directory temp file plus rename.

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
