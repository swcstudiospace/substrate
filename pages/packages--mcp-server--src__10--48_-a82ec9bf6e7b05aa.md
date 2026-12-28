<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/48)","sourcesHash":"9f821892342e316ae05ad8f56a0315ada408219f1f5fec11b91b91831cee0257","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts"]} -->
# packages/mcp-server/src (10/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides data-plane routing, endpoint classification, shared deadlines, Delta room access, desktop automation, diff-risk advice, dataset identity, and direct ledger notes for the MCP server.

## Interface

- `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `PLACEMENT`, `RECALL_STORES`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, `placeRoute`, and related types. No caller outside this file is shown.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`.
- `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, `hasEndpointTarget`, and the `DbPlane`, `EndpointClass`, `ProxyAllow`, and `CloudSuffixes` types.
- `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts` exports `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `DeltaError`, `DeltaRooms`, `defuseMarkup`, room constants, and runner, message, and configuration types. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread` for tests.
- `packages/mcp-server/src/desktop/actions.ts` exports `EXEC`, `DesktopAction`, `DesktopRunInput`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and argv builders for click, type, key, screenshot, title, geometry, and docker-context actions. `packages/mcp-server/src/desktop/driver.ts` exports `childEnv`, `bufferRunner`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, `createDesktopDriver`, retention and timeout constants, and driver types. `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`. The driver is the shown caller of the action and PNG functions.
- `packages/mcp-server/src/diff-risk.ts` exports `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, risk constants, and shape, observation, and advice types.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter`, which returns a `NoteWriter` from `./cross-layer-reconcile.ts`.

## Contracts

- `routeDataClass` returns `TODAY` unchanged when disabled, authoritative, without a candidate, or when the candidate state is not `ok`; on `ok` it prepends the candidate and removes its duplicate from the fallback list. `routeRecall` includes only `ok` and `degraded` stores when enabled, treats a missing state as `unknown`, and returns every store and no skips when disabled. `skippedForOutage` is true when any skip reason is not `unconfigured`.
- `placeRoute` deduplicates and filters the incoming route to non-cloud stores allowed by `PLACEMENT[dataClass]`, falling back to non-cloud `TODAY` stores when empty. A policy for another class returns `policy-mismatch`; effective residency is the stricter of caller policy and ceiling. Cloud stores are prepended only from the policy ∩ ceiling, only in state `ok`, and writes require effective `cloud-ok`.
- `placementProblem` returns a string for authoritative classes not `local-only` and for `local-only` policies naming a cloud store, otherwise `null`.
- `datasetIdentity` uses `Object.hasOwn(DATASET_REPOS, dataset)` and returns the mapped value or the input name.
- `parseProxyAllow` and `parseCloudSuffixes` return empty results for undefined or blank input and throw an error naming the variable and entry position for an invalid entry. `classifyEndpoint` checks loopback before cloud and proxy, skips the loopback shortcut for Postgres host redirects, returns `cloud-tls` only for a cloud-suffix host requiring TLS, throws for `hindsight`/`lightrag` when the URL is null or has no classifiable target, and otherwise returns `direct` for unset, unparseable, or unmatched targets. `hasEndpointTarget` requires a parseable URL with non-empty host and port.
- `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged and a no-op `clear`; otherwise `race` races reads against one timer that rejects with `DeadlineError`, and `clear` clears that timer.
- `parseDeltaRoomsConfig` enables rooms, trust, and watch only for trimmed, lowercased `on`; invitees are filtered by the shown email regex, with the rejected count recorded. `trustedExecutable` returns `distrust` for non-absolute, missing, directory, wrongly owned, or group/other-writable paths, with the sticky-directory exception in code. The runner returns code 126 for a distrusted CLI, 124 for timeout or excess output, and 0 for a caller-stopped stream.
- `DeltaRooms.admit` allows 20 distinct graph IDs per surface per rolling hour. `post` serializes per sender inbox, opens a turn, sends, and closes the turn in `finally`. `read` and `typedInRoom` throw `delta-protocol` when no `live` marker arrives and `delta-history-gap` when `follows` reports a gap. `guarded` sets `instruction: false` on server-account or unreadable-account instructions unless trust is on.
- Desktop inputs are strict Zod objects: 1–50 actions, run timeout 1–120 seconds defaulting to 30, click coordinates non-negative integers, type text 1–2000 characters matching the shown control-character regex, and keys matching the chord grammar. `boundsRefusal` rejects clicks at or beyond the read geometry. The driver keeps one module-level active run, claims loopback port 45931, refuses non-`unix:​//` docker endpoints, stops before unstarted actions at the deadline, clears images and stops when an emitted event is not stored, and `prune` keeps the current run plus at most 200 runs younger than 7 days.
- `decodeXwd` rejects short, non-version-7, non-ZPixmap, non-32/24-bpp, wrong visual class, bad byte order, inconsistent header, truncated, or zero-mask input. `encodePng` rejects an RGB buffer of the wrong length; `decodePng` rejects bad signature, non-8-bit/non-RGB/interlaced IHDR, size mismatch, and non-zero row filters.
- `parseFiles` requires 1–500 files with paths up to 300 characters and integer line counts from 0 to 10,000,000. `foldObservations` keeps the first row per `ref|gate` and skips rows missing the required fields. `adviseStrictness` returns `insufficient` below 8 exact or coarse samples, `strict` at rate ≥ 0.3 and lift ≥ 1.5, `relaxed` at lift ≤ 0.5 with a positive baseline, else `normal`.
- `directNoteWriter.emit` normalizes the event, throws when append mode is not confirmed true and deduplicating appends are not allowed, calls `insertEvent`, swallows only `IngestNotRecorded`, and returns `{ stored: true, event: { id } }`.

## Connections

- `packages/mcp-server/src/dataplane-router.ts` imports types from `packages/mcp-server/src/fabric/status.ts`.
- `packages/mcp-server/src/delta-rooms.ts` imports `node:fs`, `node:os`, `node:path`, `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, `isSurfaceName` from `packages/mcp-server/src/repo-scope.ts`, and `Surface` from `packages/mcp-server/src/types.ts`; it executes the Delta CLI through the injected `DeltaRunner`.
- `packages/mcp-server/src/desktop/actions.ts` imports `zod`. `packages/mcp-server/src/desktop/driver.ts` imports Node `child_process`, `crypto`, `fs`, `net`, `path`, and `timers/promises`, plus `redact` from `packages/mcp-server/src/redact.ts` and types from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/desktop/png.ts` imports `node:zlib`.
- `packages/mcp-server/src/diff-risk.ts` imports `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/direct-note-writer.ts` imports `NoteWriter` from `packages/mcp-server/src/cross-layer-reconcile.ts`, `normalizeEvent` from `packages/mcp-server/src/event.ts`, and `GreptimeClient` and `IngestNotRecorded` from `packages/mcp-server/src/greptime.ts`.

## Review notes

- Check any change to `TODAY`, `CANDIDATE`, `AUTHORITATIVE`, `PLACEMENT`, route ordering, deduplication, or the `ok`/`degraded` gates in the dataplane router, because callers receive the returned order and reasons directly.
- Check endpoint-classification order, Postgres redirect and TLS-override handling, suffix matching, and the `hindsight`/`lightrag` throw paths together; reordering them changes returned classes.
- Check Delta changes against `trustedExecutable`, output and timeout caps, per-sender serialization, history-gap handling, typed-message fields, and the server-account guard. Check `packages/mcp-server/src/delta-rooms.test-support.ts` whenever CLI argument or JSON shapes change.
- Check desktop changes for argv construction, the `childEnv` allowlist, lock behaviour, event payload fields produced by `keyFields`, and the not-stored stop. Check PNG changes against both the XWD field offsets and the filter-0-only decode contract.
- Check diff-risk bucket boundaries, first-observation folding, and the sample, rate, and lift thresholds as one unit; check `directNoteWriter` for any change to append-mode refusal or the `IngestNotRecorded` catch.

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
