<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/49)","sourcesHash":"6f2ba1b513d3fe90255f95136927d9b59359765b02265b5696d9ceaaa0967569","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts"]} -->
# packages/mcp-server/src (38/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements MinIO evidence storage, tracker mirroring, node evidence views, observability and audit wiring, delegation/fencing, durable outbox files, and parity checks.

## Interface

`packages/mcp-server/src/minio-evidence.ts` exports `EVIDENCE_BUCKET`, `ARTEFACT_BUCKET`, `ARTEFACT_EXPIRE_DAYS`, `ARTEFACT_ABORT_DAYS`, `MINIO_DEFAULT_ENDPOINT`, `MINIO_REQUEST_TIMEOUT_MS`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, `MinioSettings`, `S3Like`, `EventOutcome`, `BucketEnsure`, `OpResult`, `MinioPairDeps`, and `MinioEvidencePair` with `fromSettings`, `ensure`, `health`, `put`, `get`, `verify`, and `list`. `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `S3Settings`, `S3ObjectMeta`, `S3ListedObject`, `FetchResponseLike`, `FetchFn`, `encodeKey`, `signRequest`, `SignRequestInput`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`; `MinioEvidencePair.fromSettings` constructs `MinioS3Client`.

`packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `MirrorOp`, `MirrorSuccess`, `MirrorContext`, `MirrorFailure`, `transitionComment`, `EdgeRelation`, `EdgeOutcome`, `edgeSides`, and `RelationRemoval`. `Mirror` provides `describe`, `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, and `removeEdges`. `packages/mcp-server/src/node-artifact.ts` exports `ArtifactEvent`, `MirrorStatus`, `NodeArtifact`, and `nodeArtifact`. `packages/mcp-server/src/notion.ts` exports `NOTION_VERSION`, `NOTION_WRITABLE`, `NOTION_API_URL`, `NotionError`, `notionPageId`, `PropertyValue`, `buildProperty`, and `NotionClient` with `getPage`, `updatePage`, and `writeShaped`.

`packages/mcp-server/src/observe.ts` exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `SloHistory`, `CheckpointWrite`, `Observability`, `CheckpointFiles`, `createTraceExporter`, `createObservability`, `McpToolCall`, `toolCallsIn`, `AuditOutcome`, `toolLabel`, `auditToolCalls`, `ToolDispatchSample`, `recordToolDispatch`, `measureToolDispatch`, `auditRefusal`, `traceparentOf`, `startRequestSpan`, `MAX_EVIDENCE_RECORDS`, `buildGraphEvidence`, and `chainState`. `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `DelegationInput`, `Delegation`, `buildDelegation`, `DelegationAuditEntry`, `DelegationAuditPort`, `recordDelegationAudit`, `FenceToken`, `FenceDenial`, `FenceAcquired`, `FenceResult`, `LeaderFence`, `QueueTask`, `QueueEntry`, `DeadLetter`, and `DelegationQueue`. `packages/mcp-server/src/outbox-file.ts` exports `OutboxFileOptions`, `OutboxFileRead`, `outboxBackoffMs`, and `OutboxFile`. `packages/mcp-server/src/parity-gate.ts` exports `ManifestRecord`, `PlaneDocument`, `MappingMismatch`, `RecordMappingResult`, `checkRecordMapping`, `flattenedNameMatches`, `manifestRecords`, `SampleQuery`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, `SampleQueryOutcome`, `citationMatches`, `SampleQueryResult`, `SampleResult`, and `runSample`.

## Contracts

`MinioEvidencePair.put`, `get`, `verify`, and `list` return `{ok:false}` for buckets outside `wave-evidence`/`build-artefacts` or keys failing `isValidObjectKey`; S3 failures are converted with `describeError` into `OpResult` errors. `ensure` creates missing buckets, sets evidence versioning, sets artefact lifecycle, and reports server-read versioning/lifecycle values. `verify` sets `match` only when recorded metadata hash equals the recomputed hash and, if supplied, the expected bytes hash also matches. `health` returns `up`, `missing`, or `down` and still emits an event. Event publishing failures in `emit` return `{seq:null, duplicate:false}`.

`MinioS3Client.request` signs requests, applies `AbortSignal.timeout`, throws `S3Error` for transport or non-2xx responses, and `headBucket` returns `false` only for 404 `S3Error`. `parseMinioSettings` rejects non-URL endpoints, non-http(s) endpoints, plaintext http to non-loopback hosts, and missing access or secret keys.

`Mirror` operations return `MirrorFailure[]`; `run` records Linear failures and still attempts Notion shaping, with `ClaimCommentFailed` preserving the Linear state for Notion while adding a comment failure. Per-node calls are serialized by `serialized` using a `graphId/nodeId` chain. Swarm holders bypass the normal Linear/Notion steps through `swarmOnly`, which only checks/creates the transition comment. `linearState` returns `null` when Linear is absent or `linearRef` is absent; otherwise it returns the awaited `linear.issueState` result. `issueText` returns `{ok:false}` for missing client/ref or caught errors, with redacted, capped reasons.

`NotionClient.updatePage` and `writeShaped` throw `NotionError` before requests for properties outside `NOTION_WRITABLE`; `taskGraphPage` throws when the page id cannot be parsed or the fetched parent data source does not match the configured id. `writeShaped` skips unwritable/missing properties by name while sending shaped values for the rest.

`auditToolCalls` sorts fail-closed calls first, records denials by call id, stops recording later calls as allowed after a denial, appends denial records and per-graph `batchNotDispatched` corrections, and invokes `onAuditUnwritten` for unwritten fail-open records. `toolLabel` maps unknown tools to `unrecognized`; `normalizeRoute` maps unknown routes to `[redacted]`.

`LeaderFence.fencedWrite` runs the callback only after `assertFresh` succeeds. `DelegationQueue.enqueue` throws on duplicate pending ids; `dequeue` and `fail` move expired/failed entries to the dead-letter list. `OutboxFile.read` skips malformed lines, keeps the last entry per key, and counts malformed lines; failed appends/rewrites set `durable` false until a later save succeeds. `checkRecordMapping` fails closed for truncated listings or zero records; `runSample` requires at least one query and `rate >= threshold`.

## Connections

`packages/mcp-server/src/minio-evidence.ts` depends on `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, S3 helpers from `packages/mcp-server/src/minio-s3.ts`, and event building/publishing from `packages/mcp-server/src/minio-evidence-events.ts`. `packages/mcp-server/src/minio-s3.ts` depends only on `node:crypto` in the shown source.

`packages/mcp-server/src/mirror.ts` depends on `packages/mcp-server/src/config.ts` types, `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/notion.ts` has no local imports shown. `packages/mcp-server/src/node-artifact.ts` has no imports shown.

`packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, `node:fs`, `node:fs/promises`, `node:http` types, and local `packages/mcp-server/src/audit-alarm.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/insights/route.ts`, `packages/mcp-server/src/service.ts` types, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/outbox-file.ts` depends on `node:fs` and `node:path`. `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `packages/mcp-server/src/planes/lightrag.ts`.

## Review notes

Check bucket/key validation changes against every `MinioEvidencePair` method, lifecycle/versioning read-back in `ensure`, and SigV4 canonicalization, key encoding, XML tag scanning, and timeout/error mapping in `packages/mcp-server/src/minio-s3.ts`. Check `Mirror` state/label/comment changes for serialization, swarm branching, `ClaimCommentFailed`, Notion `wants` construction, and redaction/capping in failure reasons. Check `packages/mcp-server/src/notion.ts` writable-property and parent-data-source checks before any new property or request path. Check `packages/mcp-server/src/observe.ts` audit ordering, batch correction grouping, known tool/route lists, checkpoint single-flight/restore, and evidence record bounds. Check fencing epoch/lease comparisons, queue expiry/DLQ ordering, outbox rewrite-on-unsaved behaviour, and parity name/source/version matching plus fail-closed cases.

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

- `packages/mcp-server/src/minio-evidence.ts`
- `packages/mcp-server/src/minio-s3.ts`
- `packages/mcp-server/src/mirror.ts`
- `packages/mcp-server/src/node-artifact.ts`
- `packages/mcp-server/src/notion.ts`
- `packages/mcp-server/src/observe.ts`
- `packages/mcp-server/src/orchestration.ts`
- `packages/mcp-server/src/outbox-file.ts`
- `packages/mcp-server/src/parity-gate.ts`
