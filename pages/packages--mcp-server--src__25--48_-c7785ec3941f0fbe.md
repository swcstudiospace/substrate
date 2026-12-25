<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/48)","sourcesHash":"c27fd674e1df3d33237eebd5cd847f709440a2e30ae9ecdb5dbffaf24f9c4a63","sourceSha":"e90eb437851a2ea3da486d3f3f1f1945342d4024","sources":["packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts"]} -->
# packages/mcp-server/src (25/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements verifiable ledger period archiving, its S3 store, the ledger CLI runner, lesson-write gating, a Linear client, and loop queue, wake, admission, and anchor policy, plus live-session test support.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts` exports `ArchiveObjectStore`, `PeriodArchivePorts`, `PeriodReadError`, `dayStartMs`, `ttlWindowMs`, `PERIOD_ARCHIVE_REFUSALS`, `ArchiveManifestSchema`, `manifestKey`, `chainHeadOf`, `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, and `restorePeriod`; outcomes are `PeriodArchiveOutcome<​T>` with typed refusal codes. `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `ArchiveStoreError`, `S3ArchiveObjectStore`, and `createBunS3ArchiveStore`, which returns `{objects, blobs}` over one client.
- `packages/mcp-server/src/ledger-run.ts` exports nothing; it executes top-level dispatch for `coverage`, `hour-leaves`, `verify-archive`, `export-period`, `verify-period`, and `archive`, printing to stdout/stderr and calling `process.exit`.
- `packages/mcp-server/src/ledger-source.ts` exports `LedgerSource` and `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts` exports `LegacyEnvKey` and `LEGACY_ENV_KEYS`. `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`.
- `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `LESSON_SUBJECT_PREFIX`, deadlines, `distillLessons`, `writeLesson`, and `writeLaneLesson`, returning `LessonResult` variants. `packages/mcp-server/src/linear.ts` exports `LinearError`, `LinearClient`, state resolvers `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, and `FreshnessAlerter`.
- `packages/mcp-server/src/loop-actions-queue.ts` exports queue constants, `ActionsQueueError`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, and `ActionsQueue` with `open`, `claim`, `complete`, `fail`, `get`, `queue`. `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, and `watchActionsQueue`.
- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, and `laneLeaseFence`. `packages/mcp-server/src/loop-anchor-batch.ts` exports `recommendBatchSize` and `anchorBatchPlan`. `packages/mcp-server/src/loop-anchor-economics.ts` exports `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `anchorGapAlert`, `anchorAutomation`, and `anchorEconomicsSection`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test constants, `RecordingLedger`, `History`, `settle`, `cleanupLiveHarness`, `serveLive`, `call`, `toolValue`, and `responseFingerprint`.

## Contracts

- `exportPeriod` in `packages/mcp-server/src/ledger-period-archive.ts` validates `YYYY-MM-DD`, sorts by `(ts, id)`, refuses empty periods and hash mismatches, writes the blob before the manifest, and returns `first_seq: 1`, `last_seq: count`. `verifyPeriod` re-checks manifest schema and period, blob digest, canonical NDJSON re-encoding, event hashes, chain/`prev` linkage, count, and chain head; `liveHead: true` additionally compares the live head and full ordered live event set. `verifyTtlWindow` refuses the whole window if any expiring period fails verification or the optional retention check. `restorePeriod` calls `verifyPeriod` with `liveHead: false`.
- `S3ArchiveObjectStore` in `packages/mcp-server/src/ledger-period-archive-s3.ts` validates keys before prefixing and wraps client failures in `ArchiveStoreError` with rule `bad_key` or `io`; `read` returns `null` only when `exists` reports absence.
- `packages/mcp-server/src/lessons.ts` checks provenance before port calls, bounds port calls with `bounded`, treats `off` as no write, `shadow` as decision-only, and `enforce` as governed write; failures become `LessonResult` refusals rather than throws from `writeLesson`/`writeLaneLesson`.
- `ActionsQueue` in `packages/mcp-server/src/loop-actions-queue.ts` validates repo, engine, ref, head SHA, trigger, timestamps, and clean text, delegates first-claim-wins and claimant-only close to conditional driver writes, and surfaces emitter failure as `emit_error` after the row write. Its Postgres driver swallows `pg_notify` failure after a landed write.
- `LinearClient.graphql` in `packages/mcp-server/src/linear.ts` applies `AbortSignal.timeout`, parses the envelope and per-query zod schemas, and throws `LinearError` on transport, HTTP, GraphQL, or shape failure. `loopAdmission` allows `record` under high pressure in `enforce` while returning `record-only` for `recall`/`anchor`; `laneLeaseFence` refuses `session_rollback` before lease checks.

## Connections

- The archive files depend on `./blob-store-s3.ts`, `./r2.ts`, `./blob-store.ts`, `./event.ts`, `./types.ts`, and `zod`. `packages/mcp-server/src/ledger-run.ts` depends on `./config.ts`, `./greptime.ts`, `./ledger-archive.ts`, `./ledger-period-archive-live.ts`, `./service.ts`, `./redact.ts`, and `@​substrate/ledger`.
- `packages/mcp-server/src/lessons.ts` depends on `./anda/write-admission.ts`, `./event.ts`, `./memory-contradiction.ts`, `./memory-policy.ts`, `./memory-write.ts`, and `./redact.ts`. `packages/mcp-server/src/loop-actions-queue.ts` depends on `bun` SQL and `./loop-workbook-registry.ts`; its watcher depends on `node:fs/promises` and that queue module. `packages/mcp-server/src/loop-admission.ts` depends on `./admission.ts` types and `./lease.ts`; `packages/mcp-server/src/loop-anchor-batch.ts` reuses `ANCHOR_BACKLOG_LIMIT` from `./loop-anchor-economics.ts`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` wires `./config.ts`, `./greptime.ts`, `./observe.ts`, `./server.ts`, `./service.ts`, cache, planning test support, and `@​substrate/audit`.

## Review notes

- Check refusal-code changes against `PERIOD_ARCHIVE_REFUSALS` and callers that branch on `code` or `rule`, especially `manifest_*`, `blob_*`, `live_*`, and `retention_*`.
- Check any change to key validation, `normalizePrefix`, `manifestKey`, canonical JSON, or `(ts, id)` ordering, since manifest bytes, blob digest, and chain-head comparison depend on them.
- Check that `verifyPeriod` without `liveHead` is not used where a live anchor is required, and that `verifyTtlWindow` still verifies every expiring period before returning success.
- Check queue driver conditionality in both drivers together, plus stale-claim cutoff handling and the swallowed NOTIFY path; a facade-only fix can diverge between memory and Postgres.
- Check lesson changes for the stripped governance admission field, the `supersedingSubjects` hint, idempotency-key derivation, and deadline behaviour where a timed-out write may still land.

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
- `packages/mcp-server/src/loop-admission.ts`
- `packages/mcp-server/src/loop-anchor-batch.ts`
- `packages/mcp-server/src/loop-anchor-economics.ts`
