<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/52)","sourcesHash":"ee2e29b4b1d95d23bb945bef2959fe8102df0a26cc41925c5f079e5a7d15d543","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts"]} -->
# packages/mcp-server/src (11/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Delta agent rooms, containerised desktop automation, diff-risk advice, and documentation ingest and archiving for the MCP server.

## Interface

- `packages/mcp-server/src/delta-rooms.ts` exports `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `trustedExecutable`, `createDeltaRunner`, `deltaCommand`, `jsonObjects`, `defuseMarkup`, `DeltaError`, and `DeltaRooms` with `admit`, `open`, `post`, `read`, `typedInRoom`, and `watch`, plus room limits, notices, and timing constants. Its `thread`, `inbox`, `invite`, `append`, turn, and serialisation helpers are private.
- `packages/mcp-server/src/desktop/actions.ts` exports Zod schemas `DesktopAction` and `DesktopRunInput`, `EXEC`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and fixed argv builders `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, and `contextArgv`.
- `packages/mcp-server/src/desktop/driver.ts` exports `childEnv`, `bufferRunner`, `createDesktopDriver`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, `DESKTOP_LOCK_PORT`, and run-retention and timeout constants. `createDesktopDriver` returns a `DesktopDriver` whose `run(input, {surface, emit})` is the entry point shown.
- `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts` exports `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, and `adviseStrictness`, with thresholds `MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, and `RELAXED_LIFT`.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter(greptime, allowDeduplicatingLedger)`, returning a `NoteWriter` with an async `emit`.
- `packages/mcp-server/src/docs-allmarkdown.ts` exports `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, and `ALL_MARKDOWN_EXCLUDED_DIRS`.
- `packages/mcp-server/src/docs-archive.ts` exports `docsArchiveSource`, `gitAtCommit`, `archiveDocs`, `verifyArchive`, `lightragArchiveFromEnv`, `ARCHIVE_VERSION`, and `MANIFEST_FILE`.

## Contracts

`DeltaRooms.post` serialises sends per sender inbox, opens a turn, sends via `thread send`, and closes the turn in `finally`. `newest` throws `DeltaError` with `delta-protocol` if no `live` marker arrives and `delta-history-gap` if `follows` detects a missing predecessor; `deltaCommand` throws `DeltaError` on an error object or non-zero exit. `guarded` downgrades `instruction` to `false` for the server account, or for any author when that account is unreadable, unless `trustServerAccount` is set. `createDeltaRunner` returns code `126` for an untrusted CLI, `124` after timeout or excess output, and `0` for a caller-stopped stream. `trustedExecutable` rejects non-absolute paths, missing files, directories, files owned by neither root nor the service uid, and group/other-writable ancestors except sticky directories.

Desktop input is a strict discriminated union: clicks need non-negative integer coordinates and button `1|2|3`, typed text is 1–2000 characters without disallowed controls, key strings must match the chord grammar, and a run holds 1–50 actions with a 1–120 second deadline. The driver refuses a second in-process run with `DesktopBusy`, refuses when the loopback lock port is held elsewhere or unbindable, and refuses unless the docker context probe returns a `unix:​//` endpoint. An unstored or throwing `emit` clears `result.images`, sets `result.error`, and stops the run.

`decodeXwd` accepts only version 7, ZPixmap, TrueColor/DirectColor, 24 or 32 bpp input; `decodePng` accepts only the 8-bit RGB, non-interlaced, filter-0 PNGs that `encodePng` writes. `adviseStrictness` returns `insufficient` below 8 exact or coarse samples, `strict` only at rate ≥0.3 with lift ≥1.5, and `relaxed` only at lift ≤0.5 against a non-zero baseline. `directNoteWriter.emit` throws when append mode is unconfirmed and deduplication is not allowed, and rethrows insert failures except `IngestNotRecorded`. The all-markdown plan counts and skips symlinks, excluded directories, milestone paths, and over-cap files, deduplicates clean pages by raw-byte SHA-256 within a group, and `runAllMarkdownIngest` throws if `apply` is set without an ingest function. `archiveDocs` writes nothing until all plane reads succeed; `verifyArchive` reports missing, unlisted, resized, or rehashed files as mismatches.

## Connections

`delta-rooms.ts` imports `envFlag` from `env-flag.ts`, `guestGraphOwner` from `guest-tenants.ts`, `isSurfaceName` from `repo-scope.ts`, and `Surface` from `types.ts`, and executes the Delta CLI through an injected `DeltaRunner` using `Bun.spawn`. The desktop driver imports argv builders and schemas from `desktop/actions.ts`, the codec from `desktop/png.ts`, `redact` from `redact.ts`, and runs `docker exec` into `substrate-desktop`. `diff-risk.ts` depends only on `env-flag.ts` and `redact.ts`. `direct-note-writer.ts` uses `normalizeEvent` from `event.ts` and `GreptimeClient`/`IngestNotRecorded` from `greptime.ts`. The docs files import from `docs-ingest.ts`, `@​substrate/corpus`, `planning/checkout.ts`, `planning/fs.ts`, `ledger-archive.ts`, `planes/docs-wire.ts`, and `docs-datasets.ts`, and shell out to `git` via `execFileSync`.

## Review notes

Check any change to `roomMessage`, `typedMessage`, or `follows` against the frame, sender, author, and `after_id` fields the code actually reads, since reads filter by this task's inbox thread ids. Check changes to `post` for the per-inbox serialisation and turn close in `finally`, and changes to `guarded` for when `serverAccount` is consulted. In the desktop driver, check that new actions get an argv builder in `actions.ts`, a `details` assignment that does not record typed text, and a settle and title step consistent with existing actions. In `docs-allmarkdown.ts`, check that walk, gate, and dedup counters stay aligned with `GroupPlan` fields, and in `docs-archive.ts` that manifest paths still pass `safeArchivePath` before verification compares bytes and hashes.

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
