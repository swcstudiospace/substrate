<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/49)","sourcesHash":"ee8d1275b831585291205bbbbb94eccdfd53f66dbd800a3389286a3ad080a2df","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/memory-verify.ts","packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts"]} -->
# packages/mcp-server/src (37/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs memory writes and verification, and provides supporting metrics history, migration health, mental-model refresh, workbook storage, and MinIO evidence tooling.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/memory-verify.ts`: `ANCHOR_STATUSES`, `AnchorStatus`, `AnchorEvidence`, `MemoryVerifyDeps`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `VERIFY_STATUSES`, `VerifyStatus`, `MemoryVerifyResult`, `MemoryVerifyRule`, `MemoryVerifyError`, and `verifyMemoryRecord(deps, id)`, which returns one verdict for an entry id.
- `packages/mcp-server/src/memory-write.ts`: `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `MemoryStore`, `GovernanceDeps`, `HASH_TENANT`, `HASH_VERSION_MARKER`, `contentHash(input)`, and `governMemoryWrite(request, deps)`, which returns a `MemoryWriteResult`. The `MemoryStore` interface is implemented by callers supplying storage.
- `packages/mcp-server/src/mental-model-refresh.ts`: `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, `REFRESH_ACTION`, `MentalModelRefreshDeps`, `isoWeek(date)`, and class `MentalModelRefresh` with `start()`, `stop()`, and `flush()`.
- `packages/mcp-server/src/metrics-history.ts`: series maps `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `EVENT_METRIC_SERIES`, `metricSeriesFor(mode)`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `registerMetricsHistoryMetrics`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, `bucketedValues`, plus batch/point/tracked caps and drop-reason constants.
- `packages/mcp-server/src/migration-health.ts`: `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, `MigrationHealthInputs`, `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`.
- `packages/mcp-server/src/migrations/0042-workbooks.sql`: creates table `workbooks` and index `workbooks_created_at_idx`.
- `packages/mcp-server/src/minio-evidence-events.ts`: `MinioEventOp`, `MinioEvent`, `resolveMinioNatsEndpoint(env)`, `buildMinioEvent(op, fields)`, `MinioEventPublisher`, and `makeMinioEventPublisher(endpoint)`.
- `packages/mcp-server/src/minio-evidence-run.ts`: executable CLI with commands `ensure`, `health`, `put`, `get`, `verify`, and `list`, each printing one JSON line.

## Contracts (invariants and failure behaviour the code enforces)

- `verifyMemoryRecord` in `packages/mcp-server/src/memory-verify.ts` throws `MemoryVerifyError` only for `bad_id` (non-string, empty, or over 200 chars) or `not_found`. Empty `entry_hash` returns `unverified` with `content_checked: false` and no anchor check. Forgotten entries with empty text skip rehashing. Content hash mismatch returns `hash-mismatch` before any anchor lookup. Missing or `session:`-prefixed `source_event` returns `unanchored`. Anchor lookup is raced against `anchorTimeoutMs` (default `DEFAULT_ANCHOR_TIMEOUT_MS`); timeout, thrown errors, non-object/unknown-status/invalid `proof_ref` reader output all map to `unverified`. `anchored` without `proof_ref` maps to `unverified`; other statuses map to `verified`, `pending`, `unanchored`, `unverified`, or `anchor-mismatch`. Reasons are always non-empty, and detail/proof/error text is flattened and truncated.
- `governMemoryWrite` in `packages/mcp-server/src/memory-write.ts` processes shape, RBAC, classification/quarantine, idempotency claim, then conflict/insert/read-back. Missing writer, malformed scope, unknown kind/ttl, and empty text return `denied`. Text is redacted before capping at `MAX_MEMORY_TEXT`. A claim is obtained via `MemoryStore.claimWrite` before insert; replay, orphan recovery, and `restoreWrite` handle takeover cases. `insertEntry` results `standing-moved`, `claim-lost`, and `standing-exists` map to `conflict` outcomes. After insert, `finishWrite` is called before `readEntry` read-back; `verified_persisted` reflects digest match via `digestMatches`. If receipt recording fails, the result becomes `denied` with `receipt.failed`, attempting `deleteEntry` compensation when available.
- `SampleCollector` in `packages/mcp-server/src/metrics-history.ts` treats the first snapshot as baseline with no delta rows; counter or bucket decreases are treated as resets. `canonicalLabels` returns `null` unless the series is in `ALL_METRIC_SERIES` and labels exactly match its closed set. `metricHistoryAnswer` returns 404 when disabled or without Greptime, 400 for unknown series or unparsable window/step, and 503 on store errors.
- `analyzeMigrationHealth` in `packages/mcp-server/src/migration-health.ts` is pure over its inputs; `null` fixture or ledger adds `unavailable` entries instead of reporting agreement. `healthy` is true only when drift and `unknown_applied` are both empty; pending does not affect it. `parseMigrationDigests` throws unless keys are numeric and values are 64-char lowercase hex.
- `MentalModelRefresh.start()` in `packages/mcp-server/src/mental-model-refresh.ts` schedules nothing when `models` is empty, is idempotent, and unrefs the timer. `run()` is single-flight; per-model failures produce `{status:"failed", reason}` outcomes and do not stop other models; `record` swallows `emit` errors.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` requires `digest` matching `^[0-9a-f]{64}$` as primary key, non-null `bytes`, and `created_at` defaulting to `now()`.
- `packages/mcp-server/src/minio-evidence-run.ts` exits 0 on success, 1 on usage/operation failure, and 2 when `verify` completes with `match` false.

## Connections (what it depends on)

- `packages/mcp-server/src/memory-verify.ts` imports from `packages/mcp-server/src/memory-record.ts` and types from `packages/mcp-server/src/types.ts`; anchor and entry access are injected via `MemoryVerifyDeps`.
- `packages/mcp-server/src/memory-write.ts` imports from `packages/mcp-server/src/anda/write-admission.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/lesson-content.ts`, `packages/mcp-server/src/memory-classify.ts`, `packages/mcp-server/src/memory-receipts.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/write-guard.ts`, `packages/mcp-server/src/memory-quota.ts`, and `packages/mcp-server/src/types.ts`; storage is the injected `MemoryStore`.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/metrics-history.ts` for `TimerApi`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/planning/telemetry.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/migration-health.ts` uses `node:crypto`, `node:fs`, `node:path`, and types from `packages/mcp-server/src/index-store.ts`.
- `packages/mcp-server/src/minio-evidence-events.ts` reuses `packages/mcp-server/src/chain-bridge-publisher.ts`; `packages/mcp-server/src/minio-evidence-run.ts` wires `packages/mcp-server/src/minio-evidence.ts` and `packages/mcp-server/src/minio-evidence-events.ts` to process argv, env, and file IO.

## Review notes (what to check when it changes)

- Check v1/v2 hash handling in `packages/mcp-server/src/memory-write.ts` and `packages/mcp-server/src/memory-verify.ts`: `contentHash`, `requestHash`, `digestMatches`, derived-key cross-version lookup, and that new fields do not silently change digests.
- Check claim fencing: any change to `claimWrite`, `finishWrite`, `releaseWrite`, `restoreWrite`, or `insertEntry` handling in `packages/mcp-server/src/memory-write.ts` must preserve the `mayHaveWritten` release rule and holder checks.
- Check that `packages/mcp-server/src/metrics-history.ts` never widens `METRIC_SERIES`/`EXTENDED_METRIC_SERIES` label sets or bypasses `Object.hasOwn` lookups, and that `effectiveHistoryStep` still bounds points.
- Check `migrationStepDigest` in `packages/mcp-server/src/migration-health.ts` stays byte-identical to the algorithm described for the external script; any whitespace or split change alters drift results.
- Check `packages/mcp-server/src/minio-evidence-events.ts` dedupe key construction and subject selection, and `packages/mcp-server/src/minio-evidence-run.ts` exit-code mapping, especially `verify` returning 2 only on completed mismatch.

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
