<!-- openwiki:v1 {"module":"packages/mcp-server/src (37/48)","sourcesHash":"9636b8edaada225e2768638e1531109688b60764f86146fe31bc2779233c8461","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/memory-write.ts","packages/mcp-server/src/mental-model-refresh.ts","packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/mirror.ts"]} -->
# packages/mcp-server/src (37/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` governs memory writes and provides scheduled refresh, metrics history, migration health, workbook storage, and tracker mirroring.

## Interface

- `packages/mcp-server/src/memory-write.ts` exports `governMemoryWrite`, `contentHash`, `MemoryStore`, `GovernanceDeps`, `NewMemoryEntry`, `WriteRecord`, `ClaimResult`, `DERIVED_KEY_WINDOW_MS`, `IN_FLIGHT_TIMEOUT_MS`, `HASH_TENANT`, and `HASH_VERSION_MARKER`. `governMemoryWrite` calls the internal `decide`, then `recordAcceptedReceipt`; callers inject the store, grants, review-token check, and optional admission, guard, quota, receipt, and source-verification dependencies.
- `packages/mcp-server/src/mental-model-refresh.ts` exports `MentalModelRefresh`, `isoWeek`, `MentalModelRefreshDeps`, `REFRESH_INTERVAL_MS`, `REFRESH_TIMEOUT_MS`, and `REFRESH_ACTION`. The class provides `start`, `stop`, and `flush`.
- `packages/mcp-server/src/metrics-history.ts` exports the series allow-lists, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `registerMetricsHistoryMetrics`, window/step parsers, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, and `bucketedValues`.
- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, `formatMigrationHealth`, and their report/input types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, and mirror/edge types. `Mirror` provides claim, steal, release, expire, force, review, done, close, `linearState`, `issueText`, `relateEdges`, and `removeEdges`.

## Contracts

- `governMemoryWrite` validates writer, scope, kind, and TTL; checks grants; classifies subject/body; claims an idempotency key before insertion; handles replay, orphan recovery, guard, admission, quota, conflict, and review paths; and verifies the inserted row by read-back and hash comparison. Divergent reuse of a key returns `idempotency.reused`. Receipt failure converts an accepted answer to `denied` and attempts compensating deletion when supported. Store errors after insertion is attempted leave the claim held; earlier errors release it.
- Memory hashes are computed for both v1 and v2 forms, while stored digests may match either form. Claims carry a `holder`; finishing, releasing, restoring, and inserting are conditioned on that identity in the `MemoryStore` interface.
- `MentalModelRefresh.start` schedules nothing when no models are configured and does not run a pass immediately. Passes are single-flight; per-model failures produce failure outcomes without stopping later models, and ledger emission errors are caught.
- Metrics series, label keys, label values, windows, and steps are validated against closed sets and patterns defined in `packages/mcp-server/src/metrics-history.ts`. Batch, point, tracked-point, memo, and pending-read limits are enforced in code. `metricHistoryAnswer` returns 404 when disabled or without a client, 400 for invalid inputs, 503 for store failure or busy reads, and 200 for successful reads.
- `analyzeMigrationHealth` in `packages/mcp-server/src/migration-health.ts` is argument-driven. `healthy` is computed as no drift and no unknown applied versions; pending migrations do not change it. Missing fixture or ledger inputs add `unavailable` entries and skip the corresponding comparison.
- `workbooks.digest` is the primary key and must match `^[0-9a-f]{64}$`; `bytes` and `created_at` are non-null, with `created_at` defaulting to `now()`.
- `Mirror` serializes operations by graph/node key, returns `MirrorFailure[]` from transition methods, and for swarm holders performs only the Linear comment path. `linearState` deliberately propagates read failures, while `issueText` converts failures to `{ ok: false, reason }`.

## Connections

- `packages/mcp-server/src/memory-write.ts` depends on admission, event hashing, lesson-content, classification, receipts, policy, redaction, write-guard, quota, and shared types.
- `packages/mcp-server/src/mental-model-refresh.ts` depends on config types, timer types, the Hindsight plane client, and event types.
- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, config types, the Greptime client types, planning telemetry, and shared surface types.
- `packages/mcp-server/src/migration-health.ts` depends only on Node crypto/filesystem/path APIs and `MigrationStep`/`MigrationOptIns` types from `index-store.ts`.
- `packages/mcp-server/src/mirror.ts` depends on Linear and Notion clients, redaction, config types, and shared graph/surface types.

## Review notes

- Check hash-version changes against `contentHash`, `requestHash`, derived keys, parked-content lookup, replay, and review release; a change can split otherwise identical writes.
- Check every new `MemoryStore` implementation for atomic claim takeover, holder fencing on insert/finish/release/restore, and rollback behaviour for `standing-moved`, `standing-exists`, and `claim-lost`.
- Check ordering around claim, guard, admission, quota, insertion, `finishWrite`, read-back, review release, and receipt compensation.
- Check new metrics series in the allow-list, tracked instrument set, label set, aggregation, and `effectiveHistoryStep` calculation together.
- Check `migrationStepDigest` against fixture generation whenever migration SQL formatting or statement splitting changes.
- Check mirror changes for swarm handling, per-node serialization, exact comment deduplication, and the `ClaimCommentFailed` path that still reports the Linear state to Notion.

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
- `packages/mcp-server/src/mirror.ts`
