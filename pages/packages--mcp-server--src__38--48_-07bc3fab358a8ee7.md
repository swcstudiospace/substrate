<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/48)","sourcesHash":"6f2ba1b513d3fe90255f95136927d9b59359765b02265b5696d9ceaaa0967569","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts"]} -->
# packages/mcp-server/src (38/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides MinIO evidence storage, Linear/Notion mirroring, observability and audit adaptation, delegation/fencing, durable outbox persistence, and read-only parity and node-artifact views.

## Interface

- `packages/mcp-server/src/minio-evidence.ts` exports `EVIDENCE_BUCKET`, `ARTEFACT_BUCKET`, `ARTEFACT_EXPIRE_DAYS`, `ARTEFACT_ABORT_DAYS`, `MINIO_DEFAULT_ENDPOINT`, `MINIO_REQUEST_TIMEOUT_MS`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, types `MinioSettings`, `S3Like`, `EventOutcome`, `BucketEnsure`, `OpResult`, `MinioPairDeps`, and `MinioEvidencePair` with `fromSettings`, `ensure`, `health`, `put`, `get`, `verify`, `list`.
- `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `S3ObjectMeta`, `S3ListedObject`, `FetchFn`, `FetchResponseLike`, `SignRequestInput`, `S3Settings`, `encodeKey`, `signRequest`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, `xmlEscape`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, types `MirrorOp`, `MirrorSuccess`, `MirrorContext`, `MirrorFailure`, `EdgeRelation`, `EdgeOutcome`, `RelationRemoval`. `Mirror` exposes `describe`, `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, `removeEdges`.
- `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact` and types `ArtifactEvent`, `MirrorStatus`, `NodeArtifact`.
- `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `NOTION_VERSION`, `NOTION_API_URL`, `NOTION_WRITABLE`, `notionPageId`, `buildProperty`, `PropertyValue`.
- `packages/mcp-server/src/observe.ts` exports `SUBSTRATE_VERSION`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `createObservability`, `createTraceExporter`, `toolCallsIn`, `auditToolCalls`, `auditRefusal`, `toolLabel`, `recordToolDispatch`, `measureToolDispatch`, `traceparentOf`, `startRequestSpan`, `buildGraphEvidence`, `chainState`, `MAX_EVIDENCE_RECORDS`, plus `Observability`, `SloHistory`, `CheckpointWrite`, `CheckpointFiles`, `McpToolCall`, `AuditOutcome`, `ToolDispatchSample`; it re-exports `auditStats` and `renderEvidenceHtml`.
- `packages/mcp-server/src/orchestration.ts` exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, `DelegationQueue`, and types `DelegationInput`, `Delegation`, `DelegationAuditEntry`, `DelegationAuditPort`, `FenceToken`, `FenceDenial`, `FenceAcquired`, `FenceResult`, `QueueTask`, `QueueEntry`, `DeadLetter`.
- `packages/mcp-server/src/outbox-file.ts` exports `OutboxFile`, `outboxBackoffMs`, `OutboxFileOptions`, `OutboxFileRead`.
- `packages/mcp-server/src/parity-gate.ts` exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, and types `ManifestRecord`, `PlaneDocument`, `MappingMismatch`, `RecordMappingResult`, `SampleQuery`, `SampleQueryOutcome`, `SampleQueryResult`, `SampleResult`.

## Contracts

`parseMinioSettings` in `packages/mcp-server/src/minio-evidence.ts` rejects a non-URL endpoint, a non-http(s) endpoint, plaintext http to a non-loopback host, and missing `MINIO_ACCESS_KEY` or `MINIO_SECRET_KEY`; on success it fixes `region` to `us-east-1` and `timeoutMs` to `MINIO_REQUEST_TIMEOUT_MS`. `MinioEvidencePair.put`, `get`, `verify`, and `list` return `{ok:false}` for a bucket outside `EVIDENCE_BUCKET`/`ARTEFACT_BUCKET` and, except `list`, for a key failing `isValidObjectKey`. Those methods and `ensure` convert S3 exceptions to `{ok:false,error}` via `describeError`; the private `emit` converts publisher exceptions to `{seq:null,duplicate:false}`. `verify` returns `ok:true` with `match:false` when the recorded metadata hash is absent or differs, and also requires any supplied `expected` bytes to hash equally. `health` maps a thrown head-bucket call to `down` and a false result to `missing`.

`MinioS3Client` in `packages/mcp-server/src/minio-s3.ts` throws `S3Error` for transport failures and non-2xx responses; `headBucket` returns false only for status 404 and rethrows otherwise. `signRequest` builds the SigV4 canonical request from lowercased trimmed headers, sorted signed-header names and sorted encoded query pairs, and hashes the body. Requests use `AbortSignal.timeout(settings.timeoutMs)` and omit `body` for GET and HEAD.

`Mirror` methods in `packages/mcp-server/src/mirror.ts` serialize work per `graphId/nodeId` through the `chains` map, deleting the tail entry only if it is still current. `run` catches Linear failures into `MirrorFailure[]`, except that a `ClaimCommentFailed` keeps `linearOk:true` and the carried state name while adding a comment failure. `notionStep` returns a failure string instead of throwing. `linearState` has no catch and propagates a failed `issueState` read; `issueText` returns `{ok:false,reason}` with the reason passed through `redact` and capped by `reasonOf`. `relateEdges` and `removeEdges` process edges independently, emitting `skipped`, `existing`/`kept`, `created`/`removed`, or `failed` per edge. `transitionComment` is the exact string used for comment deduplication by inclusion in `issue.comments`.

`NotionClient` in `packages/mcp-server/src/notion.ts` throws `NotionError` before any request when a property is outside `NOTION_WRITABLE`, and `taskGraphPage` throws when the page id cannot be extracted or the page parent data source, compared undashed and lowercased, differs from the configured one. `writeShaped` skips properties with missing or unwritable types, returns one description per skip, and sends a PATCH only when at least one property shaped. `buildProperty` returns null for unsupported types and for clearing a `status`.

`nodeArtifact` in `packages/mcp-server/src/node-artifact.ts` only includes events whose `node_id` equals the argument; it classifies payload actions into lease decisions, `mirror`, and `dod`, maps non-`ok` mirror status to `failed`, and maps DoD to `approved`, `refused`, or `warning`. Ordering sorts by `ts`, then orders equal-timestamp groups by `prev`/`hash` links, falling back to ledger order on a cycle or broken link.

`auditToolCalls` in `packages/mcp-server/src/observe.ts` sorts fail-closed calls before fail-open calls, stops recording further calls as allowed once a denial exists, and on `AuditUnavailableError` records the denial, writes to stderr, and appends per-graph `batchNotDispatched` corrections for already-recorded calls. `toolLabel` and `normalizeRoute` return bounded fallbacks (`unrecognized`, `[redacted]`) for values outside their known sets. `createObservability` restores checkpoint state before constructing instruments, single-flights plane-gauge refreshes and checkpoint writes, and `flush` waits for an in-flight checkpoint before starting a fresh one. `writeCheckpoint` refuses to write bytes over `MAX_CHECKPOINT_BYTES` and writes via `<​path>.part` then rename. `recordClaimWithdrawal` catches audit append failure, records `written:false`, and writes to stderr.

`checkDelegationPermission` in `packages/mcp-server/src/orchestration.ts` returns `empty-allowlist` for an empty allowlist and `not-allowed` unless both sessions hold the repo. `LeaderFence.acquire` and `renew` mutate the in-process `leases` map only on granted decisions; `assertFresh` requires matching surface, session, epoch, and lease id; `fencedWrite` does not invoke the function when `assertFresh` fails. `DelegationQueue.enqueue` throws on duplicate pending id; `dequeue` removes all pending entries, moving expired ones to the dead-letter list; `fail` moves one pending entry or returns false.

`OutboxFile` in `packages/mcp-server/src/outbox-file.ts` returns null from `read` for a missing or unreadable file, keeps the last line per key, and counts malformed lines. `append` rewrites the whole snapshot when `unsaved` is already true; `rewrite` writes `<​path>.<​pid>.tmp` then renames. A failed save sets the durable flag false until a later save succeeds, reports each `action:code` once, and invokes `onUnsaved` only on the first failure after a good state.

`checkRecordMapping` in `packages/mcp-server/src/parity-gate.ts` returns `ok:false` with no mismatches for a truncated listing or an empty record set; otherwise it emits per-record and per-document mismatches and passes only when the list is empty. `runSample` counts a non-answering query as a miss with its reason and passes only when at least one query ran and the rate meets the threshold.

## Connections

`packages/mcp-server/src/minio-evidence.ts` depends on `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`, on `MinioS3Client`, `S3Error`, `buildArtefactLifecycleXml`, and `sha256Hex` from `packages/mcp-server/src/minio-s3.ts`, and on `buildMinioEvent` and `MinioEventPublisher` from `packages/mcp-server/src/minio-evidence-events.ts`. `MinioEvidencePair.fromSettings` constructs `MinioS3Client` from the parsed settings and uses `settings.accessKey` as the event principal.

`packages/mcp-server/src/minio-s3.ts` uses only `node:crypto` (`createHash`, `createHmac`) plus the global `fetch` unless a `FetchFn` is injected.

`packages/mcp-server/src/mirror.ts` imports types and `LinearClient` helpers from `packages/mcp-server/src/linear.ts`, `NotionClient`, `notionPageId`, and `PropertyValue` from `packages/mcp-server/src/notion.ts`, `redact` from `packages/mcp-server/src/redact.ts`, type-only `SubstrateConfig` from `packages/mcp-server/src/config.ts`, and surface/graph types from `packages/mcp-server/src/types.ts`. `createMirror` constructs each client only when the corresponding config API key is set.

`packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/audit-alarm.ts`, `packages/mcp-server/src/metrics-history.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/insights/route.ts`, `packages/mcp-server/src/service.ts` types, and `packages/mcp-server/src/types.ts`. Its observer forwards service samples into instruments, the tracer, the capacity ring, and the audit log.

`packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`; it performs no I/O itself apart from awaiting the injected `DelegationAuditPort` and the function passed to `fencedWrite`.

`packages/mcp-server/src/outbox-file.ts` uses `node:fs` synchronous calls and `node:path`. `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `documentName` from `packages/mcp-server/src/planes/lightrag.ts`, and performs no I/O; the query function is injected into `runSample`.

## Review notes

Check any change to the bucket gate or key check in `packages/mcp-server/src/minio-evidence.ts` for a path that reaches `S3Like` without both checks, and check `ensure` ordering because buckets are recorded into the result as each step completes while a later failure returns only an error. In `packages/mcp-server/src/minio-s3.ts`, verify canonical path/query construction together: `request` signs `path` and builds the URL from the raw endpoint plus that path, and `encodeKey` encodes per segment while preserving slashes.

In `packages/mcp-server/src/mirror.ts`, check that new ops go through `serialized`, that swarm handling still returns before state/label/Notion writes, and that state-name resolution for Notion comes only from a Linear step that set a state. Check `ClaimCommentFailed` handling when touching `claimLinear` or `run`, since Notion output depends on it.

In `packages/mcp-server/src/notion.ts`, check both `updatePage` and `writeShaped` keep the writable-property refusal before `taskGraphPage`, and that any new `buildProperty` type is reachable only for names in `NOTION_WRITABLE`. In `packages/mcp-server/src/observe.ts`, check fail-closed ordering, the `PRIVATE_LIVE_TARGET_TOOLS` session omission, per-graph correction grouping, and that checkpoint single-flight is not bypassed by a direct `writeCheckpoint` call.

In `packages/mcp-server/src/orchestration.ts`, check epoch and lease-id comparison on every fence path, including the renewed token built in `renew`. In `packages/mcp-server/src/outbox-file.ts`, check append-after-failed-save behaviour and that `read` returning null stays distinct from an empty queue. In `packages/mcp-server/src/parity-gate.ts`, check suffix matches require a `/` boundary, flattened names stay `unverifiable-name`, and empty or truncated inputs still fail closed.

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
