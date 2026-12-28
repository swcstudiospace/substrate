<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/50)","sourcesHash":"6b0f64613d5124585bc9875d75094cda9f5d237f9275ce6e1077fc7409159d70","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts"]} -->
# packages/mcp-server/src (10/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure routing and classification helpers, shared deadlines, Delta room bridging, desktop automation, diff-risk advice, and a direct ledger note writer.

## Interface

- `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `routeDataClass`, `RECALL_STORES`, `routeRecall`, `skippedForOutage`, `PLACEMENT`, `placementProblem`, `isCloudStore`, and `placeRoute`, with types including `DataClass`, `StoreName`, `Route`, `RecallRoute`, and `PlacedRoute`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`.
- `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`, with types `DbPlane`, `EndpointClass`, `ProxyAllow`, and `CloudSuffixes`.
- `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts` exports `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `defuseMarkup`, `DeltaError`, `DeltaRooms`, and constants for limits, notices, timeouts, and invites. `DeltaRooms` provides `admit`, `open`, `post`, `read`, `typedInRoom`, and `watch`.
- `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread`, implementing the `DeltaRunner` seam from `packages/mcp-server/src/delta-rooms.ts`.
- `packages/mcp-server/src/desktop/actions.ts` exports `EXEC`, `DesktopAction`, `DesktopRunInput`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`.
- `packages/mcp-server/src/desktop/driver.ts` exports `RETAIN_RUNS`, `RETAIN_MS`, `ACTION_TIMEOUT_MS`, `TYPE_MS_PER_CHAR`, `DESKTOP_LOCK_PORT`, `childEnv`, `bufferRunner`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, and `createDesktopDriver`.
- `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts` exports thresholds and window constants, `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, and `adviseStrictness`.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter`, returning a `NoteWriter` whose `emit` normalizes and inserts one event.

## Contracts

- `routeDataClass` returns `TODAY` unchanged when disabled, authoritative, without a candidate, or when the candidate state is not `ok`; otherwise it prepends the candidate and removes its duplicate from the fallback list. `AUTHORITATIVE` in this file is `ledger`, `index`, and `coordination`.
- `routeRecall` asks every store when disabled; otherwise it keeps only `ok` or `degraded`, treats a missing reading as `unknown`, and records other states in `skipped`. `skippedForOutage` is true when any skipped reason is not `unconfigured`.
- `placeRoute` filters the incoming route to non-cloud stores named by `PLACEMENT[dataClass].stores`, falls back to `TODAY` local stores when that leaves none, caps a supplied policy at the ceiling residency and stores, returns `policy-mismatch` for another class, and prepends only cloud stores whose state is `ok`. Writes require residency `cloud-ok`; otherwise the reason is `local-writes`.
- `datasetIdentity` uses `Object.hasOwn` on `DATASET_REPOS` and returns the dataset name when no mapping exists.
- `parseProxyAllow` and `parseCloudSuffixes` throw on malformed entries, naming the environment variable and entry position. `classifyEndpoint` checks Postgres host redirects before loopback, checks cloud suffix/TLS before the proxy allowlist, returns `direct` for an unset target, and throws for `hindsight` or `lightrag` when the URL is null or has no classifiable host and port.
- `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise all races share one timer, rejection is `DeadlineError`, and `clear` clears that timer.
- `DeltaRooms.post` serializes sends per sender inbox, opens a turn, sends, and closes the turn in `finally`. `read` and `typedInRoom` reject incomplete watch output and history gaps; `guarded` downgrades operator instructions from the server account unless `trustServerAccount` is set. `invite` never throws.
- `createDesktopDriver` parses input with `DesktopRunInput`, refuses concurrent runs through an in-process flag and a loopback port claim, requires a local `unix:​//` Docker endpoint, checks click bounds against display geometry, stops when an emitted event is not stored, and clears screenshot images in that case.
- `decodeXwd` accepts only version 7, ZPixmap, TrueColor or DirectColor, 32 or 24 bpp, and non-zero colour masks. `decodePng` accepts only the 8-bit RGB non-interlaced filter-0 form produced by `encodePng`.
- `adviseStrictness` returns `insufficient` below `MIN_SAMPLES`, `strict` only at or above both `STRICT_RATE` and `STRICT_LIFT`, and `relaxed` only at or below `RELAXED_LIFT` with a non-zero baseline.
- `directNoteWriter.emit` throws when append mode is not confirmed and deduplicating ledger use is not allowed; `IngestNotRecorded` from `insertEvent` is treated as stored, other insert errors propagate.

## Connections

- `packages/mcp-server/src/dataplane-router.ts` depends only on types from `packages/mcp-server/src/fabric/status.ts`.
- `packages/mcp-server/src/db-endpoints.ts` and `packages/mcp-server/src/deadline.ts` have no project imports in the shown source. `packages/mcp-server/src/diff-risk.ts` imports `envFlag` and `redact`.
- `packages/mcp-server/src/delta-rooms.ts` imports Node filesystem, OS, and path APIs plus `envFlag`, `guestGraphOwner`, `isSurfaceName`, and `Surface`. Its production runner uses `Bun.spawn`.
- `packages/mcp-server/src/desktop/actions.ts` imports `zod`. `packages/mcp-server/src/desktop/driver.ts` imports Node child-process, crypto, filesystem, network, path, and timer APIs, plus `redact`, shared types, the action builders, and the PNG codec.
- `packages/mcp-server/src/desktop/png.ts` imports only `node:zlib`.
- `packages/mcp-server/src/direct-note-writer.ts` imports `NoteWriter`, `normalizeEvent`, `GreptimeClient`, and `IngestNotRecorded`.

## Review notes

- Check any change to `CANDIDATE`, `PLACEMENT`, or `AUTHORITATIVE` against both `routeDataClass` and `placeRoute`, especially residency narrowing and the always-local last store.
- Check Postgres URL handling for redirect parameters, `ssl`/`tls` overrides, repeated `sslmode`, multi-host authorities, and canonical host forms before changing classification order.
- Check Delta changes against the fake in `packages/mcp-server/src/delta-rooms.test-support.ts`, including sequence handling, `after_id` continuity, entity decoding, typed-message refusal marks, and invite retry timing.
- Check desktop changes for argv construction without a shell, typed-text and key redaction in events, the stored-event stop rule, deadline handling, and lock release in `finally`.
- Check diff-risk changes for first-outcome folding per `ref|gate`, bucket boundaries, and the exact/coarse basis used for `by_gate`.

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

- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataset-identity.ts`
- `packages/mcp-server/src/db-endpoints.ts`
- `packages/mcp-server/src/deadline.ts`
- `packages/mcp-server/src/delta-rooms.test-support.ts`
- `packages/mcp-server/src/delta-rooms.ts`
- `packages/mcp-server/src/desktop/actions.ts`
- `packages/mcp-server/src/desktop/driver.ts`
- `packages/mcp-server/src/desktop/png.ts`
- `packages/mcp-server/src/diff-risk.ts`
- `packages/mcp-server/src/direct-note-writer.ts`
