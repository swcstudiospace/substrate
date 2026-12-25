<!-- openwiki:v1 {"module":"packages/mcp-server/src (25/48)","sourcesHash":"cc40ca97d544b43797729227d03c69db565ad5027b6abba987ba9b5571c3ef3c","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/ledger-period-archive-s3.ts","packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts"]} -->
# packages/mcp-server/src (25/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements ledger period archiving, lesson and work-order loops, host-pressure policy, and external-service adapters used by the MCP server and its CLI runners.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts` exports `ArchiveObjectStore`, `PeriodArchivePorts`, `PeriodReadError`, `ArchiveManifestSchema`, `manifestKey`, `dayStartMs`, `ttlWindowMs`, `chainHeadOf`, `exportPeriod`, `verifyPeriod`, `verifyTtlWindow`, `restorePeriod`, and the refusal codes in `PERIOD_ARCHIVE_REFUSALS`.
- `packages/mcp-server/src/ledger-period-archive-s3.ts` exports `S3ArchiveObjectStore`, `ArchiveStoreError`, and `createBunS3ArchiveStore`, which returns manifest and blob stores sharing one client.
- `packages/mcp-server/src/ledger-run.ts` is an executable runner dispatching `coverage`, `archive`, `verify-archive`, `export-period`, and `verify-period` from parsed arguments.
- `packages/mcp-server/src/ledger-source.ts` exports `resolveLedgerSource`; `packages/mcp-server/src/legacy-env.ts` exports `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`.
- `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `distillLessons`, `writeLesson`, and `writeLaneLesson`.
- `packages/mcp-server/src/linear.ts` exports `LinearClient`, `LinearError`, `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, and `FreshnessAlerter`.
- `packages/mcp-server/src/loop-actions-queue.ts` exports `ActionsQueue`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, queue constants, and row/input types; `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, and `watchActionsQueue`.
- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, and `laneRollbackRefusal`; `packages/mcp-server/src/loop-anchor-batch.ts` and `packages/mcp-server/src/loop-anchor-economics.ts` export batch-sizing, backlog, gap-alert, and automation-decision functions.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test constants, `RecordingLedger`, `History`, `settle`, `serveLive`, `call`, and `toolValue`.

## Contracts

- Period values must match `YYYY-MM-DD`; `exportPeriod` sorts by `(ts, id)`, refuses empty periods and hash mismatches, writes the blob before the manifest, and returns `{ok:false, refusal}` outcomes. `verifyPeriod` recomputes digest, canonical form, event hashes, chain order, count, sequence bounds, and chain head; `verifyTtlWindow` additionally requires live-head/full-set comparison and any configured retention check before returning expiring periods.
- `S3ArchiveObjectStore` rejects keys failing its segment and `.`/`..` checks with `ArchiveStoreError` rule `bad_key`; client failures become rule `io` with `cause`. `read` returns `null` only when `exists` reports absence.
- `writeLesson` returns typed `LessonResult` variants instead of throwing for provenance, admission, port-deadline, governance, conflict, and unverified outcomes; deadlines bound port calls through its internal `bounded` helper.
- `ActionsQueue` validates engine, reference, trigger, identifiers, timestamps, and text scanned by `scanWorkbook`; claims and closes delegate conditionality to the driver, and facade failures are `ActionsQueueError` values with a `rule`.
- `LinearClient.graphql` applies a timeout, validates the envelope and per-query schemas with `zod`, and throws `LinearError` for transport, HTTP, GraphQL, and shape failures.
- `loopAdmission` allows all operations when mode is `off`, allows with `shadow:true` in `shadow`, and in `enforce` returns `record-only` for `recall`/`anchor` under high pressure while `record` remains `allow`.

## Connections

- The archive modules depend on `./blob-store.ts`, `./blob-store-s3.ts`, `./r2.ts`, `./event.ts`, `./types.ts`, and `zod`; `ledger-run.ts` depends on `./config.ts`, `./greptime.ts`, `./ledger-archive.ts`, `./ledger-period-archive-live.ts`, `./service.ts`, and `./redact.ts`.
- `lessons.ts` depends on `./anda/write-admission.ts`, `./memory-contradiction.ts`, `./memory-policy.ts`, `./memory-write.ts`, `./event.ts`, and `./redact.ts`; `loop-admission.ts` depends on `./admission.ts` and `./lease.ts`; the actions queue depends on `bun` SQL and `./loop-workbook-registry.ts`.

## Review notes

- Check any change to key validation, manifest schema, sorting, hashing, or live comparison against truncated, reordered, and re-sealed archive cases.
- Check that new refusal paths preserve the typed outcome or error type callers branch on, and that blob-before-manifest ordering is unchanged.
- Check queue-driver changes preserve conditional claim/close semantics in both in-memory and Postgres drivers, and that emitter failures remain surfaced as `emit_error`.
- Check lesson changes preserve provenance-first ordering, idempotency derivation, and the `off`/`shadow` no-write behaviour in code.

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
