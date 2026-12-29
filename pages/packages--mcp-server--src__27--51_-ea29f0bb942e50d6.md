<!-- openwiki:v1 {"module":"packages/mcp-server/src (27/51)","sourcesHash":"c8f03cff2070d86d4d84ef8577b3d016a0830dd550e65b9ac6a52e1650f98ef6","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/ledger-period-archive.ts","packages/mcp-server/src/ledger-run.ts","packages/mcp-server/src/ledger-settings.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts"]} -->
# packages/mcp-server/src (27/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides ledger period archiving, ledger CLI and settings, lesson validation and writing, a Linear client, and loop queue, admission and anchoring helpers.

## Interface

- `packages/mcp-server/src/ledger-period-archive.ts` exports `exportPeriod`, `verifyPeriod`, `restorePeriod`, `verifyTtlWindow`, `dayStartMs`, `ttlWindowMs`, `chainHeadOf`, `manifestKey`, `ArchiveManifestSchema`, `PERIOD_ARCHIVE_REFUSALS`, `PeriodReadError`, and ports and outcome types including `ArchiveObjectStore`, `PeriodArchivePorts`, `VerifiedPeriod` and `ArchiveGateWiring`.
- `packages/mcp-server/src/ledger-run.ts` is a top-level executable with no exports shown; it dispatches `coverage`, `hour-leaves`, `archive`, `verify-archive`, `export-period` and `verify-period`, calling `ledger-archive.ts`, `GreptimeClient`, `Substrate`, `periodPorts` and `runPeriodCommand`.
- `packages/mcp-server/src/ledger-settings.ts` exports `loadLedgerSettings`, `loadIndexArchiveSettings`, `loadMetricsHistorySettings`, `isGreptimeDuration`, `boundedInt`, `parseMetricsHistoryTtl`, defaults and settings types. `packages/mcp-server/src/ledger-source.ts` exports `LedgerSource` and `resolveLedgerSource`. `packages/mcp-server/src/legacy-env.ts` exports `LegacyEnvKey` and `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `lessonWriteIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite` and `lessonProse`. `packages/mcp-server/src/lessons.ts` exports `parseLessonsMode`, `distillLessons`, `writeLesson`, `writeLaneLesson`, deadline constants and candidate, result and dependency types; `writeLaneLesson` calls `distillLessons` then `writeLesson`.
- `packages/mcp-server/src/linear.ts` exports `LinearClient`, `LinearError`, `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, `FreshnessAlerter` and issue types. `FreshnessAlerter` calls `LinearClient` methods including `createIssue`, `createComment`, `issueContext` and `updateIssue`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` exports test constants, `RecordingLedger`, `History`, `serveLive`, `settle`, `cleanupLiveHarness`, `call`, `toolValue` and `responseFingerprint`.
- `packages/mcp-server/src/loop-actions-queue.ts` exports `ActionsQueue`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, `ActionsQueueError`, status, engine, trigger and action constants, and row, input, record and model types. `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal` and `watchActionsQueue`, which calls `refreshWakeSignal`.
- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneRollbackRefusal` and `laneLeaseLedgerNote`. `packages/mcp-server/src/loop-anchor-batch.ts` exports `recommendBatchSize` and `anchorBatchPlan`.

## Contracts

- In `packages/mcp-server/src/ledger-period-archive.ts`, periods must match `YYYY-MM-DD`; empty periods, hash mismatches and failed `PeriodReadError` reads return `PeriodArchiveOutcome` refusals from `exportPeriod`. Manifests require positive `count`, `first_seq` and `last_seq` and 64-hex `sha256` and `chain_head`. `verifyPeriod` checks blob digest, canonical NDJSON re-encoding, event hashes, `(ts, id)` order, stored `prev` against the computed session chain when present, count, sequences and chain head; `verifyTtlWindow` verifies every expiring period with live comparison and retention where wired, and any failure refuses the whole window. `restorePeriod` calls `verifyPeriod` with `liveHead: false`.
- `packages/mcp-server/src/ledger-run.ts` exits `2` for usage errors, verify mismatches, coverage breaches and `ArchiveRefused`; `1` for other failures and for archive days whose notes remain unrecorded; `0` otherwise as coded.
- `packages/mcp-server/src/ledger-settings.ts` clamps or falls back for bounded integers, throws `ConfigError` for an invalid or zero ledger TTL, and `loadMetricsHistorySettings` collects `problems` instead of throwing for bad metrics values. `resolveLedgerSource` returns `timescale` only for an exact trimmed case-insensitive match, otherwise `dual`.
- `packages/mcp-server/src/lesson-content.ts` returns an issue for null, empty, placeholder or clause-free title-like text; text containing a listed clause verb passes before the content-word count. `packages/mcp-server/src/lessons.ts` refuses missing provenance before port calls, returns `off` in off mode, returns `shadow` without the governed write in shadow mode, refuses admission rejects only in enforce mode, and maps port deadline or failure results to `port-unavailable`.
- `packages/mcp-server/src/linear.ts` throws `LinearError` for fetch failure, non-OK status, non-JSON, GraphQL errors, missing data or schema mismatch. State resolvers throw when the required state is absent. `updateIssue` sends only `stateId`, `addedLabelIds` and `removedLabelIds` fields that are present.
- `packages/mcp-server/src/loop-actions-queue.ts` validates repo, reference, engine, trigger, identifiers, timestamps and result fields; duplicate caller-supplied order ids are refused; claims and closes are delegated to conditional driver operations; emit failures are returned as `emit_error` rather than thrown by `ActionsQueue`. `packages/mcp-server/src/loop-anchor-batch.ts` clamps recommendations to ordered batch bounds and caps `toAnchor` at `ANCHOR_BACKLOG_LIMIT`.

## Connections

- `packages/mcp-server/src/ledger-period-archive.ts` depends on `blob-store.ts` for `BlobStore`, `BlobStoreError` and `sha256Digest`, and on `event.ts` for `canonicalJson`, `eventHash`, `parseStoredLine` and `StoredEvent`.
- `packages/mcp-server/src/ledger-settings.ts` depends only on `config-error.ts` in the shown imports. `packages/mcp-server/src/lessons.ts` depends on `anda/write-admission.ts`, `event.ts`, `memory-contradiction.ts`, `memory-policy.ts`, `memory-write.ts` and `redact.ts`. `packages/mcp-server/src/loop-admission.ts` depends on `admission.ts` types and `lease.ts`; `packages/mcp-server/src/loop-anchor-batch.ts` depends on `loop-anchor-economics.ts`.
- `packages/mcp-server/src/loop-actions-queue-watch.ts` depends on `loop-actions-queue.ts` and Node filesystem promises; `packages/mcp-server/src/loop-actions-queue.ts` depends on Bun `SQL` and `loop-workbook-registry.ts`.

## Review notes

- Check refusal codes and exit codes remain stable, especially where callers branch on `code`, `rule` or process status.
- Check archive changes preserve digest-first writing, canonical re-encoding, `(ts, id)` ordering, computed-chain checks and the full live-set comparison in the TTL path.
- Check settings changes preserve clamp, fallback and throw boundaries, and that new duration units are handled consistently by validation and `ttlWindowMs`.
- Check queue changes preserve conditional claim and close semantics in both drivers, validation before driver writes, and signal refresh coalescing in the watcher.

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
