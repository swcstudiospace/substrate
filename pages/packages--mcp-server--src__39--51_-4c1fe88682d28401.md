<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/51)","sourcesHash":"e33a7c02a1274f893a71872846ceefa7325568065eaa1c9c0d28a1d7c053b0d8","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts"]} -->
# packages/mcp-server/src (39/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides durable metrics history, migration-health reporting, MinIO wave-evidence storage, tracker mirroring to Linear and Notion, and a read-only per-node artifact view.

## Interface

- `packages/mcp-server/src/metrics-history.ts` exports the closed series allow-lists `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES` and `EVENT_METRIC_SERIES`, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler` with `registerMetricsHistoryMetrics`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, and `bucketedValues`. The sampler is wired through injected `snapshot`, `runwayDays`, `record`, and `onDrop` callbacks; the route reads through `GreptimeClient.readMetricHistory`.
- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`, plus the `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, and `MigrationHealthInputs` types.
- `packages/mcp-server/src/minio-evidence.ts` exports `parseMinioSettings`, `MinioEvidencePair` (`ensure`, `health`, `put`, `get`, `verify`, `list`), `isPairBucket`, `isValidObjectKey`, and bucket and timeout constants. `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, and `makeMinioEventPublisher`. `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, and `sha256Hex`. `packages/mcp-server/src/minio-evidence-run.ts` is the CLI entry point dispatching `ensure`, `health`, `put`, `get`, `verify`, and `list`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror` with `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, and `removeEdges`, plus `transitionComment`, `edgeSides`, and `createMirror`. `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, `NOTION_WRITABLE`, and `NOTION_VERSION`. `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact` and the `NodeArtifact` and `ArtifactEvent` types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx`.

## Contracts

- In `metrics-history.ts`, series and label values are accepted only via `Object.hasOwn` lookups against the allow-lists and their closed value sets; `canonicalLabels` returns `null` for an unknown series, wrong key count, or out-of-set value, and `readLabels` returns `{}` for anything not matching. `SampleCollector` treats its first snapshot as a baseline with no counter or histogram rows, treats a decreased cumulative value as a reset, clamps non-finite or negative readings to `0`, and caps tracked points at `MAX_TRACKED_POINTS`. `MetricsHistorySampler` is single-flight, skips ticks while a write runs, and converts drop counts into `onDrop` calls by closed `METRIC_DROP_REASONS`. `metricHistoryAnswer` returns `404 {enabled:false}` when disabled or without a client, `400` for an unlisted series or unparseable window or step, and `503` with a fixed message when `readMetricHistory` throws; `MetricHistoryMemo` caps pending reads at `HISTORY_PENDING_MAX` and answers `503` with `Retry-After` when full and no completed answer exists.
- In `migration-health.ts`, `analyzeMigrationHealth` is pure over its inputs: a `null` fixture or ledger adds an `unavailable` entry instead of reporting agreement, `healthy` requires zero drift and zero unknown applied versions, and pending migrations do not affect `healthy`. `parseMigrationDigests` rejects non-object input, non-numeric keys, and values that are not 64 lowercase hex characters.
- In `minio-evidence.ts`, `parseMinioSettings` requires both credential variables and rejects non-loopback plaintext `http` endpoints. Every `MinioEvidencePair` operation rejects buckets outside `wave-evidence` and `build-artefacts` and keys failing `isValidObjectKey`; operations return `OpResult` values rather than throwing for S3 failures, and `verify` returns `ok:true` with `match:false` for a completed hash mismatch. Event emission failures are swallowed into `{seq:null, duplicate:false}`.
- In `minio-s3.ts`, non-2xx responses and transport failures become `S3Error` carrying status and parsed code; `headBucket` returns `false` only on `404`.
- In `mirror.ts`, transitions for one `graphId/nodeId` serialize through a per-node promise chain; tracker failures are collected as `MirrorFailure[]` with reasons truncated to 300 characters. `linearState` propagates read failures instead of returning `null`. A claim whose state update succeeds but whose comment fails still reports the new state to Notion via `ClaimCommentFailed`.
- In `notion.ts`, `updatePage` and `writeShaped` refuse properties outside `NOTION_WRITABLE` before any request, and every write first GETs the page and refuses it unless its parent is the configured data source. `buildProperty` returns `null` for unwritable types and for clearing a `status`.
- In `node-artifact.ts`, `nodeArtifact` only counts events whose `node_id` matches, classifies payloads by closed `LEASE_DECISIONS` and `DOD_REFUSALS` sets, and orders same-millisecond events by `prev`/`hash` chain links, falling back to input order on a cycle.
- `0042-workbooks.sql` constrains `digest` to `^[0-9a-f]{64}$` as the primary key; the file itself contains no update or delete statements.

## Connections

- `metrics-history.ts` depends on `@​substrate/observability` for the registry, snapshots, and closed label sets, on `packages/mcp-server/src/greptime.ts` and `ledger-settings.ts` for types, on `planning/telemetry.ts` for `TRANSITION_OUTCOMES`, and on `types.ts` for `SURFACES`.
- `migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, and `index-migrations.ts` types, and reads `index-store.migrations.digests.json` beside the module.
- The MinIO files depend on each other in one direction: `minio-evidence-run.ts` wires `minio-evidence.ts` and `minio-evidence-events.ts`; the latter reuses `chain-bridge-publisher.ts`; `minio-s3.ts` uses only `node:crypto` and an injectable fetch.
- `mirror.ts` depends on `linear.ts`, `notion.ts`, `redact.ts`, `types.ts`, and type-only `config.ts`. `node-artifact.ts` has no imports.

## Review notes

- Check any change to a series, label set, aggregate, or cap in `metrics-history.ts` against the instruments it reads and against `effectiveHistoryStep`, since step raising and `MAX_METRIC_POINTS` interact for labelled series.
- Check `migrationStepDigest` against the digest definition used to generate the pinned fixture; any split, trim, or join change silently reclassifies every step as edited.
- Check MinIO changes for bucket-scope and key validation bypasses, for credential values reaching payloads, logs, or error strings, and for `verify` exit-code semantics in the CLI (`2` only for a completed mismatch).
- Check `signRequest` changes against canonical-header, query-sorting, and payload-hash construction, and `parseListObjects` against entity unescaping order (`&​amp;` last).
- Check `mirror.ts` changes for per-node ordering, the swarm single-comment path, and the `ClaimCommentFailed` path where Notion must still receive the Linear state; check `notion.ts` for writes that skip the parent check or widen `NOTION_WRITABLE`.
- Check `node-artifact.ts` ordering changes for same-timestamp chain links and for payload fields read but never validated.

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
