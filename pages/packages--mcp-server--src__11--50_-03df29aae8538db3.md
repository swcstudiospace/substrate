<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/50)","sourcesHash":"80d943ba76f04c56da9f681bd5b9f6b6e1a1d7d67a5d634c445f03de21995d3e","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts"]} -->
# packages/mcp-server/src (11/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements desktop automation, screenshot codecs, diff-risk advice, a direct ledger note writer, and docs discovery, archiving, dataset management, and offline evaluation for the MCP server.

## Interface

- `packages/mcp-server/src/desktop/driver.ts` exports `childEnv`, `bufferRunner`, `serveIdentity`, `prune`, `keyFields`, `createDesktopDriver`, `DesktopBusy`, and constants `RETAIN_RUNS`, `RETAIN_MS`, `ACTION_TIMEOUT_MS`, `TYPE_MS_PER_CHAR`, `DESKTOP_LOCK_PORT`, plus `DesktopDriver`, `DesktopRunResult`, `DesktopLogEntry`, `DesktopScreenshot`, `DesktopEmit`, and `BufferRunner` types. `createDesktopDriver` returns `run(input, {surface, emit})`.
- `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts` exports `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, `diffRiskFromEnv`, threshold constants, `RISK_CLASSES`, and shape, observation, and advice types.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter(greptime, allowDeduplicatingLedger)`, returning an object with `emit(input)`.
- `packages/mcp-server/src/docs-allmarkdown.ts` exports `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, `ALL_MARKDOWN_EXCLUDED_DIRS`, and plan, group, filesystem, and run-option types.
- `packages/mcp-server/src/docs-archive.ts` exports `archiveDocs`, `verifyArchive`, `gitAtCommit`, `docsArchiveSource`, `lightragArchiveFromEnv`, `ARCHIVE_VERSION`, `MANIFEST_FILE`, and archive source, dependency, and result types.
- `packages/mcp-server/src/docs-datasets.ts` exports planning-dataset registry, version and trigger stores, dataset-list caching, `resolveDatasets`, `createDataset`, `refreshDataset`, skills-sync tracking, JSON conversions, and related types.
- `packages/mcp-server/src/docs-eval-server.ts` exports `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, `evalKeyOfUrl`, `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, and evaluation types.

## Contracts

- In `packages/mcp-server/src/desktop/driver.ts`, child processes receive only `PATH` and `HOME`, with fixed fallbacks. A run refuses when another run is active in-process, when the loopback lock is held or unavailable, when the Docker endpoint is empty or not `unix:​//`, when geometry or bounds checks fail, or when an emitted event is not stored; the last case clears images and stops. Type payloads are recorded as length and SHA-256, and keys verbatim only when every chord passes `keyFields`. Screenshot files use mode `0600` in directories created with `0700`; pruning keeps the current run, at most 200 runs, and runs younger than seven days.
- `packages/mcp-server/src/desktop/png.ts` accepts only XWD version 7, ZPixmap, 24 or 32 bpp, TrueColor or DirectColor, and valid masks and lengths. `encodePng` requires exact 8-bit RGB size; `decodePng` rejects non-8-bit RGB, interlaced, or non-zero-filter rows.
- `packages/mcp-server/src/diff-risk.ts` validates file counts and line counts in `parseFiles`, validates identifiers in `parseRecordInput`, counts only the first outcome per ref and gate in `foldObservations`, and returns `insufficient` below `MIN_SAMPLES`; `strict` and `relaxed` require the coded rate and lift thresholds.
- `packages/mcp-server/src/direct-note-writer.ts` refuses to append when append mode is unconfirmed unless deduplication was allowed, rethrows insert failures except `IngestNotRecorded`, and otherwise returns `stored: true`.
- `packages/mcp-server/src/docs-allmarkdown.ts` skips symlinks, excluded and dot-named directories, milestone Markdown, and files over the ingest cap before reading; deduplicates clean pages by raw-byte SHA-256 within a group; and never calls ingest without `apply`.
- `packages/mcp-server/src/docs-archive.ts` gathers all source data before writing, writes files `0600` under directories `0700`, writes `manifest.json` last, and `verifyArchive` reports missing, unsafe, unlisted, length-mismatched, or hash-mismatched files.
- `packages/mcp-server/src/docs-datasets.ts` caps versions at five and triggers at 20, creates datasets only on name miss unless disabled, caches dataset lists for 60 seconds, and does not cache failed lists.
- `packages/mcp-server/src/docs-eval-server.ts` caps plane candidates at 30 and returns empty rank lists for unranked answers.

## Connections

- `packages/mcp-server/src/desktop/driver.ts` depends on `./actions.ts` argv builders, `./png.ts`, `../redact.ts`, `../types.ts`, Node child processes, networking, filesystem, crypto, and timers.
- `packages/mcp-server/src/desktop/png.ts` depends only on `node:zlib`.
- `packages/mcp-server/src/diff-risk.ts` depends on `./env-flag.ts` and `./redact.ts`.
- `packages/mcp-server/src/direct-note-writer.ts` depends on `./cross-layer-reconcile.ts`, `./event.ts`, and `./greptime.ts`.
- `packages/mcp-server/src/docs-allmarkdown.ts` depends on `@​substrate/corpus`, `./docs-ingest.ts`, `./planning/checkout.ts`, `./planning/fs.ts`, and `./types.ts`.
- `packages/mcp-server/src/docs-archive.ts` depends on `@​substrate/corpus`, `./docs-ingest.ts`, `./docs-datasets.ts`, `./ledger-archive.ts`, `./planes/docs-wire.ts`, `./redact.ts`, and `zod`.
- `packages/mcp-server/src/docs-datasets.ts` depends on `@​substrate/corpus`, `./config.ts`, `./docs-search.ts`, `./planes/docs-wire.ts`, `./planning/checkout.ts`, planning types, and `./types.ts`.
- `packages/mcp-server/src/docs-eval-server.ts` depends on `@​substrate/corpus`, `./config.ts`, `./docs-search.ts`, `./planes/lightrag.ts`, `./service.ts`, `./memory-recall.ts`, and `./tandem-recall.ts`.

## Review notes

- Check changes to driver error paths for leakage of typed text, screenshot paths, endpoints, or child stderr into events and logs; check lock release, deadline handling, and event ordering.
- Check PNG changes against byte order, mask scaling, scanline padding, chunk CRCs, and filter handling.
- Check diff-risk bucket boundaries, class detectors, first-observation folding, and rate rounding.
- Check the note writer’s append-mode and `IngestNotRecorded` branches, all-markdown discovery ordering and leave-out contents, archive path and name validation, dataset-cache invalidation and generation handling, and eval citation-to-key mapping.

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

- `packages/mcp-server/src/desktop/driver.ts`
- `packages/mcp-server/src/desktop/png.ts`
- `packages/mcp-server/src/diff-risk.ts`
- `packages/mcp-server/src/direct-note-writer.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-archive.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-eval-server.ts`
