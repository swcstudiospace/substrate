<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/50)","sourcesHash":"01a45f98540c951c27226388294aa0d0edd3a88208ec8a6c26f1b9c32cc51f77","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/memory-time-travel.ts","packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/metrics-history.ts"]} -->
# packages/mcp-server/src (37/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements governed memory writes, single-record verification, historical recall, a weekly mental-model refresh job, and durable metrics-history sampling and serving.

## Interface

- `packages/mcp-server/src/memory-write.ts` exports `governMemoryWrite`, `contentHash`, `MemoryStore`, `GovernanceDeps`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `DERIVED_KEY_WINDOW_MS`, and `IN_FLIGHT_TIMEOUT_MS`.
- `packages/mcp-server/src/memory-verify.ts` exports `verifyMemoryRecord`, `MemoryVerifyError`, `MemoryVerifyDeps`, `MemoryVerifyResult`, `AnchorEvidence`, `ANCHOR_STATUSES`, `VERIFY_STATUSES`, and `DEFAULT_ANCHOR_TIMEOUT_MS`.
- `packages/mcp-server/src/memory-time-travel.ts` exports `answerMemoryRecall`, `recallAsOf`, `AsOfDeps`, `AsOfCandidate`, `AsOfItem`, `AsOfResult`, `AsOfAnswer`, `ASOF_CANDIDATE_LIMIT`, and `ISO_INSTANT`.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `MentalModelRefresh` with `start`, `stop`, and `flush`, plus `isoWeek`, `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, and `REFRESH_ACTION`.
- `packages/mcp-server/src/metrics-history.ts` exports `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `MetricHistoryMemo`, `metricHistoryAnswer`, `bucketedValues`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, and `registerMetricsHistoryMetrics`.

## Contracts

- `governMemoryWrite` validates writer, scope, kind, and TTL, checks grants, classifies body and subject, claims an idempotency key before inserting, then handles conflict, insertion, and read-back; replies always include `writer`, and accepted writes whose receipt recording returns `failed` are answered `denied` with `receipt.failed`, with `deleteEntry` attempted when present.
- `MemoryStore.claimWrite` results carry a `holder`; `finishWrite`, `releaseWrite`, `restoreWrite`, and `insertEntry` are called with that holder or key. Replay returns `accepted` only for the same request identity; divergent reuse returns `conflict` with `idempotency.reused`.
- `verifyMemoryRecord` throws `MemoryVerifyError` only for an empty or over-200-character ID (`bad_id`) or missing entry (`not_found`). Missing `entry_hash`, hash mismatch, missing or `session:` `source_event`, anchor timeout, anchor-reader throw, and malformed anchor evidence return result statuses instead of throwing.
- `recallAsOf` returns `absent` without `as_of`, `as-of-disabled` when disabled, `query-missing` for blank queries, `as-of-invalid` for non-strict-ISO or unparseable instants, and `as-of-future` after `deps.now()`. More than `ASOF_CANDIDATE_LIMIT` candidates, out-of-order receipts, timed-out or throwing ports, and invalid supersession times return `unavailable`; failed link checks return `chain-broken` or `receipt-unverified`; unknown supersession for a receipt at or before the instant returns `supersession-unknown`. Item text is passed through `redact`.
- `MentalModelRefresh.start` schedules nothing when `models` is empty and is idempotent otherwise; `run` reuses an in-flight pass, and per-model failures produce a `failed` outcome without stopping later models.
- Metrics series, label keys, and label values are checked against `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, and their closed value sets. `SampleCollector` emits no delta rows for its first snapshot; `counterDelta` and `bucketDeltas` treat decreases as resets. `metricHistoryAnswer` returns 404 when disabled or without a client, 400 for an unlisted series or unparseable window/step, and 503 when `readMetricHistory` throws.

## Connections

- `packages/mcp-server/src/memory-write.ts` depends on admission, classification, policy, receipts, quota, write-guard, lesson-content, redaction, and event hashing modules.
- `packages/mcp-server/src/memory-verify.ts` depends on `memory-record.ts` hashing helpers and `types.ts`.
- `packages/mcp-server/src/memory-time-travel.ts` depends on `memory-policy.ts`, `memory-recall.ts`, `memory-receipts-store.ts`, `recall-snapshot.ts`, and `redact.ts`.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on `planes/hindsight.ts`, `config.ts`, `metrics-history.ts` for `TimerApi`, and `types.ts`.
- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, `greptime.ts`, `ledger-settings.ts`, `planning/telemetry.ts`, and `types.ts`.

## Review notes

- Check any change to claim takeover, `holder` fencing, `requestHash`/`contentHash` inputs, or hash-version handling against replay, orphan recovery, and cross-writer key cases.
- Check `as_of` changes for verification over all receipts at or before the instant, caller-visibility filtering before sequence assignment, and no partial answer on refusal.
- Check anchor-evidence parsing for new statuses, proof-reference bounds, and timeout handling.
- Check metrics changes for allow-list membership, label folding, batch and point caps, sampler single-flight behaviour, and memo pending/completed limits.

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

- `packages/mcp-server/src/memory-time-travel.ts`
- `packages/mcp-server/src/memory-verify.ts`
- `packages/mcp-server/src/memory-write.ts`
- `packages/mcp-server/src/mental-model-refresh.ts`
- `packages/mcp-server/src/metrics-history.ts`
