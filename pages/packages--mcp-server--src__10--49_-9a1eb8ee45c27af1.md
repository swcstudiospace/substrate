<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/49)","sourcesHash":"6b0f64613d5124585bc9875d75094cda9f5d237f9275ce6e1077fc7409159d70","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts"]} -->
# packages/mcp-server/src (10/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure routing, classification, and encoding helpers plus bounded executors for Delta rooms, desktop actions, diff-risk advice, and direct ledger notes.

## Interface

- `packages/mcp-server/src/dataplane-router.ts`: exports `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `PLACEMENT`, `RECALL_STORES`; functions `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, and `placeRoute`; types including `DataClass`, `StoreName`, `Route`, `RecallRoute`, `PlacementPolicy`, and `PlacedRoute`.
- `packages/mcp-server/src/dataset-identity.ts`: exports `DATASET_REPOS` and `datasetIdentity`, which returns the mapped repository or the input name.
- `packages/mcp-server/src/db-endpoints.ts`: exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`; types `DbPlane`, `EndpointClass`, `ProxyAllow`, and `CloudSuffixes`.
- `packages/mcp-server/src/deadline.ts`: exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts`: exports config parsing (`parseDeltaRoomsMode`, `parseDeltaRoomsConfig`), `trustedExecutable`, `createDeltaRunner`, `defuseMarkup`, `DeltaError`, `DeltaRooms`, and room/message/config types and limits. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread` for tests.
- `packages/mcp-server/src/desktop/actions.ts`: exports Zod schemas `DesktopAction` and `DesktopRunInput`, `EXEC`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and fixed-argv builders `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`.
- `packages/mcp-server/src/desktop/driver.ts`: exports `childEnv`, `bufferRunner`, `DesktopBusy`, `DESKTOP_LOCK_PORT`, `serveIdentity`, `prune`, `keyFields`, `createDesktopDriver`, and run/result/emit types. `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts`: exports constants including `MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, and `RELAXED_LIFT`; functions `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, and `adviseStrictness`.
- `packages/mcp-server/src/direct-note-writer.ts`: exports `directNoteWriter`, returning a `NoteWriter` whose `emit` normalizes and inserts one event.

## Contracts

- `routeDataClass` returns `TODAY` unchanged when disabled, authoritative, without a candidate, or when the candidate state is not `ok`; otherwise it prepends the candidate and removes duplicates. Authoritative classes are `ledger`, `index`, and `coordination`. `routeRecall` skips missing states as `unknown`, includes `ok` and `degraded`, and returns all stores when disabled. `skippedForOutage` is true when any skipped reason is not `unconfigured`.
- `placeRoute` intersects the incoming route with the `PLACEMENT` ceiling, drops cloud stores from the local list, falls back to local `TODAY` stores when empty, caps residency at the ceiling, rejects a policy for another class as `policy-mismatch`, and prepends only cloud stores in state `ok`. Writes require residency `cloud-ok`. `placementProblem` reports authoritative non-local policies and local-only policies naming cloud stores.
- `parseProxyAllow` and `parseCloudSuffixes` throw errors naming the variable and entry index for invalid entries. `classifyEndpoint` checks loopback before proxy, cloud suffixes before proxy, and returns `direct` for unset/unparseable targets except `hindsight`/`lightrag`, which throw for null or targetless URLs. Postgres host redirects suppress the loopback shortcut and TLS credit.
- `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise it races reads against one timer, rejects with `DeadlineError`, and does not cancel the underlying promise. `clear` clears the timer.
- `DeltaRooms` caches thread creation promises, serializes sends per sender inbox, opens and closes a turn around each send, refuses histories with gaps or without `live`, separates agent and typed-message limits, deduplicates concurrent `typedInRoom` reads, and downgrades `instruction` for the server account unless trusted. `createDeltaRunner` rechecks `trustedExecutable` before each spawn and returns code `124` on timeout/output overflow, `126` when distrusted.
- Desktop actions are strict Zod objects with bounded counts, coordinates, text, and key grammar; `boundsRefusal` rejects clicks outside geometry. The driver refuses a second in-process run, claims loopback port `45931`, refuses non-`unix:​//` docker endpoints, stops after an unstored event and clears images, and records typed text only as length and SHA-256.
- `decodeXwd` accepts only version 7, ZPixmap, 24/32 bpp, TrueColor/DirectColor; `decodePng` accepts only 8-bit RGB non-interlaced PNGs with filter 0 rows. `adviseStrictness` returns `insufficient` below 8 exact/coarse samples, `strict` only at rate ≥0.3 and lift ≥1.5, and `relaxed` only at lift ≤0.5 with a nonzero baseline. `directNoteWriter.emit` refuses unconfirmed append mode unless allowed, and treats `IngestNotRecorded` as stored.

## Connections

- `dataplane-router.ts` depends only on types from `packages/mcp-server/src/fabric/status.ts`. `dataset-identity.ts` has no imports shown.
- `db-endpoints.ts` uses the global `URL` parser and no local imports shown. `deadline.ts` has no local imports shown.
- `delta-rooms.ts` imports `envFlag` from `packages/mcp-server/src/env-flag.ts`, `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, `isSurfaceName` from `packages/mcp-server/src/repo-scope.ts`, `Surface` from `packages/mcp-server/src/types.ts`, and Node `fs`/`os`/`path`; the test support imports runner types from `delta-rooms.ts`.
- `desktop/driver.ts` imports action builders from `packages/mcp-server/src/desktop/actions.ts`, `decodeXwd`/`encodePng` from `packages/mcp-server/src/desktop/png.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and Node process/fs/net/crypto modules. `png.ts` uses `node:zlib` only.
- `diff-risk.ts` imports `envFlag` and `redact`. `direct-note-writer.ts` imports `NoteWriter` from `packages/mcp-server/src/cross-layer-reconcile.ts`, `normalizeEvent` from `packages/mcp-server/src/event.ts`, and `GreptimeClient`/`IngestNotRecorded` from `packages/mcp-server/src/greptime.ts`.

## Review notes

- Check that any new data class, store, candidate, or placement entry updates `TODAY`, `PLACEMENT`, and authoritative handling together, and that `placeRoute` still guarantees a non-empty local tail and ceiling narrowing.
- Check endpoint changes against multi-host, redirect, `ssl`/`tls` override, and suffix-boundary cases; precedence order in `classifyEndpoint` is load-bearing.
- Check Delta parsing against `after_id` gaps, typed-message shape, server-account withholding, invite retry state, and runner output/timeout limits.
- Check desktop changes for argv construction without shell input, event redaction via `keyFields`, busy/lock release in `finally`, and retention in `prune`.
- Check diff-risk thresholds, first-outcome folding, and input bounds; check `directNoteWriter` append-mode and `IngestNotRecorded` handling before changing emit semantics.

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
