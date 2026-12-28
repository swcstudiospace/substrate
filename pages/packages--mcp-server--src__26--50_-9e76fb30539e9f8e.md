<!-- openwiki:v1 {"module":"packages/mcp-server/src (26/50)","sourcesHash":"cfb5c85abbfef5b376ae6fef8c1c9abaa8959c179fe4668f708c41d46b8db909","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/ledger-settings.ts","packages/mcp-server/src/ledger-source.ts","packages/mcp-server/src/legacy-env.ts","packages/mcp-server/src/lesson-content.ts","packages/mcp-server/src/lessons.ts","packages/mcp-server/src/linear.ts","packages/mcp-server/src/live-session-consumer.test-support.ts","packages/mcp-server/src/loop-actions-queue-watch.ts","packages/mcp-server/src/loop-actions-queue.ts","packages/mcp-server/src/loop-admission.ts","packages/mcp-server/src/loop-anchor-batch.ts","packages/mcp-server/src/loop-anchor-economics.ts","packages/mcp-server/src/loop-anchor-submit.ts","packages/mcp-server/src/loop-anchor-verify.ts"]} -->
# packages/mcp-server/src (26/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides environment-derived settings, lesson gating and writing, a Linear client, live-session test support, and the work-order queue plus loop admission and anchor logic.

## Interface

- `packages/mcp-server/src/ledger-settings.ts` exports `LedgerSettings`, `IndexArchiveSettings`, `MetricsHistorySettings`, `MetricsHistorySeriesMode`, their defaults and TTL constants, plus `isGreptimeDuration`, `boundedInt`, `parseMetricsHistoryTtl`, `loadLedgerSettings`, `loadIndexArchiveSettings`, and `loadMetricsHistorySettings(env, ledgerConfigured?)`.
- `packages/mcp-server/src/ledger-source.ts` exports `LedgerSource` and `resolveLedgerSource`; `packages/mcp-server/src/legacy-env.ts` exports `LegacyEnvKey` and `LEGACY_ENV_KEYS`.
- `packages/mcp-server/src/lesson-content.ts` exports `lessonContentIssue`, `isLessonHeader`, `isLessonSubject`, `isLessonWrite`, `lessonProse`, and `lessonWriteIssue`.
- `packages/mcp-server/src/lessons.ts` exports `LessonsMode`, `parseLessonsMode`, `LESSON_SUBJECT_PREFIX`, read/write deadline constants, outcome/candidate/result/dependency types, `distillLessons`, `writeLesson`, and `writeLaneLesson`.
- `packages/mcp-server/src/linear.ts` exports `LinearError`, `LinearState`, `IssueContext`, state resolvers `firstStartedStateId`, `firstUnstartedStateId`, `inReviewStateId`, `LinearClient` with GraphQL and issue/label/comment/relation methods, and `FreshnessAlerter` with `tick`.
- `packages/mcp-server/src/loop-actions-queue.ts` exports queue constants, closed-set types, `ActionsQueueError`, row/input/record types, `ActionsQueueDriver`, `InMemoryActionsQueueDriver`, `PostgresActionsQueueDriver`, and `ActionsQueue` with `open`, `claim`, `complete`, `fail`, `get`, and `queue`. `packages/mcp-server/src/loop-actions-queue-watch.ts` exports `ActionsWakeSignal`, `renderWakeSignal`, `writeWakeSignal`, `refreshWakeSignal`, `ActionsQueueWatch`, and `watchActionsQueue`.
- `packages/mcp-server/src/loop-admission.ts` exports `hostPressure`, `loopAdmission`, `recordOnlyReason`, `laneLeaseFence`, `laneLeaseLedgerNote`, `laneRollbackRefusal`, and associated types. The anchor files export `recommendBatchSize`, `anchorBatchPlan`, `anchorLag`, `anchorBacklogAlarm`, `anchorCost`, `hasAnchorGap`, `anchorGapAlert`, `anchorAutomation`, `anchorEconomicsSection`, `submitAnchorBatch`, `verifyAnchorHistory`, `proveInBatch`, `proveOutBatch`, `shipCitation`, and `mapChainVerdict`.
- `packages/mcp-server/src/live-session-consumer.test-support.ts` exports caller fixtures, `RecordingLedger`, `History`, `settle`, `cleanupLiveHarness`, `serveLive`, `call`, `toolValue`, and `responseFingerprint`.

## Contracts

- `loadLedgerSettings` clamps numeric settings through `boundedInt` and falls back for missing, empty, or non-finite input, but throws `ConfigError` for a non-empty `SUBSTRATE_LEDGER_TTL` that fails `isGreptimeDuration` or contains no non-zero digit. `loadMetricsHistorySettings` does not throw for invalid user values; it accumulates `problems`, falls back to `14d`, and enables history only when the flag is exactly `on` and `ledgerConfigured` is true. `resolveLedgerSource` returns `timescale` only for an exact trimmed, case-insensitive match; everything else is `dual`.
- `lessonContentIssue` returns an issue for null, empty, placeholder-only, or clause-free title-like text with fewer than three non-stopword words; text containing a listed clause verb passes that check. `lessonWriteIssue` applies it only for `lesson:` subjects or `[lessonbank]` headers, using prose after the header block when present.
- `distillLessons` trims and lowercases lane/outcome, refuses rows lacking lane, outcome, or summary as `input-missing`, refuses rows whose normalized, deduplicated, sorted source IDs are empty as `provenance-missing`, and adds `tally_ref` only when the tally contains that lane. `writeLesson` re-checks provenance, returns `off` without port calls in `off` mode, bounds port work by deadline, maps port failures to `port-unavailable`, rejects in `enforce` when admission rejects, returns `already-recorded`/`already-held` for matching stored claims, returns `shadow` without writing in `shadow` mode, and otherwise calls `governMemoryWrite` with lesson governance stripped and `supersedingSubjects: [LESSON_SUBJECT_PREFIX]`.
- `LinearClient.graphql` applies a default 5,000 ms abort timeout, throws `LinearError` for fetch failure, non-OK status, non-JSON, GraphQL errors, missing data, or schema mismatch, and error text uses status/response excerpts rather than the API key. State resolvers filter by team-local `type`, sort `started`/`unstarted` by `position`, match `In Review` by case-insensitive name among `started` states, and throw when absent. `updateIssue` constructs only `stateId`, `addedLabelIds`, and `removedLabelIds`. `issueRelations` follows cursors until `hasNextPage` is false and throws if pagination does not advance. `FreshnessAlerter` keeps one in-memory open issue, files at most one per time window, resolves on a healthy tick, and supersedes the previous open issue when a later window files.
- Queue drivers make claim and close conditional: claim lands only from `open` or from `claimed` at or before the stale cutoff; close lands only while `claimed` by the same claimant. `ActionsQueue.open` validates repo shape, engine/ref/trigger membership, positive integer ref number, 40-hex `head_sha`, timestamp format, ID pattern, evidence shape, and clean text via `scanWorkbook`; duplicate caller IDs and generated-ID exhaustion produce typed errors. `claim` rejects `stale_after_ms` below `ACTIONS_CLAIM_STALE_MS`. Emitter failures after a stored lifecycle change are returned as `emit_error` instead of throwing. The Postgres driver swallows `pg_notify` failures in `#notify`.
- `watchActionsQueue` refreshes once after subscribing, coalesces concurrent refresh requests into one pending refresh, logs refresh failures and continues, and `close()` closes only the LISTEN SQL handle. `writeWakeSignal` writes a PID-suffixed temporary file and renames it over the target.
- `hostPressure` is `high` when disk free is below 10 or load average is above 8. `laneLeaseFence` always refuses `session_rollback`, then requires a held, unexpired lease whose holder matches and whose ID equals the presented ID. Anchor submit returns `{ dryRun: true }` without calling the submitter when disabled or in dry-run, returns submitter failures as `error`, and `verifyAnchorHistory` returns an empty history on malformed-input exceptions.

## Connections

- `packages/mcp-server/src/ledger-settings.ts` depends only on `ConfigError` from `packages/mcp-server/src/config-error.ts` among shown local imports. `packages/mcp-server/src/lessons.ts` depends on admission, canonical JSON/hashing, contradiction detection, scope/conflict policy, governed memory writes, redaction, and request types. `packages/mcp-server/src/linear.ts` depends on `zod` and the global `fetch` implementation unless one is injected.
- `packages/mcp-server/src/loop-actions-queue.ts` depends on Bun `SQL`, `node:crypto`, and `scanWorkbook`; its Postgres driver targets `actions_work_orders` and emits `pg_notify` on `actions_work_orders`. The watcher depends on `node:fs/promises`, Bun SQL types, and the queue facade/channel.
- `packages/mcp-server/src/loop-anchor-verify.ts` depends on `@​substrate/ledger` Merkle proof functions; `packages/mcp-server/src/loop-anchor-submit.ts` depends on `envFlag` and the injected submitter; `packages/mcp-server/src/loop-anchor-batch.ts` reuses `ANCHOR_BACKLOG_LIMIT` from the economics module; `packages/mcp-server/src/loop-admission.ts` reuses lease state/holder helpers. The test-support file wires config, cache, Greptime client subclassing, observability, HTTP server, substrate service, planning test authority, and steering types.

## Review notes

- Check env parsers at boundaries: whitespace/case handling, clamped minima and maxima, malformed numbers, TTL zero/unit forms, metrics TTL format, and `ledgerConfigured` interaction.
- Check driver parity between `InMemoryActionsQueueDriver` and `PostgresActionsQueueDriver` for claim staleness, close claimant checks, ordering, JSONB result/evidence parsing, duplicate insertion, and notify-after-write behavior.
- Check lesson classification order: clause detection occurs before word-count rejection, so changes to clause verbs, stopwords, placeholder normalization, or header prose slicing can change stored facts.
- Check `writeLesson` deadline handling, idempotency-key inputs, standing-entry timestamps, contradiction inputs, and the governance object rebuilt without its `admission` field.
- Check Linear schema shapes against every query/mutation, label cache keying, additive-only update payload construction, and pagination cursor handling.
- Check pure anchor/admission functions for non-finite inputs, inverted batch bounds, backlog/SLO thresholds, verdict fallthrough, and fail-open empty outputs.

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
- `packages/mcp-server/src/loop-anchor-economics.ts`
- `packages/mcp-server/src/loop-anchor-submit.ts`
- `packages/mcp-server/src/loop-anchor-verify.ts`
