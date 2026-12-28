<!-- openwiki:v1 {"module":"packages/mcp-server/src (38/49)","sourcesHash":"020eed93be6b98802b7652f2a5b0757f187478c80e445d364110d1169e8e486d","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts"]} -->
# packages/mcp-server/src (38/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements tracker mirroring, observability and audit gating, MinIO evidence storage, orchestration primitives, durable outbox persistence, and parity checks for the MCP server.

## Interface

- `packages/mcp-server/src/minio-evidence.ts`: exports `EVIDENCE_BUCKET`, `ARTEFACT_BUCKET`, `ARTEFACT_EXPIRE_DAYS`, `ARTEFACT_ABORT_DAYS`, `MINIO_DEFAULT_ENDPOINT`, `MINIO_REQUEST_TIMEOUT_MS`, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, `S3Like`, `MinioEvidencePair` (`ensure`, `health`, `put`, `get`, `verify`, `list`, `fromSettings`), and result types `OpResult`, `BucketEnsure`, `EventOutcome`.
- `packages/mcp-server/src/minio-s3.ts`: exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, `xmlEscape`, and S3/fetch types.
- `packages/mcp-server/src/mirror.ts`: exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, `MirrorContext`, `MirrorFailure`, `MirrorSuccess`, `EdgeRelation`, `EdgeOutcome`, `RelationRemoval`. Its methods are `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, `close`, `linearState`, `issueText`, `relateEdges`, `removeEdges`, `describe`.
- `packages/mcp-server/src/node-artifact.ts`: exports `nodeArtifact` plus `ArtifactEvent`, `MirrorStatus`, `NodeArtifact`.
- `packages/mcp-server/src/notion.ts`: exports `NotionClient`, `NotionError`, `NOTION_VERSION`, `NOTION_WRITABLE`, `notionPageId`, `buildProperty`, `PropertyValue`.
- `packages/mcp-server/src/observe.ts`: exports `createObservability`, `Observability`, `normalizeRoute`, `claimOutcome`, `recordClaimWithdrawal`, `toolCallsIn`, `toolLabel`, `auditToolCalls`, `auditRefusal`, `recordToolDispatch`, `measureToolDispatch`, `buildGraphEvidence`, `chainState`, `createTraceExporter`, `MAX_EVIDENCE_RECORDS`, plus re-exported `auditStats` and `renderEvidenceHtml`.
- `packages/mcp-server/src/orchestration.ts`: exports `agentNamespace`, `checkDelegationPermission`, `buildDelegation`, `recordDelegationAudit`, `LeaderFence`, `DelegationQueue`, and delegation/fence/queue types.
- `packages/mcp-server/src/outbox-file.ts`: exports `OutboxFile`, `outboxBackoffMs`, `OutboxFileOptions`, `OutboxFileRead`.
- `packages/mcp-server/src/parity-gate.ts`: exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, `PARITY_THRESHOLD`, `SAMPLE_TOP_K`, and mapping/sample types.

## Contracts

- `packages/mcp-server/src/minio-evidence.ts`: `put`, `get`, `verify`, and `list` reject non-pair buckets and, except `list`, invalid keys before calling S3. `ensure`, `put`, `get`, `verify`, and `list` convert caught errors to `{ ok: false, error }`; `emit` swallows publish errors as `{ seq: null, duplicate: false }`. `verify` returns `ok: true` with `match: false` when hashes differ or no recorded hash exists. `health` maps a successful head to `up`, a false head to `missing`, and a throw to `down`. `parseMinioSettings` rejects non-URL endpoints, non-http(s) endpoints, plaintext http to non-loopback hosts, and empty access/secret keys.
- `packages/mcp-server/src/minio-s3.ts`: `headBucket` returns `false` only for `S3Error` with status 404 and rethrows other errors. Non-2xx responses become `S3Error` with parsed code/message; fetch failures become `S3Error(0, "TransportError", ...)`. Requests use `AbortSignal.timeout(settings.timeoutMs)`, and GET/HEAD send no body.
- `packages/mcp-server/src/mirror.ts`: transition methods return `MirrorFailure[]` rather than throwing through `run`, `swarmOnly`, `relateEdges`, or `removeEdges`; `serialized` chains work per graph/node key. `linearState` returns `null` when Linear is absent or `linearRef` is null, but does not catch `linear.issueState` errors. `issueText` returns `{ ok: false, reason }` for disabled/missing/failed reads. Swarm holders bypass the normal Linear/Notion steps except `swarmOnly`.
- `packages/mcp-server/src/notion.ts`: `updatePage` and `writeShaped` throw `NotionError` before any request if a property is outside `NOTION_WRITABLE`. `writeShaped` skips missing or unshaped properties, returns their descriptions, and PATCHes only when at least one property remains. `taskGraphPage` throws when the page id is unparseable or the parent data source does not match.
- `packages/mcp-server/src/observe.ts`: `auditToolCalls` sorts fail-closed calls first, stops recording further calls as allowed after a denial, and returns denials by stringified call id. `toolLabel` returns `unrecognized` outside `KNOWN_TOOLS`; `normalizeRoute` returns a bounded fallback outside `KNOWN_ROUTES`. Checkpoint writes refuse oversized serializations, write `<​path>.part` then rename, and are single-flight through `checkpointOnce`; `flush` waits for an in-flight write before starting a fresh one.
- `packages/mcp-server/src/orchestration.ts`: `checkDelegationPermission` returns `empty-allowlist` for an empty allowlist and `not-allowed` unless both sessions hold the repo. `LeaderFence.fencedWrite` does not invoke `fn` when `assertFresh` fails. `DelegationQueue.enqueue` throws on duplicate pending ids; `dequeue` moves expired entries to the dead-letter list.
- `packages/mcp-server/src/outbox-file.ts`: `read` returns `null` for missing/unreadable files, deduplicates by key with the last line winning, and counts JSON or type-guard failures as malformed. After a failed save, `durable` is false and `append` rewrites the whole snapshot instead of appending.
- `packages/mcp-server/src/parity-gate.ts`: `checkRecordMapping` fails closed for truncated listings and empty record sets before comparing fields. `runSample` counts unanswered queries as misses and passes only when there is at least one query and `rate >= threshold`.

## Connections

- `packages/mcp-server/src/minio-evidence.ts` depends on `packages/mcp-server/src/repo-scope.ts` types, `packages/mcp-server/src/minio-s3.ts`, and `packages/mcp-server/src/minio-evidence-events.ts`.
- `packages/mcp-server/src/minio-s3.ts` depends only on `node:crypto` in the shown source.
- `packages/mcp-server/src/mirror.ts` depends on `packages/mcp-server/src/config.ts` types, `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, `@​substrate/evidence`, Node `fs`/`http` types, and local config, metrics-history, redact, insights route, service, and types modules.
- `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/repo-allowlist.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/outbox-file.ts` depends on Node `fs` and `path`.
- `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `packages/mcp-server/src/planes/lightrag.ts`.
- `packages/mcp-server/src/node-artifact.ts` has no imports in the shown source.

## Review notes

- Check bucket/key validation stays before every S3 call in `packages/mcp-server/src/minio-evidence.ts`, especially `list`, which skips key validation.
- Check `packages/mcp-server/src/minio-s3.ts` header parsing: `metaFromHeaders` extracts `x-amz-meta-*` only when `headers.forEach` exists.
- Check `packages/mcp-server/src/mirror.ts` serialization cleanup, swarm branching, and the `ClaimCommentFailed` path that still reports Linear success to Notion.
- Check `packages/mcp-server/src/observe.ts` audit ordering, denial handling, checkpoint single-flight, and route/tool allowlists when tools or routes are added.
- Check `packages/mcp-server/src/notion.ts` writable-property and data-source parent checks before any new write path.
- Check `packages/mcp-server/src/outbox-file.ts` failure transitions: `unsaved` must force rewrite, and `read` returning `null` must not be treated as empty.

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
