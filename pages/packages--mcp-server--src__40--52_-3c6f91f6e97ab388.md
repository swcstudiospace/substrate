<!-- openwiki:v1 {"module":"packages/mcp-server/src (40/52)","sourcesHash":"ddbba2b5a830657494be876ec206c2789a8b522cfdb702dadc575a491b2525ea","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/nudges/engine.ts","packages/mcp-server/src/nudges/ledger.ts","packages/mcp-server/src/nudges/types.ts","packages/mcp-server/src/observe.ts"]} -->
# packages/mcp-server/src (40/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides migration-health diagnostics, a MinIO-backed evidence store, Linear/Notion mirroring, node-artifact reconstruction, Notion access, session nudges, and observability/audit adaptation.

## Interface

- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, `formatMigrationHealth`, and the `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, and `MigrationHealthInputs` types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx` index.
- `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`; `packages/mcp-server/src/minio-evidence.ts` exports `MinioEvidencePair`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, bucket/lifetime constants, and related types.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`, `MinioEvent`, `MinioEventOp`, and `MinioEventPublisher`; `packages/mcp-server/src/minio-evidence-run.ts` is a CLI entry point that calls `parseMinioSettings`, `MinioEvidencePair.fromSettings`, `resolveMinioNatsEndpoint`, and `makeMinioEventPublisher`, then dispatches `ensure`, `health`, `put`, `get`, `verify`, and `list`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, and context/outcome types; `Mirror` provides `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, and `removeEdges`.
- `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact` and its event/artifact types; `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, `NOTION_VERSION`, `NOTION_API_URL`, and `NOTION_WRITABLE`.
- `packages/mcp-server/src/nudges/types.ts` exports `parseNudgeMode`, `NUDGE_MODES`, and signal/nudge types; `packages/mcp-server/src/nudges/engine.ts` exports `rankPeers`, `proposeNudges`, and `NUDGE_LIMIT`; `packages/mcp-server/src/nudges/ledger.ts` exports `NudgeLedger`, `NUDGE_FOLLOW_WINDOW_MS`, and `NUDGE_PENDING_MAX`.
- `packages/mcp-server/src/observe.ts` exports observability construction and audit/evidence helpers including `createObservability`, `createTraceExporter`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `reportDeniedToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, and `chainState`.

## Contracts

- In `packages/mcp-server/src/migration-health.ts`, `parseMigrationDigests` throws unless the fixture is a non-array object mapping digit keys to 64-character lowercase hex strings. `analyzeMigrationHealth` treats `healthy` as no drift and no unknown applied versions; pending migrations do not affect it. A `null` fixture or ledger adds an `unavailable` entry instead of producing the corresponding comparison. Drift is sorted by numeric key, pending steps by version, and applied versions are deduplicated and sorted.
- In `packages/mcp-server/src/migrations/0042-workbooks.sql`, `workbooks.digest` is the primary key and must match `^[0-9a-f]{64}$`; `bytes` is non-null and `created_at` defaults to `now()`.
- In `packages/mcp-server/src/minio-evidence.ts`, `parseMinioSettings` rejects a non-URL or non-http(s) endpoint, rejects plaintext `http` for non-loopback hosts, and requires both access and secret keys. `put`, `get`, `verify`, and `list` reject buckets other than `wave-evidence` and `build-artefacts`; `put`, `get`, and `verify` also reject keys failing `isValidObjectKey`.
- In `packages/mcp-server/src/minio-s3.ts`, `MinioS3Client.headBucket` returns `false` only for an `S3Error` with status `404`; other request errors are propagated, and non-2xx responses become `S3Error` values built from the parsed error code/message.
- In `packages/mcp-server/src/mirror.ts`, transition methods serialize work per graph/node through `serialized`; `run` records Linear and Notion failures as `MirrorFailure` values rather than propagating them, while `linearState` directly returns `this.linear.issueState(...)` when Linear and a reference exist. `relateEdges` and `removeEdges` produce per-edge outcomes and continue after an individual edge failure.
- In `packages/mcp-server/src/notion.ts`, `updatePage` and `writeShaped` throw `NotionError` before any request if a property is outside `NOTION_WRITABLE`; both go through `taskGraphPage`, which throws when the page id cannot be extracted or the page parent is not the configured data source.
- In `packages/mcp-server/src/nudges/engine.ts`, `proposeNudges` caps output at `NUDGE_LIMIT`, allows at most one nudge per tool, and orders candidates by descending priority. In `packages/mcp-server/src/nudges/ledger.ts`, `observeCall` only follows an entry within `NUDGE_FOLLOW_WINDOW_MS`, and `record` restarts an existing pending entry for the same surface/tool without incrementing `delivered` again.
- In `packages/mcp-server/src/observe.ts`, `auditToolCalls` sorts fail-closed calls before fail-open calls, rethrows non-`AuditUnavailableError` failures, records denials for `AuditUnavailableError`, and skips recording later calls as allowed once a denial exists. `normalizeRoute` and `toolLabel` return bounded fallback values for unknown routes and tool names.

## Connections

- `packages/mcp-server/src/migration-health.ts` imports `MigrationOptIns` and `MigrationStep` types from `packages/mcp-server/src/index-migrations.ts`, and reads `index-store.migrations.digests.json` beside the module in `readMigrationDigests`.
- `packages/mcp-server/src/minio-evidence.ts` depends on `packages/mcp-server/src/minio-s3.ts` for `MinioS3Client`, lifecycle XML, `S3Error`, and `sha256Hex`, and on `packages/mcp-server/src/minio-evidence-events.ts` for event construction. `packages/mcp-server/src/minio-evidence-events.ts` depends on `packages/mcp-server/src/chain-bridge-publisher.ts`.
- `packages/mcp-server/src/mirror.ts` depends on `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/types.ts`, and a type-only import from `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/nudges/engine.ts` depends on `packages/mcp-server/src/context-window/peek.ts` and `packages/mcp-server/src/redact.ts`; `packages/mcp-server/src/nudges/ledger.ts` depends only on the nudge types shown in `packages/mcp-server/src/nudges/types.ts`.
- `packages/mcp-server/src/observe.ts` imports from `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus local config, service, telemetry, cardinality, route, and redaction modules named in its import list.

## Review notes

- Check changes to `migrationStepDigest` in `packages/mcp-server/src/migration-health.ts` against the fixture semantics in `parseMigrationDigests`: statement splitting, trimming, empty-statement filtering, and newline joining determine every `edited` result.
- Check changes to `analyzeMigrationHealth` for the `null` fixture/ledger paths, opt-in filtering, and ordering; empty `drift` or `pending` can mean either no disagreement or an unavailable input.
- Check `packages/mcp-server/src/minio-evidence.ts` and `packages/mcp-server/src/minio-s3.ts` together when changing bucket names, key validation, metadata keys, lifecycle XML, signing headers, or error parsing, because `ensure`, `put`, `verify`, and `list` depend on those exact pieces.
- Check `packages/mcp-server/src/mirror.ts` for per-node serialization, the swarm branch, `ClaimCommentFailed` handling, and redaction in `issueText`, `relateEdges`, and `removeEdges`; these affect whether failures are recorded, skipped, or reported.
- Check `packages/mcp-server/src/notion.ts` for the `NOTION_WRITABLE` allowlist, `buildProperty` type coverage, and the page-parent check in `taskGraphPage` before changing shaped writes.
- Check `packages/mcp-server/src/observe.ts` for audit ordering, batch-denial behaviour, route/tool label bounding, checkpoint single-flight handling, and evidence selection by graph id; these paths affect which calls are recorded, denied, corrected, or included.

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
- `packages/mcp-server/src/observe.ts`
