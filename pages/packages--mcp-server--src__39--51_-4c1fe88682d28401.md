<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/51)","sourcesHash":"59083cb5acad9f6c0512f6acf4ad92888667408a4d6fde43d5d2e71b93c864c8","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/nudges/engine.ts","packages/mcp-server/src/nudges/ledger.ts","packages/mcp-server/src/nudges/types.ts"]} -->
# packages/mcp-server/src (39/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides durable metrics history, migration-health reporting, MinIO wave-evidence storage, Linear/Notion mirroring of lease transitions, node-artifact reconstruction, and session nudges.

## Interface

- `packages/mcp-server/src/metrics-history.ts`: `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `EVENT_METRIC_SERIES`, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `registerMetricsHistoryMetrics`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, `bucketedValues`, plus batch/point/tracked/memo bounds. `MetricsHistorySampler` calls the injected `snapshot`, `runwayDays`, `record`, `onDrop`, `beforeSample`; `metricHistoryAnswer` calls `GreptimeClient.readMetricHistory` optionally through `MetricHistoryMemo`.
- `packages/mcp-server/src/migration-health.ts`: `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, `formatMigrationHealth`, and `MigrationHealthReport`/`MigrationDrift`/`PendingMigration` types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql`: creates `workbooks(digest, bytes, created_at)` with `digest` primary key and `workbooks_created_at_idx`.
- `packages/mcp-server/src/minio-evidence-events.ts`: `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`. `packages/mcp-server/src/minio-evidence.ts`: `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, `MinioEvidencePair` (`ensure`, `health`, `put`, `get`, `verify`, `list`), bucket and timeout constants. `packages/mcp-server/src/minio-s3.ts`: `MinioS3Client`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `S3Error`. `packages/mcp-server/src/minio-evidence-run.ts` is the CLI dispatching `ensure|health|put|get|verify|list` to `MinioEvidencePair`.
- `packages/mcp-server/src/mirror.ts`: `Mirror` (`claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, `removeEdges`, `describe`), `createMirror`, `transitionComment`, `edgeSides`. `packages/mcp-server/src/node-artifact.ts`: `nodeArtifact`. `packages/mcp-server/src/notion.ts`: `NotionClient` (`getPage`, `updatePage`, `writeShaped`), `notionPageId`, `buildProperty`, `NOTION_WRITABLE`, `NotionError`.
- `packages/mcp-server/src/nudges/types.ts`: `parseNudgeMode`, `NudgeSignals`, `Nudge`. `packages/mcp-server/src/nudges/engine.ts`: `rankPeers`, `proposeNudges`, `NUDGE_LIMIT`. `packages/mcp-server/src/nudges/ledger.ts`: `NudgeLedger` (`record`, `observeCall`, `expire`, `stats`).

## Contracts

- Metrics: series lookup uses `Object.hasOwn` against the mode-selected allow-list; `canonicalLabels` returns `null` unless the series exists and labels are exactly its one key with a value in its closed set, and `readLabels` returns `{}` otherwise. `counterDelta`/`bucketDeltas` clamp non-finite or non-positive input to `0`, treat a decrease as a reset, and never return negative deltas. `SampleCollector` emits no delta rows on its first snapshot, rebuilds baselines each snapshot, and stops tracking beyond `MAX_TRACKED_POINTS`. `MetricsHistorySampler.start` returns `false` when disabled, is idempotent, and `sample`/`flush` are single-flight; `run` catches its own errors and reports `internal` drops. `metricHistoryAnswer` returns `404 {enabled:false}` when disabled or ledger-less, `400` for unknown series or unparsable window/step, `503` with a fixed message on store error, caps window at `ttlDays`, and truncates points at `MAX_METRIC_POINTS`. `MetricHistoryMemo` caches only `200` answers for `HISTORY_MEMO_MS`, bounds completed entries to `HISTORY_MEMO_MAX`, bounds pending reads to `HISTORY_PENDING_MAX`, and answers excess keys with a stale completed answer or `503` with `retry-after`.
- Migration health: `migrationStepDigest` SHA-256s statements split on `;`, trimmed, empties dropped, joined with `\n`. `parseMigrationDigests` throws unless keys are decimal and values are 64-char lowercase hex. `analyzeMigrationHealth` is argument-only; a `null` fixture or ledger adds an `unavailable` entry and skips that comparison, and `healthy` is `drift.length === 0 && unknown_applied.length === 0`, unaffected by `pending`.
- MinIO: `parseMinioSettings` rejects non-URL or non-http(s) endpoints, plaintext `http` off loopback, and missing access/secret keys. `put`/`get`/`verify`/`list` reject buckets other than `wave-evidence`/`build-artefacts` and keys failing `isValidObjectKey`; operations return `OpResult` rather than throwing for S3 failures, and `verify` returns `match:false` as a successful result. Event emission failures are swallowed into `{seq:null, duplicate:false}`.
- Mirror/Notion: `Mirror` transition methods return `MirrorFailure[]` and serialize per `graphId/nodeId`; swarm holders take only the comment path. `NotionClient.updatePage`/`writeShaped` throw `NotionError` before any request if a property is outside `NOTION_WRITABLE`, and require the page parent to match the configured data source before writing.
- Nudges: `parseNudgeMode` throws `PlaneConfigError` on unknown non-blank values. `proposeNudges` returns at most `NUDGE_LIMIT`, at most one per tool, priority-ordered; `rankPeers` drops peers whose session id fails `PEEK_INPUT.shape.target_session_id`. `NudgeLedger` keeps one pending entry per surface/tool, expires after `NUDGE_FOLLOW_WINDOW_MS`, and evicts oldest entries beyond `NUDGE_PENDING_MAX` as expired.

## Connections

- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, `./ledger-settings.ts`, `./greptime.ts`, `./planning/telemetry.ts`, `./types.ts`. `packages/mcp-server/src/migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, `./index-migrations.ts`.
- `packages/mcp-server/src/minio-evidence-events.ts` depends on `./chain-bridge-publisher.ts`; `packages/mcp-server/src/minio-evidence.ts` on `./repo-scope.ts`, `./minio-s3.ts`, `./minio-evidence-events.ts`; `packages/mcp-server/src/minio-s3.ts` only on `node:crypto`.
- `packages/mcp-server/src/mirror.ts` depends on `./config.ts` (type-only), `./linear.ts`, `./notion.ts`, `./redact.ts`, `./types.ts`. `packages/mcp-server/src/notion.ts` has no local imports. `packages/mcp-server/src/nudges/engine.ts` depends on `../context-window/peek.ts`, `../redact.ts`, `./types.ts`; `packages/mcp-server/src/nudges/types.ts` on `../planes/plane-kit.ts`.

## Review notes

- Check any new series against `METRIC_SERIES`/`EXTENDED_METRIC_SERIES`, its `SeriesSpec` label set, tracked instrument sets, `rowsFrom`/`gaugeRows`/`EXTENDED_COUNTER_SOURCES`, and `effectiveHistoryStep` label-count effects. Check sampler changes for baseline priming, reset handling, and drop-reason coverage.
- Check digest changes in `packages/mcp-server/src/migration-health.ts` against the pinned fixture format and numeric ordering of drift, pending, and unknown versions.
- Check MinIO changes for bucket/key rejection before any S3 call, `OpResult` returns on failure paths, and that event payloads built in `packages/mcp-server/src/minio-evidence-events.ts` carry only the fields constructed there. Check `packages/mcp-server/src/migrations/0042-workbooks.sql` for the digest check constraint and primary key.
- Check `packages/mcp-server/src/mirror.ts` for per-node serialization, swarm-only commenting, and `ClaimCommentFailed` still surfacing the Linear state to Notion; check `packages/mcp-server/src/notion.ts` for writable-property and data-source-parent checks preceding every `PATCH`.
- Check nudge changes for the one-per-tool cap, peer filtering and ordering, string cleaning in `clean`, and ledger window/bound behaviour.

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

- `packages/mcp-server/src/metrics-history.ts`
- `packages/mcp-server/src/migration-health.ts`
- `packages/mcp-server/src/migrations/0042-workbooks.sql`
- `packages/mcp-server/src/minio-evidence-events.ts`
- `packages/mcp-server/src/minio-evidence-run.ts`
- `packages/mcp-server/src/minio-evidence.ts`
- `packages/mcp-server/src/minio-s3.ts`
- `packages/mcp-server/src/mirror.ts`
- `packages/mcp-server/src/node-artifact.ts`
- `packages/mcp-server/src/notion.ts`
- `packages/mcp-server/src/nudges/engine.ts`
- `packages/mcp-server/src/nudges/ledger.ts`
- `packages/mcp-server/src/nudges/types.ts`
