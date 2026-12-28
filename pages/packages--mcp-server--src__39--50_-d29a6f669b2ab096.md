<!-- openwiki:v1 {"module":"packages/mcp-server/src (39/50)","sourcesHash":"020eed93be6b98802b7652f2a5b0757f187478c80e445d364110d1169e8e486d","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/minio-evidence.ts","packages/mcp-server/src/minio-s3.ts","packages/mcp-server/src/mirror.ts","packages/mcp-server/src/node-artifact.ts","packages/mcp-server/src/notion.ts","packages/mcp-server/src/observe.ts","packages/mcp-server/src/orchestration.ts","packages/mcp-server/src/outbox-file.ts","packages/mcp-server/src/parity-gate.ts"]} -->
# packages/mcp-server/src (39/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides object-store evidence handling, tracker mirroring, observability/audit plumbing, orchestration primitives, durable outbox persistence, and parity checks for the MCP server.

## Interface

- `packages/mcp-server/src/minio-evidence.ts` exports `EVIDENCE_BUCKET`, `ARTEFACT_BUCKET`, expiry constants, `parseMinioSettings`, `isPairBucket`, `isValidObjectKey`, `MinioEvidencePair`, and result types. `MinioEvidencePair.fromSettings` constructs the pair with a `MinioS3Client`; its methods are `ensure`, `health`, `put`, `get`, `verify`, and `list`.
- `packages/mcp-server/src/minio-s3.ts` exports `MinioS3Client`, `S3Error`, `signRequest`, `encodeKey`, `parseListObjects`, `parseErrorCode`, `buildArtefactLifecycleXml`, `buildVersioningXml`, `sha256Hex`, and `xmlEscape`. `MinioEvidencePair` calls it through the `S3Like` interface defined in `packages/mcp-server/src/minio-evidence.ts`.
- `packages/mcp-server/src/mirror.ts` exports `Mirror`, `createMirror`, `transitionComment`, `edgeSides`, and context/outcome types. Its transition methods are `claim`, `steal`, `release`, `expire`, `force`, `review`, `done`, and `close`, plus `linearState`, `issueText`, `relateEdges`, and `removeEdges`.
- `packages/mcp-server/src/node-artifact.ts` exports `nodeArtifact`, which projects verified-chain events for one node into claim, Linear, Notion, and DoD arrays.
- `packages/mcp-server/src/notion.ts` exports `NotionClient`, `NotionError`, `NOTION_WRITABLE`, `notionPageId`, and `buildProperty`; `packages/mcp-server/src/mirror.ts` calls `NotionClient.writeShaped` and `notionPageId`.
- `packages/mcp-server/src/observe.ts` exports `createObservability`, `toolCallsIn`, `auditToolCalls`, `auditRefusal`, `recordToolDispatch`, `measureToolDispatch`, `buildGraphEvidence`, `normalizeRoute`, `claimOutcome`, `toolLabel`, and related types.
- `packages/mcp-server/src/orchestration.ts` exports `buildDelegation`, `checkDelegationPermission`, `recordDelegationAudit`, `LeaderFence`, and `DelegationQueue`.
- `packages/mcp-server/src/outbox-file.ts` exports `OutboxFile` and `outboxBackoffMs`.
- `packages/mcp-server/src/parity-gate.ts` exports `checkRecordMapping`, `manifestRecords`, `flattenedNameMatches`, `citationMatches`, `runSample`, `FROZEN_SAMPLE`, and thresholds.

## Contracts

- `MinioEvidencePair.put/get/verify/list` reject non-pair buckets and invalid keys before calling S3, and return `OpResult` failures instead of throwing for S3 errors; event-publishing errors in `emit` are swallowed into `{seq: null, duplicate: false}`. `verify` returns `ok: true` with `match: false` when hashes differ or no recorded hash exists.
- `MinioS3Client.request` throws `S3Error` for transport failures and non-2xx responses; `headBucket` returns `false` only for status 404 and rethrows other errors. `parseMinioSettings` returns `ok: false` for a non-URL endpoint, non-http(s) protocol, plaintext http on a non-loopback host, or empty credentials.
- `Mirror` transition methods return `MirrorFailure[]` and route same-node calls through a per-`graphId/nodeId` promise chain in `serialized`. `linearState` differs: it returns `null` when Linear is absent or no reference exists, and otherwise lets `LinearClient.issueState` throw. `swarmOnly` writes only a comment for swarm holders in the transitions that check `isSwarmSurface`.
- `NotionClient.updatePage` and `writeShaped` throw `NotionError` before any request when a property is outside `NOTION_WRITABLE`, and `taskGraphPage` throws when the page parent is not the configured data source. `writeShaped` still sends writable, shapable properties and returns descriptions for skipped ones.
- `auditToolCalls` sorts fail-closed calls first, records denials by call id, skips recording later calls as allowed once a denial exists, and appends per-graph `batchNotDispatched` corrections for already-recorded calls. `auditRefusal` maps every element of a refused body to a JSON-RPC error.
- `DelegationQueue.enqueue` throws on a duplicate pending id; `dequeue` moves expired entries to the dead-letter list. `LeaderFence.fencedWrite` does not invoke its callback when `assertFresh` fails.
- `OutboxFile.read` returns `null` for a missing or unreadable file, skips malformed lines, and keeps the last line per key. A failed `append`/`rewrite` sets `durable` to false until a later save succeeds.
- `checkRecordMapping` fails closed on a truncated listing or zero records. `runSample` fails when there are no queries or the pass rate is below the threshold.

## Connections

- `packages/mcp-server/src/minio-evidence.ts` depends on `packages/mcp-server/src/minio-s3.ts` for transport and hashing, and on `packages/mcp-server/src/minio-evidence-events.ts` via `buildMinioEvent`/`MinioEventPublisher`.
- `packages/mcp-server/src/mirror.ts` depends on `packages/mcp-server/src/linear.ts`, `packages/mcp-server/src/notion.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/types.ts`, and a type-only import from `packages/mcp-server/src/config.ts`.
- `packages/mcp-server/src/observe.ts` depends on `@​substrate/audit`, `@​substrate/observability`, and `@​substrate/evidence`, plus local config, redaction, metrics-history, insights routing, service, and type modules.
- `packages/mcp-server/src/orchestration.ts` depends on `packages/mcp-server/src/handoff.ts`, `packages/mcp-server/src/lease.ts`, and `packages/mcp-server/src/repo-allowlist.ts`.
- `packages/mcp-server/src/parity-gate.ts` depends on `@​substrate/corpus` and `packages/mcp-server/src/planes/lightrag.ts`.

## Review notes

- Check bucket/key validation and `OpResult` handling together in `packages/mcp-server/src/minio-evidence.ts`; changes to `S3Like` must be matched in `packages/mcp-server/src/minio-s3.ts`.
- In `packages/mcp-server/src/mirror.ts`, verify serialization, swarm branching, and the `ClaimCommentFailed` path still report Linear and Notion outcomes separately; check `linearState` callers handle throws.
- In `packages/mcp-server/src/observe.ts`, re-check audit ordering, batch refusal, bounded `toolLabel`/`normalizeRoute` values, and checkpoint single-flight behaviour after any change.
- In `packages/mcp-server/src/notion.ts`, keep the writable-property check before requests and the data-source parent check on both read and write paths.
- In `packages/mcp-server/src/outbox-file.ts` and `packages/mcp-server/src/parity-gate.ts`, preserve fail-closed and non-throwing failure reporting unless callers are updated accordingly.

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
