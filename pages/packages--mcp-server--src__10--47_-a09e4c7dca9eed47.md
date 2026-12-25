<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/47)","sourcesHash":"bcedd625300b59ecb3730b13f21b0f746b36df7862a45cf28210b460df91bcf7","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts"]} -->
# packages/mcp-server/src (10/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` classifies data-plane endpoints, bounds shared read deadlines, bridges Delta room threads and desktop automation, records diff-risk observations, and provides a direct ledger-note writer and an all-markdown docs ingest job.

## Interface

- `packages/mcp-server/src/db-endpoints.ts` exports `DbPlane`, `EndpointClass`, `ProxyAllow`, `CloudSuffixes`, `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`. No call sites outside this file are shown in the supplied source.
- `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts` exports `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `defuseMarkup`, `DeltaRooms`, `DeltaError`, related config/runner/message types, and constants including `DELTA_ROOM_SOURCE`, `DELTA_ROOM_MESSAGE_MAX`, `DELTA_ROOM_TASKS_PER_HOUR`, and the notice strings. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `Call`, `FakeThread`, and `fakeDelta`, whose runner implements the `DeltaRunner` shape from `packages/mcp-server/src/delta-rooms.ts`.
- `packages/mcp-server/src/desktop/actions.ts` exports the `DesktopAction` and `DesktopRunInput` schemas, `EXEC`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and fixed argv builders `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`. `packages/mcp-server/src/desktop/driver.ts` exports `childEnv`, `bufferRunner`, `createDesktopDriver`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, `DESKTOP_LOCK_PORT`, and run/result types. `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts` exports `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, `diffRiskFromEnv`, bucket/class types, and constants `MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, and `RELAXED_LIFT`. `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter`. `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, and `runAllMarkdownIngest`.

## Contracts

- `parseProxyAllow` and `parseCloudSuffixes` throw on an invalid entry, naming the variable and entry position. `classifyEndpoint` checks loopback before proxy matching, cloud suffix/TLS before the proxy allowlist, and returns `direct` for redirected Postgres URLs; for `hindsight` and `lightrag` it throws on a null URL or on a URL with no host/port target. Postgres TLS requires exactly one recognised `sslmode`, no `ssl`/`tls` override, and no host redirect.
- `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise each `race` races the read against one shared timer that rejects with `DeadlineError`, and `clear` clears that timer.
- `DeltaRooms.admit` allows at most `DELTA_ROOM_TASKS_PER_HOUR` new task rooms per surface per hour. `post` serialises sends per sender inbox; `read` and `typedInRoom` throw `DeltaError` with code `delta-history-gap` when the `after_id` chain is incomplete. `trustedExecutable` returns a `distrust` reason for a non-absolute, missing, directory, wrongly owned, or group/other-writable path, with a sticky-directory exception.
- Desktop actions are strict zod objects: clicks need non-negative integer coordinates and button 1–3, typed text is 1–2000 characters with no control characters except newline/tab, key input must match the chord grammar, and a run is 1–50 actions with a 1–120 second timeout. The driver throws `DesktopBusy` when a run is already active in-process or holds the lock port, refuses a non-`unix:​//` docker endpoint, and stops with `result.error` and no images when an emitted event is not stored.
- `decodeXwd` rejects non-version-7, non-ZPixmap, non-TrueColor/DirectColor, or non-24/32-bpp input; `decodePng` accepts only 8-bit non-interlaced RGB PNGs with filter 0 on every row. `shapeOf` never throws; `parseFiles` and `parseRecordInput` return `{ ok: false, problem }` for out-of-range input. `directNoteWriter` throws when append mode is not confirmed and deduplicating-ledger writes are not allowed, and treats `IngestNotRecorded` as stored. In `packages/mcp-server/src/docs-allmarkdown.ts`, refused, over-cap, and unreadable pages are counted and not sent; `runAllMarkdownIngest` throws if `apply` is set without an ingest function and returns 1 when any batch is refused or any page fails.

## Connections

- `packages/mcp-server/src/delta-rooms.ts` imports Node `fs`, `os`, and `path`, plus `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, `isSurfaceName` from `packages/mcp-server/src/repo-scope.ts`, and `Surface` from `packages/mcp-server/src/types.ts`; its runner spawns the configured CLI via `Bun.spawn`.
- `packages/mcp-server/src/desktop/actions.ts` depends on `zod`. `packages/mcp-server/src/desktop/driver.ts` imports Node `child_process`, `crypto`, `fs`, `net`, `path`, and `timers`, `redact` from `packages/mcp-server/src/redact.ts`, types from `packages/mcp-server/src/types.ts`, and the argv builders and PNG codec from its sibling files. `packages/mcp-server/src/desktop/png.ts` depends only on `node:zlib`.
- `packages/mcp-server/src/diff-risk.ts` imports `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/direct-note-writer.ts` imports `NoteWriter` from `packages/mcp-server/src/cross-layer-reconcile.ts`, `normalizeEvent` from `packages/mcp-server/src/event.ts`, and `GreptimeClient`/`IngestNotRecorded` from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/docs-allmarkdown.ts` imports Node `crypto`, `child_process`, `fs`, `path`, and `url`, `stripRemoteImages` from `@​substrate/corpus`, ingest helpers from `packages/mcp-server/src/docs-ingest.ts`, `planningSessionId` from `packages/mcp-server/src/planning/checkout.ts`, `nodePlanningFs` from `packages/mcp-server/src/planning/fs.ts`, and `PlanningGraphHint` from `packages/mcp-server/src/types.ts`.

## Review notes

- When endpoint classification changes, check ordering between loopback, cloud, redirect, and proxy branches, multi-host and `%2c` authority handling, canonical host casing/trailing dots, and default-port coverage per scheme.
- When Delta handling changes, check the `after_id` completeness test, entity decoding then markup defusing in `roomMessage`, the typed-message refusal conditions, per-sender serialisation, and invite retry state.
- When desktop code changes, check that argv remains built only in `packages/mcp-server/src/desktop/actions.ts`, that `childEnv` still passes only `PATH` and `HOME`, that typed text and non-verbatim keys are only recorded as length/hash, and that lock-port and in-process exclusion are both released in `finally`.
- When diff-risk, note-writing, or docs-ingest code changes, check first-outcome deduplication per ref/gate, the exact/coarse/baseline basis selection, the append-mode refusal path, gate composition order, within-group sha256 deduplication, and that a dry run never calls the ingest function.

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

- `packages/mcp-server/src/db-endpoints.ts`
- `packages/mcp-server/src/deadline.ts`
- `packages/mcp-server/src/delta-rooms.test-support.ts`
- `packages/mcp-server/src/delta-rooms.ts`
- `packages/mcp-server/src/desktop/actions.ts`
- `packages/mcp-server/src/desktop/driver.ts`
- `packages/mcp-server/src/desktop/png.ts`
- `packages/mcp-server/src/diff-risk.ts`
- `packages/mcp-server/src/direct-note-writer.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
