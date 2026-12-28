<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/50)","sourcesHash":"0b1732e34f5358ef2d699cc5ca3c387d5466a1bb1f0d8c4a6029efe0fc747582","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/cross-repo-store.ts","packages/mcp-server/src/cross-resource-run.ts","packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts"]} -->
# packages/mcp-server/src (10/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides persistence, routing, classification, and operator tooling for cross-repository operations, data planes, Delta rooms, desktop automation, consistency checks, and diff-risk advice.

## Interface

- `packages/mcp-server/src/cross-repo-store.ts` exports `PgCrossRepoStore`, implementing `CrossRepoStore` with `create`, `load`, `moveStep`, and `setStatus`.
- `packages/mcp-server/src/cross-resource-run.ts` exports `parseConsistencyArgs`, `cursorFilePorts`, `openStores`, `runConsistency`, `PARITY_SAMPLE_DEFAULT`, `PARITY_SAMPLE_MAX`, and the `BackfillRequest`, `ConsistencyArgs`, and `ConsistencyStores` types; its `main` runs only under `import.meta.main`.
- `packages/mcp-server/src/dataplane-router.ts` exports `DATA_CLASSES`, `CLOUD_STORES`, `TODAY`, `PLACEMENT`, `RECALL_STORES`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, and `placeRoute`.
- `packages/mcp-server/src/dataset-identity.ts` exports `DATASET_REPOS` and `datasetIdentity`; `packages/mcp-server/src/deadline.ts` exports `DeadlineError` and `sharedDeadline`.
- `packages/mcp-server/src/db-endpoints.ts` exports `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`.
- `packages/mcp-server/src/delta-rooms.ts` exports configuration parsers, constants, `trustedExecutable`, `createDeltaRunner`, `DeltaError`, `defuseMarkup`, and `DeltaRooms` with `admit`, `open`, `post`, `read`, `typedInRoom`, and `watch`; `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`.
- `packages/mcp-server/src/desktop/actions.ts` exports `DesktopAction`, `DesktopRunInput`, `parseKeys`, `boundsRefusal`, and fixed argv builders; `packages/mcp-server/src/desktop/driver.ts` exports `childEnv`, `bufferRunner`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, and `createDesktopDriver`; `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `crc32`, `pngChunk`, `encodePng`, and `decodePng`.
- `packages/mcp-server/src/diff-risk.ts` exports `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, and `adviseStrictness`; `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter`.

## Contracts

- `loadWith` in `packages/mcp-server/src/cross-repo-store.ts` throws on non-text, unknown closed-set, or non-timestamp values. `create` inserts with `on conflict do nothing` inside one transaction and returns the existing row when nothing was inserted; `moveStep` updates only rows matching a named `from` state and returns whether exactly one row moved; `setStatus` throws unless exactly one operation row updates.
- `routeDataClass` in `packages/mcp-server/src/dataplane-router.ts` returns `TODAY` when disabled, authoritative, candidatelss, or the candidate is not `ok`; otherwise it prepends the candidate without duplication. `placeRoute` deduplicates, filters cloud stores from the local list, falls back to `TODAY` when no local store remains, and never lets a caller policy widen the `PLACEMENT` ceiling.
- `classifyEndpoint` in `packages/mcp-server/src/db-endpoints.ts` checks loopback before cloud only when not redirected, checks cloud before the proxy allowlist, and throws for `hindsight`/`lightrag` when the URL is `null` or has no host/port target.
- `sharedDeadline` in `packages/mcp-server/src/deadline.ts` returns the read unchanged when `budgetMs <​= 0`; otherwise `race` rejects with `DeadlineError` after the budget and `clear` clears the timer.
- `DesktopAction` in `packages/mcp-server/src/desktop/actions.ts` is a strict discriminated union; `createDesktopDriver` in `packages/mcp-server/src/desktop/driver.ts` refuses a second in-process run, claims loopback port `DESKTOP_LOCK_PORT`, and clears returned images and stops when an emitted event is not stored.
- `adviseStrictness` in `packages/mcp-server/src/diff-risk.ts` returns `insufficient` below `MIN_SAMPLES`, `strict` only at both `STRICT_RATE` and `STRICT_LIFT`, and `relaxed` only at or below `RELAXED_LIFT` with a non-zero baseline.

## Connections

- `packages/mcp-server/src/cross-repo-store.ts` depends on Bun `SQL`, types from `packages/mcp-server/src/cross-repo-ops.ts`, and `RunUnderGate` from `packages/mcp-server/src/worktree-registry.ts`.
- `packages/mcp-server/src/cross-resource-run.ts` depends on config, Greptime, Timescale, index, lakehouse, plane clients, and the `fabric/` backfill, consistency, manifest, and presence modules.
- `packages/mcp-server/src/delta-rooms.ts` depends on `envFlag`, `guestGraphOwner`, and `isSurfaceName`; `packages/mcp-server/src/desktop/driver.ts` depends on the argv builders and PNG codec in the same directory and on `redact`.
- `packages/mcp-server/src/direct-note-writer.ts` depends on `normalizeEvent`, `GreptimeClient`, and `IngestNotRecorded`.

## Review notes

- Check any change to closed sets, SQL predicates, or row decoding in `packages/mcp-server/src/cross-repo-store.ts` against all thrown-error paths.
- Check route ordering, deduplication, and ceiling enforcement in `packages/mcp-server/src/dataplane-router.ts`, and suffix, redirect, and TLS-mode parsing in `packages/mcp-server/src/db-endpoints.ts`.
- Check argument refusal, cursor scope, and exit-code mapping in `packages/mcp-server/src/cross-resource-run.ts`.
- Check turn sequencing, history-gap refusal, and operator-instruction downgrading in `packages/mcp-server/src/delta-rooms.ts`; check env allowlisting, lock handling, and event-storage stopping in `packages/mcp-server/src/desktop/driver.ts`.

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

- `packages/mcp-server/src/cross-repo-store.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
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
