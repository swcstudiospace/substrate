<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/51)","sourcesHash":"ee2e29b4b1d95d23bb945bef2959fe8102df0a26cc41925c5f079e5a7d15d543","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts"]} -->
# packages/mcp-server/src (11/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides agent-to-agent Delta rooms, a fixed-vocabulary desktop controller, diff-risk advice, and operator-side writers and ingest/archive jobs for the docs and ledger planes.

## Interface

- `packages/mcp-server/src/delta-rooms.ts` exports `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `deltaCommand`, `jsonObjects`, `defuseMarkup`, `DeltaError`, and `DeltaRooms` with `admit`, `open`, `post`, `read`, `typedInRoom`, and `watch`; it also exports room limits, notices, and timing constants. No caller inside the shown sources calls `DeltaRooms`.
- `packages/mcp-server/src/desktop/actions.ts` exports the Zod schemas `DesktopAction` and `DesktopRunInput`, `EXEC`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and the argv builders `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`. `packages/mcp-server/src/desktop/driver.ts` imports these builders and calls them during a run.
- `packages/mcp-server/src/desktop/driver.ts` exports `createDesktopDriver`, `bufferRunner`, `childEnv`, `DesktopBusy`, `prune`, `keyFields`, `serveIdentity`, `DESKTOP_LOCK_PORT`, and retention/timeout constants. `createDesktopDriver` returns an object whose `run(input, {surface, emit})` parses input, executes actions, and returns screenshots, a per-action log, and base64 images.
- `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`; the driver calls `decodeXwd` and `encodePng` for screenshot actions.
- `packages/mcp-server/src/diff-risk.ts` exports `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, and `adviseStrictness`, plus thresholds such as `MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, and `RELAXED_LIFT`.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter(greptime, allowDeduplicatingLedger)`, returning an `emit` implementation typed as `NoteWriter` from `packages/mcp-server/src/cross-layer-reconcile.ts`.
- `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, and `runAllMarkdownIngest`.
- `packages/mcp-server/src/docs-archive.ts` exports `docsArchiveSource`, `lightragArchiveFromEnv`, `gitAtCommit`, `archiveDocs`, and `verifyArchive`.

## Contracts

- `trustedExecutable` in `packages/mcp-server/src/delta-rooms.ts` returns `{distrust}` for a non-absolute path, an unresolvable path, a directory as the target, an owner other than root or the given uid, or a group/other-writable non-sticky path component; `createDeltaRunner` then returns code 126 without spawning. The runner returns 124 with empty stdout on timeout or output over 4 MiB, 0 when the caller stops a stream, and otherwise the child exit code. `deltaCommand` throws `DeltaError` on a JSON `error` object or a non-zero exit.
- `DeltaRooms.admit` allows at most 20 distinct graph IDs per surface per rolling hour. `read` and `newest` throw `DeltaError` with code `delta-history-gap` when item `after_id` linkage is incomplete, and `delta-protocol` when Delta does not reach `live`, return a thread id, or confirm a send. `post` serializes sends per sender inbox and always attempts `closeTurn` after a send attempt.
- `DesktopAction` in `packages/mcp-server/src/desktop/actions.ts` is a strict discriminated union: click coordinates are non-negative integers with button 1–3, `type` text is 1–2000 characters matching the control-character regex, and `key` must satisfy `parseKeys` (1–8 space-separated chords). `DesktopRunInput` requires 1–50 actions and a timeout of 1–120 seconds. `boundsRefusal` returns a refusal string for a click at or beyond the display width or height.
- The driver in `packages/mcp-server/src/desktop/driver.ts` refuses a run when another run is active in-process or holds the loopback lock port, when the docker context probe times out, fails, is empty, or is not `unix:​//`, and when geometry output is malformed. If `emit` returns `stored: false` or throws, the run clears images, sets `result.error`, and stops.
- `decodeXwd` in `packages/mcp-server/src/desktop/png.ts` throws unless the input is version 7, ZPixmap, 24 or 32 bpp, TrueColor or DirectColor, with non-zero colour masks and enough pixel bytes. `decodePng` throws on a bad signature, non-8-bit/non-RGB/interlaced IHDR, size mismatch, or any non-zero row filter.
- `parseFiles` and `parseRecordInput` in `packages/mcp-server/src/diff-risk.ts` reject empty or over-500 file lists, paths over 300 characters, and non-integer or out-of-range line counts. `adviseStrictness` returns `insufficient` below 8 exact or coarse samples, `strict` only at rate ≥0.3 and lift ≥1.5, and `relaxed` only at lift ≤0.5 with a positive baseline.
- `directNoteWriter` throws when `ensureAppendMode()` does not return `true` and `allowDeduplicatingLedger` is false; an `IngestNotRecorded` from `insertEvent` is caught and still returns `{stored: true}`.
- `planAllMarkdown` in `packages/mcp-server/src/docs-allmarkdown.ts` counts files over `INGEST_PAGE_MAX_BYTES` from stat without reading them, skips symlinks, prunes `ALL_MARKDOWN_EXCLUDED_DIRS`, counts `/.planning/milestones/` files without reading them, dedupes clean pages by raw-byte sha256 within a group, and excludes pages where `findingRules` returns any rule. `runAllMarkdownIngest` throws if `apply` is set without an ingest function, sends nothing on a dry run, and returns 1 when any batch is refused or any page fails.
- `archiveDocs` in `packages/mcp-server/src/docs-archive.ts` returns `{ok: false}` without writing when the directory or state file is unset, queries are empty or duplicated, dataset names are unsafe or duplicated, the target is non-empty, or `refusedMount` refuses it. `verifyArchive` reports each manifest entry with wrong length or sha256, unsafe paths, and every unlisted file on disk.

## Connections

- `packages/mcp-server/src/delta-rooms.ts` depends on `envFlag` from `packages/mcp-server/src/env-flag.ts`, `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, `isSurfaceName` from `packages/mcp-server/src/repo-scope.ts`, `Surface` from `packages/mcp-server/src/types.ts`, Node `fs`/`os`/`path`, and `Bun.spawn` for the Delta CLI.
- `packages/mcp-server/src/desktop/driver.ts` depends on `redact` from `packages/mcp-server/src/redact.ts`, `EventInput` and `Surface` from `packages/mcp-server/src/types.ts`, Node `child_process`, `crypto`, `fs`, `net`, and `timers`, and shells out to `docker exec` in the `substrate-desktop` container via the argv from `packages/mcp-server/src/desktop/actions.ts`.
- `packages/mcp-server/src/diff-risk.ts` depends only on `envFlag` and `redact` within the shown sources plus its own pure functions.
- `packages/mcp-server/src/direct-note-writer.ts` depends on `normalizeEvent` from `packages/mcp-server/src/event.ts` and `GreptimeClient`/`IngestNotRecorded` from `packages/mcp-server/src/greptime.ts`.
- `packages/mcp-server/src/docs-allmarkdown.ts` depends on `stripRemoteImages` from `@​substrate/corpus`, ingest helpers from `packages/mcp-server/src/docs-ingest.ts`, `planningSessionId` from `packages/mcp-server/src/planning/checkout.ts`, and `nodePlanningFs` from `packages/mcp-server/src/planning/fs.ts`.
- `packages/mcp-server/src/docs-archive.ts` depends on `zod`, `stripRemoteImages` from `@​substrate/corpus`, `changeSha` and `loadIngestRecords` from `packages/mcp-server/src/docs-ingest.ts`, `refusedMount` from `packages/mcp-server/src/ledger-archive.ts`, `redact`, wire types from `packages/mcp-server/src/planes/docs-wire.ts`, and `listDatasets` from `packages/mcp-server/src/docs-datasets.ts`; it reads page bytes via `git show`.

## Review notes

- In `packages/mcp-server/src/delta-rooms.ts`, check any change to `roomMessage`, `typedMessage`, or `follows` against the frame, entity-decoding, `sender_id`, `author.user_id`, and `after_id` shapes the code matches, and confirm `guarded` still downgrades `instruction` for the server account unless `trustServerAccount` is set. Check `fresh` still evicts cached room and inbox thread promises on failure, and that `invite` still skips guest-owned graphs via `guestGraphOwner`.
- In `packages/mcp-server/src/desktop/actions.ts` and `packages/mcp-server/src/desktop/driver.ts`, check that new actions cannot inject argv elements, that `childEnv` still passes only `PATH` and `HOME`, that failure text still avoids echoing stderr or typed text, and that the lock claim, deadline handling, and `stored: false` stop are unchanged.
- In `packages/mcp-server/src/diff-risk.ts`, check bucket boundaries in `sizeOf` and `filesOf`, the path classifiers feeding `RISK_CLASSES`, and that `by_gate` still keys on the selected `basis`.
- In `packages/mcp-server/src/docs-allmarkdown.ts`, check walk order (checkout before worktrees by name) because dedup keeps the first copy, and that refused pages write only path, rule names, and hash into the leave-out output.
- In `packages/mcp-server/src/docs-archive.ts`, check that `gather` still completes all plane reads before `writeArchive` runs, that `pageCheck` still reverses `__` to `/` and hashes with `changeSha`, and that `verifyArchive` still flags unlisted files.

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

- `packages/mcp-server/src/delta-rooms.ts`
- `packages/mcp-server/src/desktop/actions.ts`
- `packages/mcp-server/src/desktop/driver.ts`
- `packages/mcp-server/src/desktop/png.ts`
- `packages/mcp-server/src/diff-risk.ts`
- `packages/mcp-server/src/direct-note-writer.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-archive.ts`
