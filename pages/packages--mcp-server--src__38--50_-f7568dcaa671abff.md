<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/50)","sourcesHash":"e08fd4409bb609a8cf5367e176f26da6b57ad8d35e6da2a98072af2a5c6e1198","sourceSha":"ae5e445b4e644224bfea93a486b3ed0bfbbc67e3","sources":["packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts"]} -->
# packages/mcp-server/src (38/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides migration-health reporting, a MinIO evidence store, Linear/Notion mirroring, node-artifact views, observability and audit wiring, and agent orchestration helpers.

## Interface

- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, and `formatMigrationHealth`, plus `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, and `MigrationHealthInputs`.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx` index.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, and `makeMinioEventPublisher`. `packages/mcp-server/src/minio-evidence.ts` exports `MinioEvidencePair`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, and bucket/timeout constants. `packages/mcp-server/src/minio-evidence-run.ts` is the CLI entry point and calls `parseMinioSettings`, `resolveMinioNatsEndpoint`, `makeMinioEventPublisher`, and `MinioEvidencePair.fromSettings`.
- `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, and `edgeSides`; `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact`; `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, and `NOTION_WRITABLE`.
- `packages/mcp-server/src/observe.ts` exports `createObservability`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, and `createTraceExporter`.
- `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`.

## Contracts

- `parseMigrationDigests` throws unless the fixture is an object mapping digit keys to 64-character lowercase hex strings. `analyzeMigrationHealth` reports edited, missing, and unknown digests, pending steps in version order, and unknown applied versions; `healthy` ignores pending migrations. A null fixture or ledger adds an `unavailable` entry instead of producing an empty comparison.
- `workbooks.digest` must match `^[0-9a-f]{64}$` and is the primary key; `bytes` and `created_at` are non-null.
- `parseMinioSettings` returns a failure outcome for a non-URL endpoint, a non-http(s) endpoint, plaintext http to a non-loopback host, or a missing access/secret key. `MinioEvidencePair` operations reject non-pair buckets and invalid keys and return `OpResult` failures rather than throwing for S3 errors; event emission failures produce a null sequence.
- `MinioS3Client` throws `S3Error` for transport and non-2xx responses, except `headBucket` returns `false` on 404. Requests use `AbortSignal.timeout`.
- `Mirror` mutation methods return `MirrorFailure[]`. Calls for the same graph/node are serialized through an in-process chain. `linearState` throws on a failed Linear read, while `issueText` returns a failure object.
- `NotionClient.updatePage` and `writeShaped` throw `NotionError` before any request when a property is outside `NOTION_WRITABLE`, and `taskGraphPage` throws when the page is not under the configured data source. `buildProperty` returns `null` for unsupported types and for clearing a `status`.
- `nodeArtifact` includes only events for the requested node, orders same-millisecond events by chain links where present, and classifies claim, mirror, and DoD entries from payload fields.
- `auditToolCalls` processes fail-closed tools first, records denials, and appends per-graph `batchNotDispatched` corrections for already-recorded calls. `toolLabel` and `normalizeRoute` map unknown values to bounded labels.
- `LeaderFence.fencedWrite` does not invoke its callback when `assertFresh` fails. `DelegationQueue.enqueue` throws on a duplicate id; expired entries move to the dead-letter list on `dequeue`.

## Connections

- `migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, and types from `packages/mcp-server/src/index-migrations.ts`.
- The MinIO files depend on `packages/mcp-server/src/chain-bridge-publisher.ts`, `packages/mcp-server/src/minio-s3.ts`, and the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.
- `mirror.ts` depends on `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/types.ts`, and the `SubstrateConfig` type from `packages/mcp-server/src/config.ts`.
- `observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, `packages/mcp-server/src/service.ts` types, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/insights/route.ts`.
- `orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Check changes to `migrationStepDigest` statement splitting, trimming, and joining against the pinned fixture format and drift ordering.
- Check changes to bucket names, `isValidObjectKey`, endpoint parsing, SigV4 canonicalization, XML parsing, and timeout handling in the MinIO path.
- Check changes to `Mirror` serialization, swarm handling, Linear label/state selection, Notion property shaping, and the `NOTION_WRITABLE` and data-source checks.
- Check changes to audit ordering, fail-closed/fail-open handling, known-tool and known-route lists, checkpoint single-flight behaviour, and evidence record bounds in `observe.ts`.
- Check changes to fencing epoch/lease matching, delegation allowlist handling, and queue expiry/dead-letter behaviour in `orchestration.ts`.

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
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/orchestration.ts`
