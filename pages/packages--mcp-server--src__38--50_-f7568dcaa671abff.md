<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/50)","sourcesHash":"e33a7c02a1274f893a71872846ceefa7325568065eaa1c9c0d28a1d7c053b0d8","sourceSha":"5cc60aa12e9404d78ebb4df63415d4b206d71eb7","sources":["packages/mcp-server/src/metrics-history.ts","packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts"]} -->
# packages/mcp-server/src (38/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides metrics history, migration health, MinIO evidence storage, tracker mirroring, and per-node artifact views.

## Interface

- `packages/mcp-server/src/metrics-history.ts` exports `METRIC_SERIES`, `EXTENDED_METRIC_SERIES`, `ALL_METRIC_SERIES`, `EVENT_METRIC_SERIES`, `metricSeriesFor`, `canonicalLabels`, `readLabels`, `counterDelta`, `bucketDeltas`, `SampleCollector`, `MetricsHistorySampler`, `registerMetricsHistoryMetrics`, `parseHistoryWindow`, `parseHistoryStep`, `effectiveHistoryStep`, `MetricHistoryMemo`, `metricHistoryAnswer`, and `bucketedValues`, plus caps such as `MAX_METRIC_BATCH`, `MAX_METRIC_POINTS`, `MAX_TRACKED_POINTS`, `HISTORY_MEMO_MS`, and `HISTORY_PENDING_MAX`.
- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates `workbooks` and `workbooks_created_at_idx`.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, and `makeMinioEventPublisher`; `packages/mcp-server/src/minio-evidence.ts` exports `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, and `MinioEvidencePair` with `ensure`, `health`, `put`, `get`, `verify`, and `list`; `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, and `buildVersioningXml`.
- `packages/mcp-server/src/minio-evidence-run.ts` dispatches `ensure`, `health`, `put`, `get`, `verify`, and `list` from argv and sets exit code 2 only for a completed `verify` whose `match` is false.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, and `edgeSides`; `Mirror` exposes `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, and `removeEdges`. `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, `NOTION_WRITABLE`, and `NOTION_VERSION`. `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact`.

## Contracts

- In `packages/mcp-server/src/metrics-history.ts`, series and label values are accepted only via `Object.hasOwn` on the mode-selected record and closed value sets; `canonicalLabels` returns `null` for unknown series, wrong label keys, or out-of-set values, and `readLabels` returns `{}` for unparseable stored labels. `SampleCollector` primes on first snapshot, emits no counter/histogram rows for that baseline, treats decreasing counters or buckets as resets via `counterDelta`/`bucketDeltas`, caps tracked points at `MAX_TRACKED_POINTS`, and skips non-finite gauges. `MetricsHistorySampler.start` returns `false` when disabled, `sample` and `flush` are single-flight, and `run` catches its own failures and reports `internal` drops. `metricHistoryAnswer` returns 404 when disabled or without a client, 400 for unknown series or unparsable window/step, and 503 without store error text when `readMetricHistory` throws; `MetricHistoryMemo` caches only status 200 answers, bounds completed entries as an LRU, joins pending reads by key, and returns a stale completed answer or `metricHistoryBusy` 503 when `maxPending` is reached.
- In `packages/mcp-server/src/migration-health.ts`, `migrationStepDigest` splits `sql` on `;`, trims, drops empties, joins with `\n`, and hashes SHA-256. `parseMigrationDigests` rejects non-object input, non-numeric keys, and values not matching 64 lowercase hex characters. `analyzeMigrationHealth` records `unavailable` when fixture or ledger is `null`, sets `healthy` only from empty `drift` and `unknown_applied` (pending does not affect it), and orders drift by numeric key and pending by version.
- In `packages/mcp-server/src/minio-evidence.ts`, `parseMinioSettings` requires `MINIO_ACCESS_KEY` and `MINIO_SECRET_KEY` and rejects non-loopback plaintext `http` endpoints; operations return `OpResult` instead of throwing for `S3Error`/other caught causes, reject buckets other than `wave-evidence` and `build-artefacts`, and reject keys failing `isValidObjectKey`. `verify` sets `match` true only when recomputed hash equals recorded metadata hash and, if supplied, the expected bytes hash. In `packages/mcp-server/src/minio-s3.ts`, `headBucket` returns `false` only on 404 and rethrows other `S3Error`s; non-2xx responses throw `S3Error` with parsed code/message.
- In `packages/mcp-server/src/mirror.ts`, transition methods serialize per `${graphId}/${nodeId}`, return `MirrorFailure[]`, and for swarm holders call only the comment path. `claimLinear` wraps comment failure in `ClaimCommentFailed`, which `run` converts to linear success with a separate failure entry. `linearState` returns `null` when Linear is off or no ref exists and otherwise propagates `issueState` errors; `issueText` catches errors and returns a redacted, capped reason. In `packages/mcp-server/src/notion.ts`, `updatePage` and `writeShaped` throw `NotionError` before any request if a property is outside `NOTION_WRITABLE`, and both go through `taskGraphPage`, which throws unless the page parent matches the configured data source; `writeShaped` skips unshapable or missing properties and PATCHes the rest.
- `packages/mcp-server/src/node-artifact.ts` includes only events with matching `node_id`, classifies claim steps by closed `LEASE_DECISIONS`, and orders equal timestamps by `prev`/`hash` links within that millisecond group.

## Connections

- `packages/mcp-server/src/metrics-history.ts` depends on `@​substrate/observability`, `./ledger-settings.ts`, `./greptime.ts`, `./planning/telemetry.ts`, and `./types.ts`. `packages/mcp-server/src/migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, and `./index-migrations.ts`. `packages/mcp-server/src/minio-evidence-events.ts` depends on `./chain-bridge-publisher.ts`; `packages/mcp-server/src/minio-evidence.ts` depends on `./repo-scope.ts`, `./minio-s3.ts`, and `./minio-evidence-events.ts`; `packages/mcp-server/src/minio-evidence-run.ts` depends on `node:fs/promises`, `node:path`, `./minio-evidence-events.ts`, and `./minio-evidence.ts`. `packages/mcp-server/src/mirror.ts` depends on `./config.ts`, `./linear.ts`, `./notion.ts`, `./redact.ts`, and `./types.ts`.

## Review notes

- Check changes to series allow-lists, closed label sets, tracked metric names, and `effectiveHistoryStep` together, since sampling, storage validation, and route admissibility use different records (`METRIC_SERIES`, `ALL_METRIC_SERIES`, `metricSeriesFor`). Check sampler baseline, reset, and cap behavior after any change to `advance` or point ordering.
- Check `migrationStepDigest` against its counterpart definition in the given header comment only as a claim; the code shown is the `;`-split/trim/join/hash implementation in `packages/mcp-server/src/migration-health.ts`. Recheck fixture validation and `null`-input handling in `analyzeMigrationHealth`.
- Check that any new MinIO operation still enforces `isPairBucket` and `isValidObjectKey` before calling `S3Like`, and that `packages/mcp-server/src/minio-s3.ts` signing, timeout, and error parsing are unchanged unless intentionally updated.
- Check `Mirror.serialized`, swarm branching, `ClaimCommentFailed` handling, and Notion writable/parent checks when altering tracker writes; check `nodeArtifact` classification sets when event payload shapes change.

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
