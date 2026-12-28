<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/48)","sourcesHash":"ee8d1275b831585291205bbbbb94eccdfd53f66dbd800a3389286a3ad080a2df","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts"]} -->
# packages/mcp-server/src (37/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs governed memory writes and verification, durable metrics history, migration health, scheduled mental-model refresh, and the MinIO evidence CLI.

## Interface

- `packages/mcp-server/src/memory-verify.ts` exports `verifyMemoryRecord(deps, id)`, `ANCHOR_STATUSES`, `VERIFY_STATUSES`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `MemoryVerifyError`, and the `AnchorEvidence`, `MemoryVerifyDeps`, `MemoryVerifyResult` types. Callers inject `getEntry` and `anchorEvidence`.
- `packages/mcp-server/src/memory-write.ts` exports `governMemoryWrite(request, deps)`, `contentHash`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, and the `MemoryStore`, `GovernanceDeps`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult` types. Callers inject the store, reviewer-token check, grants, and optional source-event, admission, receipt, guard, and quota dependencies.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `MentalModelRefresh` (`start`, `stop`, `flush`), `isoWeek`, `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, and `REFRESH_ACTION`.
- `packages/mcp-server/src/metrics-history.ts` exports `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `EVENT_METRIC_SERIES`, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `registerMetricsHistoryMetrics`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, and `bucketedValues`, plus batch, point, tracking, memo, and pending caps.
- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates table `workbooks(digest, bytes, created_at)` with primary key `digest` and index `workbooks_created_at_idx`.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`, `MinioEventOp`, `MinioEvent`, and `MinioEventPublisher`. `packages/mcp-server/src/minio-evidence-run.ts` exports nothing; it dispatches `ensure`, `health`, `put`, `get`, `verify`, and `list` and prints one JSON line per invocation.

## Contracts

- `verifyMemoryRecord` throws `MemoryVerifyError` with rule `bad_id` for a non-string, empty, or over-200-character id and `not_found` when `getEntry` returns null; `getEntry` errors propagate. It checks the content hash before anchoring: empty `entry_hash` returns `unverified`, a forgotten entry with empty text returns `content_checked: false`, and a hash mismatch returns `hash-mismatch` with `anchor: null`. A null or `session:`-prefixed `source_event` returns `unanchored` without calling the anchor reader. Anchor timeout, reader throw, malformed evidence, or `anchored` without `proof_ref` returns `unverified`; other evidence statuses map to `verified`, `pending`, `unanchored`, or `anchor-mismatch`. `proof_ref` and error/detail text are truncated to 200 characters and control characters are collapsed.
- `governMemoryWrite` decides in order: shape, RBAC, quarantine, idempotency claim, optional guard and admission, conflict planning, quota, insert, read-back, receipt. Malformed writer, scope, kind, or ttl and missing grant return `denied` before insert. Derived keys, explicit keys, and writer-scoped fallback keys are distinct; claimed writes carry a `holder` fence through `finishWrite`, `releaseWrite`, `restoreWrite`, and `insertEntry`. A replay returns `accepted` only from a stored record; a different request under the same key returns `idempotency.reused`. Insert refusals `claim-lost`, `standing-exists`, and `standing-moved` return `conflict`. Errors after the insert is attempted do not release the claim; errors before it do. A failed accepted-receipt returns `denied`/`receipt.failed`, attempting `deleteEntry` compensation only for a non-deduplicated entry when the store provides it.
- `MentalModelRefresh.start` schedules nothing when `models` is empty and is idempotent; `run` is single-flight. A null Hindsight config, non-2xx status, missing `operation_id`, or throw produces a `failed` outcome with a fixed reason; `record` swallows `emit` errors.
- Metrics sampling uses only series in `METRIC_SERIES` or, in extended mode, `ALL_METRIC_SERIES`; `canonicalLabels` returns null unless labels are exactly the series' one key with a value in its closed set. The first `SampleCollector` snapshot produces no delta rows. Decreasing counters or buckets are treated as resets. `metricHistoryAnswer` returns 404 when disabled or without a client, 400 for an unknown series or unparsable window/step, 503 on store throw, and caches only 200 answers in `MetricHistoryMemo`, capped at 16 pending reads.
- `analyzeMigrationHealth` is pure over its inputs. A null fixture or null ledger adds an `unavailable` entry and skips that comparison; `healthy` is true only when drift and unknown applied versions are both empty, regardless of pending steps.

## Connections

- `packages/mcp-server/src/memory-verify.ts` depends on `entryHashFor`, `isForgottenMarker`, `matchEntryHash`, `contentOf`, `toNexusRecord` from `packages/mcp-server/src/memory-record.ts` and `MemoryEntry` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/memory-write.ts` depends on `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/memory-classify.ts`, `packages/mcp-server/src/memory-receipts.ts`, `packages/mcp-server/src/memory-quota.ts`, `packages/mcp-server/src/write-guard.ts`, `packages/mcp-server/src/lesson-content.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/event.ts`, and `packages/mcp-server/src/anda/write-admission.ts`.
- `packages/mcp-server/src/mental-model-refresh.ts` calls `send` from `packages/mcp-server/src/planes/hindsight.ts` and emits through the injected `emit`. `packages/mcp-server/src/metrics-history.ts` reads `@​substrate/observability` snapshots and writes/reads through the injected Greptime client shape from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/migration-health.ts` reads `index-store.migrations.digests.json` beside the module and takes step and ledger inputs from its caller. `packages/mcp-server/src/minio-evidence-run.ts` wires `packages/mcp-server/src/minio-evidence.ts` and `packages/mcp-server/src/minio-evidence-events.ts`; the latter publishes through `publishJetStream` from `packages/mcp-server/src/chain-bridge-publisher.ts`, resolving its endpoint only from `MINIO_NATS_URL`.

## Review notes

- Check hash-version changes in both files together: v1/v2 preimages, `priorEntry`/`priorAsked` matching, derived-key lookup, and quarantine/review lookups must stay symmetric.
- Check any change to claim takeover, `tookOverFrom`, `restoreWrite`, or `mayHaveWritten`; the orphan and replay paths read entries unguarded and surface store errors rather than treating them as absence.
- Check new series, labels, or label values against the closed sets in `packages/mcp-server/src/metrics-history.ts` and the `MAX_TRACKED_POINTS`, `MAX_METRIC_POINTS`, and memo caps; check step and window parsing against `effectiveHistoryStep`.
- Check `migrationStepDigest` against the fixture format enforced by `parseMigrationDigests` (numeric keys, 64 lowercase hex characters).
- Check MinIO payload fields and CLI flags: payloads include bucket, key, byte count, sha256, and principal name; `verify` exits 2 only when a completed verification reports `match: false`, and `get` writes the downloaded bytes to the `--out` path before printing its result.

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

- `packages/mcp-server/src/memory-verify.ts`
- `packages/mcp-server/src/memory-write.ts`
- `packages/mcp-server/src/mental-model-refresh.ts`
- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/migration-health.ts`
- `packages/mcp-server/src/migrations/0042-workbooks.sql`
- `packages/mcp-server/src/minio-evidence-events.ts`
- `packages/mcp-server/src/minio-evidence-run.ts`
