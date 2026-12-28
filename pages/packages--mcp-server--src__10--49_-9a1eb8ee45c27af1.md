<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/49)","sourcesHash":"9f821892342e316ae05ad8f56a0315ada408219f1f5fec11b91b91831cee0257","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/dataplane-router.ts","packages/mcp-server/src/dataset-identity.ts","packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts"]} -->
# packages/mcp-server/src (10/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure routing and classification helpers, a shared fan-out deadline, a Delta CLI bridge, a fixed-argv desktop driver with its image codec, diff-risk advice, and a direct ledger note writer.

## Interface (exported names and what calls them)

- `packages/mcp-server/src/dataplane-router.ts`: `DATA_CLASSES`, `TODAY`, `CLOUD_STORES`, `RECALL_STORES`, `PLACEMENT`, `routeDataClass`, `routeRecall`, `skippedForOutage`, `isCloudStore`, `placementProblem`, `placeRoute`, plus route and policy types. No caller is shown in the given files.
- `packages/mcp-server/src/dataset-identity.ts`: `DATASET_REPOS` and `datasetIdentity(dataset)`, returning the mapped repository or the input string. No caller is shown.
- `packages/mcp-server/src/db-endpoints.ts`: `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, `hasEndpointTarget`, plus `DbPlane`, `EndpointClass`, `ProxyAllow`, and `CloudSuffixes`. No caller is shown.
- `packages/mcp-server/src/deadline.ts`: `DeadlineError`, `SharedDeadline`, and `sharedDeadline(budgetMs, label)`. No caller is shown.
- `packages/mcp-server/src/delta-rooms.ts`: `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `defuseMarkup`, `DeltaError`, `DeltaRooms` (`admit`, `open`, `post`, `read`, `typedInRoom`, `watch`), and room constants/types. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread` implementing its `DeltaRunner` shape.
- `packages/mcp-server/src/desktop/actions.ts`: `EXEC`, zod schemas `DesktopAction` and `DesktopRunInput`, `parseKeys`, `boundsRefusal`, `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, `contextArgv`, and `DEFAULT_SETTLE_MS`; `packages/mcp-server/src/desktop/driver.ts` calls these builder and validation functions.
- `packages/mcp-server/src/desktop/driver.ts`: `childEnv`, `bufferRunner`, `DesktopBusy`, `DESKTOP_LOCK_PORT`, `serveIdentity`, `prune`, `keyFields`, `createDesktopDriver`, retention/timeout constants, and driver result types; `createDesktopDriver` calls `decodeXwd` and `encodePng` from `packages/mcp-server/src/desktop/png.ts`.
- `packages/mcp-server/src/desktop/png.ts`: `decodeXwd`, `PNG_SIGNATURE`, `crc32`, `pngChunk`, `encodePng`, and `decodePng`.
- `packages/mcp-server/src/diff-risk.ts`: `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, risk constants, and shape/observation/advice types. No caller is shown.
- `packages/mcp-server/src/direct-note-writer.ts`: `directNoteWriter(greptime, allowDeduplicatingLedger)`, returning a `NoteWriter` with `emit`.

## Contracts (invariants and failure behaviour the code enforces)

- In `packages/mcp-server/src/dataplane-router.ts`, `routeDataClass` returns `TODAY[dataClass]` when disabled, authoritative, without a candidate, or when the candidate state is not `"ok"`; otherwise it prepends the candidate and removes its duplicate from the fallback list. `routeRecall` returns all `RECALL_STORES` when disabled; otherwise it keeps only `"ok"` and `"degraded"` stores and records every other state, defaulting a missing state to `"unknown"`. `placeRoute` filters the incoming route to non-cloud stores named in the class ceiling in `PLACEMENT`, falls back to `TODAY` locals when that leaves nothing, rejects a policy for another class as `"policy-mismatch"`, narrows residency to the stricter of policy and ceiling, blocks cloud stores for local-only or authoritative classes, blocks writes unless residency is `"cloud-ok"`, and prepends only cloud stores whose state is `"ok"`. `placementProblem` reports authoritative non-local policies and cloud stores in local-only policies.
- In `packages/mcp-server/src/db-endpoints.ts`, `parseProxyAllow` and `parseCloudSuffixes` throw errors naming the environment variable and entry position for malformed entries. `classifyEndpoint` throws for a null `hindsight` or `lightrag` URL and for those planes when no classifiable host and port exist; an undefined target otherwise returns `"direct"`. Postgres host redirects bypass the loopback shortcut, a matched cloud suffix returns `"cloud-tls"` only when `requiresTls` holds and `"direct"` otherwise, and the proxy allowlist is consulted after the cloud check. `requiresTls` accepts `https:` and `rediss:`, and for Postgres requires exactly one mode in `require`, `verify-ca`, or `verify-full`, with no host redirect and no `ssl` or `tls` override parameter.
- In `packages/mcp-server/src/deadline.ts`, `budgetMs <​= 0` returns the input promise unchanged; otherwise `race` uses `Promise.race` against a timer that rejects with `DeadlineError`, and `clear` clears that timer. The raced promise itself is not cancelled by this code.
- In `packages/mcp-server/src/delta-rooms.ts`, `parseDeltaRoomsConfig` enables rooms only for `"on"` case-insensitively, filters surfaces through `isSurfaceName`, and keeps only invitees matching its email regex while counting the rest. `trustedExecutable` rejects non-absolute paths, missing paths, a resolved directory, any path component owned by neither root nor the given uid, and any component writable by group or others unless it is a sticky directory. `createDeltaRunner` rechecks the CLI before each command, kills commands that time out, are aborted, or exceed the output cap, and returns code `124` with empty stdout for abandoned commands or code `0` for caller-stopped streams. `DeltaRooms.admit` caps a surface at 20 distinct graph ids per rolling hour. `post` serializes sends per sender inbox, opens a turn, sends, and closes the turn in a `finally` block. `read` builds the inbox map only from seated surfaces; `newest` throws `DeltaError` with code `delta-history-gap` when the `after_id` chain is broken and `delta-protocol` when no `live` marker arrives. `typedMessage` returns null for items with a `sender` key, a missing user id, or an invalid/missing timestamp, and sets `instruction` only when the author is in the operator set and the content has exactly one key. `guarded` clears `instruction` on messages from the server account, or on all instruction messages when the account cannot be read, unless `trustServerAccount` is set. Commands map a JSON `error` object to `DeltaError` with its code, and non-zero exits to `delta-unavailable`.
- In `packages/mcp-server/src/desktop/actions.ts`, the zod schemas use strict objects, limit actions to 1–50, text to 1–2000 typeable characters, keys to 1–8 chords, `settle_ms` to 0–5000, and `timeout` to 1–120 seconds. `boundsRefusal` returns a refusal string for the first click outside the given geometry. In `packages/mcp-server/src/desktop/driver.ts`, `run` parses input with `DesktopRunInput.parse`, refuses a second in-process run with `DesktopBusy`, claims the loopback lock port or refuses, requires the docker context endpoint to start with `unix:​//`, reads geometry before acting, stops starting new actions at the deadline, and when an emitted event reports `stored: false` or throws, it clears `result.images`, sets `result.error`, and stops. `childEnv` passes only `PATH` and `HOME`, with fixed fallbacks. `prune` removes run directories beyond 200 kept runs or 7 days, always keeping the current run. `keyFields` returns keys verbatim only when every chord has a non-shift modifier or is a listed named key; otherwise it returns length and SHA-256.
- In `packages/mcp-server/src/desktop/png.ts`, `decodeXwd` throws for a short buffer, non-7 version, non-ZPixmap format, bpp other than 24 or 32, a visual class other than TrueColor or DirectColor, byte order above 1, an inconsistent header, truncated pixels, or a zero colour mask. `encodePng` throws when the RGB length does not match `width * height * 3`. `decodePng` throws for a bad signature, non-8-bit or non-RGB or interlaced IHDR, size mismatch, or any non-zero row filter.
- In `packages/mcp-server/src/diff-risk.ts`, `parseFiles` requires 1–500 entries with a non-empty path of at most 300 characters and integer additions/deletions from 0 to 10,000,000. `parseRecordInput` validates `ref`, `gate`, `outcome`, and optional `repo` formats and redacts and truncates `reason` to 200 characters. `foldObservations` keeps only rows for `diff.risk.record` with the required string fields and keeps the first outcome per `ref|gate` pair. `adviseStrictness` returns `"insufficient"` below 8 samples on the chosen basis, `"strict"` only at rate at least 0.3 and lift at least 1.5, `"relaxed"` only at lift at most 0.5 with a positive baseline, and `"normal"` otherwise.
- In `packages/mcp-server/src/direct-note-writer.ts`, `emit` throws when `ensureAppendMode` does not resolve to `true` and `allowDeduplicatingLedger` is false; an `IngestNotRecorded` from `insertEvent` is swallowed and reported as stored, while any other insert error propagates.

## Connections (what it depends on)

- `packages/mcp-server/src/dataplane-router.ts` imports only types from `packages/mcp-server/src/fabric/status.ts`.
- `packages/mcp-server/src/delta-rooms.ts` imports `node:fs`, `node:os`, and `node:path`, plus `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, `isSurfaceName` from `packages/mcp-server/src/repo-scope.ts`, and `Surface` from `packages/mcp-server/src/types.ts`; it spawns the CLI through `Bun.spawn`.
- `packages/mcp-server/src/desktop/actions.ts` depends on `zod`. `packages/mcp-server/src/desktop/driver.ts` depends on `node:child_process`, `node:crypto`, `node:fs`, `node:net`, `node:path`, `node:timers/promises`, `redact` from `packages/mcp-server/src/redact.ts`, types from `packages/mcp-server/src/types.ts`, and the sibling `actions.ts` and `png.ts`. `packages/mcp-server/src/desktop/png.ts` depends only on `node:zlib`.
- `packages/mcp-server/src/diff-risk.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/direct-note-writer.ts` depends on `NoteWriter` from `packages/mcp-server/src/cross-layer-reconcile.ts`, `normalizeEvent` from `packages/mcp-server/src/event.ts`, and `GreptimeClient` and `IngestNotRecorded` from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/db-endpoints.ts`, `packages/mcp-server/src/deadline.ts`, and `packages/mcp-server/src/dataset-identity.ts` have no imports in the given source.

## Review notes (what to check when it changes)

- Check every new data class, store, or candidate against `TODAY`, `PLACEMENT`, `AUTHORITATIVE`, and the residency ranking together; `routeDataClass` and `placeRoute` apply different authoritative sets, so a class added to one path must be checked in the other.
- Check any change to Postgres URL handling against the redirect, multi-host, `sslmode` spelling, and `ssl`/`tls` override cases in `packages/mcp-server/src/db-endpoints.ts`, and check that `classifyEndpoint` still consults the cloud suffixes before the proxy allowlist.
- Check Delta parsing changes against the framed, entity-encoded, holed, and orphaned shapes produced by `fakeDelta` in `packages/mcp-server/src/delta-rooms.test-support.ts`, and recheck the conditions under which `typedMessage` grants `instruction`.
- Check desktop changes for the emit-not-stored stop, the lock-port exclusion, and the `keyFields` verbatim rule; check any new action kind against the fixed argv builders rather than caller-supplied arguments.
- Check diff-risk threshold or bucket changes against `MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, and `RELAXED_LIFT`, and check that `foldObservations` still keeps only the first outcome per change and gate.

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
