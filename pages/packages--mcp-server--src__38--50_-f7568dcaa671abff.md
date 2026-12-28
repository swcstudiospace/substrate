<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/50)","sourcesHash":"edac1cd696e4f1cceeaa8a09680e891e04d99b6113539a450eeb6e8147fdbf81","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/migration-health.ts","packages/mcp-server/src/migrations/0042-workbooks.sql","packages/mcp-server/src/minio-evidence-events.ts","packages/mcp-server/src/minio-evidence-run.ts","packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts"]} -->
# packages/mcp-server/src (38/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides migration-health reporting, MinIO evidence storage, Linear/Notion mirroring, node artifact views, observability and audit wiring, and in-process orchestration helpers.

## Interface

- `packages/mcp-server/src/migration-health.ts` exports `migrationStepDigest`, `parseMigrationDigests`, `readMigrationDigests`, `analyzeMigrationHealth`, `formatMigrationHealth`, and the `MigrationDrift`, `PendingMigration`, `MigrationHealthReport`, and `MigrationHealthInputs` types.
- `packages/mcp-server/src/migrations/0042-workbooks.sql` creates the `workbooks` table and `workbooks_created_at_idx` index.
- `packages/mcp-server/src/minio-evidence-events.ts` exports `resolveMinioNatsEndpoint`, `buildMinioEvent`, `makeMinioEventPublisher`, and the `MinioEventOp`, `MinioEvent`, and `MinioEventPublisher` types; `packages/mcp-server/src/minio-evidence.ts` exports bucket constants, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, `MinioEvidencePair`, and related result types; `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`.
- `packages/mcp-server/src/minio-evidence-run.ts` is a CLI entry point that calls `parseMinioSettings`, `resolveMinioNatsEndpoint`, `makeMinioEventPublisher`, and `MinioEvidencePair.fromSettings`, then dispatches `ensure`, `health`, `put`, `get`, `verify`, and `list`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, and the `MirrorOp`, `MirrorSuccess`, `MirrorContext`, `MirrorFailure`, `EdgeRelation`, `EdgeOutcome`, and `RelationRemoval` types; `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `notionPageId`, `buildProperty`, `NOTION_VERSION`, `NOTION_WRITABLE`, and `NOTION_API_URL`.
- `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact` and the `ArtifactEvent`, `MirrorStatus`, and `NodeArtifact` types.
- `packages/mcp-server/src/observe.ts` exports `createObservability`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createTraceExporter`, `toolCallsIn`, `auditToolCalls`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `SUBSTRATE_VERSION`, and `MAX_EVIDENCE_RECORDS`.
- `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, `DelegationQueue`, and their associated types.

## Contracts

- `parseMigrationDigests` in `packages/mcp-server/src/migration-health.ts` throws unless the input is a non-array object whose keys are decimal digits and whose values are 64-character lowercase hexadecimal strings; `readMigrationDigests` propagates read and parse failures. `analyzeMigrationHealth` treats a null fixture or null ledger as unavailable, records that in `unavailable`, skips the affected comparison, deduplicates and sorts applied versions, sorts drift by numeric key, sorts pending steps by version, and computes `healthy` only from drift and unknown applied versions.
- `migrationStepDigest` splits SQL on `;`, trims statements, drops empty statements, joins them with `\n`, and returns the SHA-256 hex digest.
- `parseMinioSettings` in `packages/mcp-server/src/minio-evidence.ts` returns a failure result for a non-URL endpoint, a non-HTTP(S) endpoint, plaintext HTTP to a non-loopback host, or missing access or secret keys. `MinioEvidencePair.put`, `get`, `verify`, and `list` return failure results for buckets outside `wave-evidence` and `build-artefacts` or for keys failing `isValidObjectKey`, and convert caught S3 failures into `{ ok: false, error }` results; `emit` converts publisher failures into `{ seq: null, duplicate: false }`.
- `MinioS3Client.request` in `packages/mcp-server/src/minio-s3.ts` throws `S3Error` for transport failures and non-2xx responses; `headBucket` returns `false` only for a 404 `S3Error` and rethrows other errors.
- `NotionClient.updatePage` and `writeShaped` in `packages/mcp-server/src/notion.ts` throw `NotionError` before sending a request when a property is outside `NOTION_WRITABLE`; `taskGraphPage` throws when the page id cannot be extracted or the page parent is not the configured data source. `buildProperty` returns `null` for unsupported property types and for clearing a `status` property.
- `Mirror` methods in `packages/mcp-server/src/mirror.ts` serialize work per graph/node key, collect Linear and Notion failures as `MirrorFailure[]`, and treat a failed claim comment after a successful state move as a Linear failure while still marking the Linear step successful for Notion state purposes. `linearState` returns `null` when Linear is absent or no reference exists and otherwise propagates `LinearClient.issueState` results or errors; `issueText` returns failure results instead of throwing.
- `auditToolCalls` in `packages/mcp-server/src/observe.ts` processes fail-closed calls before fail-open calls, stops recording later calls as allowed after a denial, appends per-graph `batchNotDispatched` corrections for already-recorded calls, and returns denials keyed by stringified call id. `toolLabel` maps unknown tool names to `unrecognized`.
- `LeaderFence` in `packages/mcp-server/src/orchestration.ts` stores one lease per worktree path, rejects writes when `assertFresh` finds no lease, a different holder, or a mismatched epoch or lease id, and runs the callback in `fencedWrite` only after that check passes. `DelegationQueue.enqueue` throws on duplicate task ids; `dequeue` moves expired entries to the dead-letter list and returns non-expired entries; `fail` moves a known pending entry to the dead-letter list and returns `false` for unknown ids.

## Connections

- `packages/mcp-server/src/migration-health.ts` depends on `node:crypto`, `node:fs`, `node:path`, and types from `packages/mcp-server/src/index-migrations.ts`.
- `packages/mcp-server/src/minio-evidence.ts` depends on `packages/mcp-server/src/minio-s3.ts`, `packages/mcp-server/src/minio-evidence-events.ts`, and the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`; `packages/mcp-server/src/minio-evidence-events.ts` depends on `packages/mcp-server/src/chain-bridge-publisher.ts`.
- `packages/mcp-server/src/mirror.ts` depends on `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/types.ts`, and a type-only import from `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, Node filesystem and HTTP modules, and several local modules including `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/service.ts` types, and `packages/mcp-server/src/insights/route.ts`.
- `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Check that changes to `migrationStepDigest` remain consistent with any external digest producer, that `analyzeMigrationHealth` still distinguishes unavailable inputs from empty comparisons, and that pending filtering by `optIns` and ordering remain correct.
- Check that MinIO changes preserve the two-bucket restriction, key validation, settings failures, event payload fields, and the CLI exit-code mapping in `packages/mcp-server/src/minio-evidence-run.ts`, especially `verify` returning exit code 2 for a completed hash mismatch.
- Check that S3 signing, header canonicalization, XML parsing, lifecycle and versioning XML, and timeout handling in `packages/mcp-server/src/minio-s3.ts` remain aligned with the operations used by `packages/mcp-server/src/minio-evidence.ts`.
- Check that `Mirror` serialization cleanup, swarm-holder handling, Linear label/state updates, Notion property shaping, and edge relation creation/removal keep failures isolated per target or per edge.
- Check that `packages/mcp-server/src/observe.ts` keeps fail-closed audit ordering, bounded route and tool labels, checkpoint single-flight writes, and evidence selection by graph.
- Check that `packages/mcp-server/src/orchestration.ts` keeps allowlist checks fail-closed for empty allowlists, fence epoch and lease-id checks strict, and queue expiry behavior that moves tasks to the dead-letter list rather than dropping them.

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
