<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/50)","sourcesHash":"a25050be4cc2648549cd1b3ec6ac4037e0240ae334e159d1ffe72e88350b1055","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts"]} -->
# packages/mcp-server/src (38/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice governs memory writes, refreshes Hindsight mental models, samples metrics history, reports migration health, defines the workbooks table, and emits and runs MinIO evidence operations.

## Interface

- `packages/mcp-server/src/memory-write.ts` exports `governMemoryWrite`, `contentHash`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, and types `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`; `MemoryStore` is the persistence port called throughout the write pipeline.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `MentalModelRefresh` (`start`/`stop`/`flush`), `isoWeek`, `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, and `MentalModelRefreshDeps`.
- `packages/mcp-server/src/metrics-history.ts` exports the series allow-lists `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `EVENT_METRIC_SERIES`, helpers `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `bucketedValues`, `metricHistoryAnswer`, `registerMetricsHistoryMetrics`, and classes `SampleCollector`, `MetricsHistorySampler`, `MetricHistoryMemo`.
- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, `formatMigrationHealth`, and report/input types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates table `workbooks` and index `workbooks_created_at_idx`.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`, and types `MinioEventOp`, `MinioEvent`, `MinioEventPublisher`; `packages/mcp-server/src/minio-evidence-run.ts` is a CLI with commands `ensure`, `health`, `put`, `get`, `verify`, `list`.

## Contracts

- In `packages/mcp-server/src/memory-write.ts`, `decide` runs shape checks, RBAC via `grantFor`, quarantine classification, idempotency claim, optional guard/admission/quota checks, conflict resolution, `insertEntry`, `finishWrite`, then `readEntry` verification; `verified_persisted` is set only when the read-back hash matches either hash version. Explicit keys spent by another writer are re-claimed under `writerKey`; divergent request hashes return `idempotency.reused`. Before insert attempt, failures release the claim; after `mayHaveWritten` is set, exceptions propagate without release. Accepted writes whose receipt recording fails are answered `denied`/`receipt.failed`, with `deleteEntry` compensation attempted under a deadline when present and not deduplicated.
- `packages/mcp-server/src/mental-model-refresh.ts` schedules nothing when `models` is empty, single-flights passes via `pass`, requires a non-empty `operation_id` for `ok`, maps failures to a closed reason vocabulary, and swallows `emit` failures per model.
- `packages/mcp-server/src/metrics-history.ts` validates series and labels only against `ALL_METRIC_SERIES` closed sets, treats counter/bucket decreases as resets, primes before producing deltas, caps tracked points, batches, points, memo entries, and pending reads; `metricHistoryAnswer` returns 404 when disabled, 400 for unknown series or unparseable window/step, and 503 without store error text on read failure.
- `packages/mcp-server/src/migration-health.ts` computes `healthy` solely from empty `drift` and `unknown_applied`; `null` fixture or ledger inputs append to `unavailable` and skip those comparisons rather than reporting agreement.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` requires `digest` to match `^[0-9a-f]{64}$`, uses it as primary key, and stores non-null `bytes` and `created_at`.
- In `packages/mcp-server/src/minio-evidence-events.ts`, `ensure`/`health` use subject `continuum.minio.health`, other ops use `continuum.minio.object.<​op>`, and the dedupe key joins op, bucket, key, and hash or state; a null endpoint makes the publisher resolve `null`. `packages/mcp-server/src/minio-evidence-run.ts` exits 1 on usage/operation failure and 2 only for a completed `verify` with `match` false.

## Connections

- `packages/mcp-server/src/memory-write.ts` depends on `anda/write-admission.ts`, `event.ts`, `lesson-content.ts`, `memory-classify.ts`, `memory-receipts.ts`, `memory-policy.ts`, `redact.ts`, `write-guard.ts`, `memory-quota.ts`, and `types.ts`.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on `config.ts`, `metrics-history.ts` for `TimerApi`, `planes/hindsight.ts`, and `types.ts`.
- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, `ledger-settings.ts`, `greptime.ts`, `planning/telemetry.ts`, and `types.ts`.
- `packages/mcp-server/src/migration-health.ts` depends only on Node `crypto`/`fs`/`path` and `index-migrations.ts` types; it reads `index-store.migrations.digests.json` beside the module.
- `packages/mcp-server/src/minio-evidence-events.ts` depends on `chain-bridge-publisher.ts`; `packages/mcp-server/src/minio-evidence-run.ts` depends on it plus `minio-evidence.ts` and Node filesystem/path modules.

## Review notes

- Check v1/v2 digest compatibility in `contentHash`, `requestHash`, derived keys, and replay paths; any preimage change affects quarantine, review, and idempotency matching.
- Check claim fencing: every `finishWrite`, `releaseWrite`, `restoreWrite`, and `insertEntry` path must carry the current `holder`, and takeover/orphan handling must not replay another writer's entry.
- Check ordering changes among quarantine, claim, guard, admission, quota, and conflict planning, and whether refusal paths release, finish, or retain the claim.
- Check sampler resets, first-sample priming, label folding to `other` only for surfaces, memo pending/completed separation, and step raising in `effectiveHistoryStep`.
- Check `migrationStepDigest` statement splitting against the fixture generation algorithm, and keep `packages/mcp-server/src/migrations/0042-workbooks.sql` additive.
- Check MinIO payload fields exclude credentials and content, dedupe keys remain timestamp-free, and CLI exit codes and JSON output shapes stay stable.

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

- `packages/mcp-server/src/memory-write.ts`
- `packages/mcp-server/src/mental-model-refresh.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/migration-health.ts`
- `packages/mcp-server/src/migrations/0042-workbooks.sql`
- `packages/mcp-server/src/minio-evidence-events.ts`
- `packages/mcp-server/src/minio-evidence-run.ts`
