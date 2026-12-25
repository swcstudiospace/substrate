<!-- openwiki:v1 {"module":"packages/corpus/src (2/2)","sourcesHash":"2ad6d1d532d0c20baedbcaa12cf7d72245e3ca710396b32071760f8e245050ae","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/corpus/src/reflect.ts","packages/corpus/src/scan.ts","packages/corpus/src/similarity.ts","packages/corpus/src/slo.ts","packages/corpus/src/supersession.ts","packages/corpus/src/test-support.ts","packages/corpus/src/view.ts","packages/corpus/src/watch.ts"]} -->
# packages/corpus/src (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the corpus package builds repository digests, scans and views documents, and provides similarity, supersession, SLO and filesystem-watching helpers.

## Interface

- `packages/corpus/src/reflect.ts` exports `buildDigest(repo, files)`, types `DigestSource` and `RepoDigest`, and caps `DIGEST_MAX_DECISIONS`, `DIGEST_MAX_OPEN_ITEMS`, `DIGEST_MAX_DECISION_CHARS`, `DIGEST_MAX_ITEM_CHARS`, `DIGEST_MAX_FIELD_CHARS` and `DIGEST_MAX_STATUS_CHARS`. `buildDigest` returns a `RepoDigest` carrying `DIGEST_PATH` and a sha256 of its text, or `null`.
- `packages/corpus/src/scan.ts` exports `scanRoots`, `inspectBytes`, `loadDocument`, `defaultLstat`, `compareEntries`, `buildScope` and `SkipLog`, plus `DEFAULT_MAX_TIER`, `DEFAULT_MAX_BYTES`, `MAX_LISTED_SKIPS`, `MAX_IDENTICAL_GROUPS`, `MAX_IDENTICAL_COPIES`, `SKIP_REASONS` and types including `ScanOptions`, `ScanResult`, `ScanReport`, `RepoReport`, `SkippedFile`, `FileStat`, `CheckoutRead` and `AdapterResult`.
- `packages/corpus/src/similarity.ts` exports `normalize`, `cosine`, `nearDuplicates` and `nearDuplicatesYielding`, with `NEAR_DUPLICATE_MAX_ITEMS`, `NEAR_DUPLICATE_DEFAULT_MAX_PAIRS`, `NEAR_DUPLICATE_YIELD_WORK` and the `NearDuplicateItem`, `NearDuplicatePair`, `NearDuplicateOptions` and `NearDuplicateYielding` types.
- `packages/corpus/src/slo.ts` exports `loadSloThresholds`, `sloBreaches`, `ingestDocsPerSecond` and `goldenRecallOf`, with `SLO_DEFAULTS`, `SLO_BREACHES`, `INGEST_MIN_ELAPSED_MS` and the `SloThresholds`, `SloReadings` and `SloBreach` types.
- `packages/corpus/src/supersession.ts` exports `supersededByMarker`, `entrySupersededBy`, `resolveChains` and `detectSupersession`, plus `SupersessionRow` and `SupersessionOptions`. `entrySupersededBy` is called from `packages/corpus/src/scan.ts` and `packages/corpus/src/view.ts`.
- `packages/corpus/src/view.ts` exports `buildView`, `blobLocation` and `readLocation`, with `VIEW_BATCH_OBJECTS`, `VIEW_BATCH_BYTES`, `GIT_BLOB_SCHEME`, `ViewOptions` and `ViewResult`. `buildView` returns the `CheckoutRead` shape consumed through `ScanOptions.readCheckout` in `packages/corpus/src/scan.ts`.
- `packages/corpus/src/watch.ts` exports `createWatcher` and `defaultWatchFactory`, with `MAX_WATCH_DIRS`, `WATCH_DEGRADED` and the `WatchTarget`, `WatchHandle`, `WatchFactory`, `WatcherOptions`, `WatcherState` and `Watcher` types.
- `packages/corpus/src/test-support.ts` exports `defined`, `tempDir`, `writeTree`, `linkFile`, `fakeGit`, `runGit`, `commitAll`, `gitWorld` and `fingerprint`, plus `FakeRepo`, `FakeGit` and `GitWorld`.

## Contracts

- `packages/corpus/src/reflect.ts` reads only the lower-cased paths `.planning/state.md`, `.planning/roadmap.md` and `.planning/project.md` after sorting inputs by path; it returns `null` when the first two are both absent. Every emitted field is tidied and truncated to its cap, front matter is read only for the listed keys, decisions keep the last ten in reverse order, and open items keep the first twenty outside `<​details>` blocks.
- `packages/corpus/src/scan.ts` rejects empty, over-limit, NUL-containing and invalid-UTF-8 bytes in `inspectBytes`; `loadDocument` skips missing paths, symlinks, non-files and over-size files before reading. `scanRoots` sorts kept entries by code-unit `(repo, path)`, and `buildScope` includes only `(repo, source)` pairs whose reports are all marked `complete`.
- `packages/corpus/src/similarity.ts` returns `0` from `cosine` for a zero vector, clamps results to `[-1, 1]`, skips zero vectors in scans, and throws `RangeError` for differing lengths, a non-finite threshold, or more than `NEAR_DUPLICATE_MAX_ITEMS` items. `nearDuplicatesYielding` surfaces the same errors as rejections and checks its `AbortSignal` before and after each yield.
- `packages/corpus/src/slo.ts` falls back to `SLO_DEFAULTS` for unset, empty, non-finite or out-of-range environment values; `sloBreaches` treats `null` readings as no breach and equality with a threshold as no breach; `ingestDocsPerSecond` returns `0` for non-positive or non-finite `sent`; `goldenRecallOf` returns `null` outside `[0, 1]`.
- `packages/corpus/src/supersession.ts` applies its three flagging rules in order, first flag wins, and `resolveChains` omits keys whose chain loops or reaches a loop. Rule 3 in `detectSupersession` runs only when `compareCopies` is not `false` and requires exactly two rows differing in repository, equal in source, differing in sha256 and with distinct parseable `updatedAt` values.
- `packages/corpus/src/view.ts` returns `null` from `buildView` only for the empty-mirror case shown; other failures are collected in `problems`, capped at 50. Mirror blobs are batched at `VIEW_BATCH_OBJECTS` and `VIEW_BATCH_BYTES`.
- `packages/corpus/src/watch.ts` clamps the directory cap to `MAX_WATCH_DIRS`, deduplicates targets by directory, and on an `ENOSPC` or `EMFILE` failure closes all handles and sets `degraded` to `"inotify-limit"`, which a later `replace` does not clear. Other factory failures leave that directory unwatched.

## Connections

- `packages/corpus/src/reflect.ts` imports `createHash` from `node:crypto`, `hasControlCharacter` from `packages/corpus/src/names.ts` and `DIGEST_PATH` from `packages/corpus/src/protocol.ts`.
- `packages/corpus/src/scan.ts` depends on `packages/corpus/src/classify.ts`, `packages/corpus/src/names.ts`, `packages/corpus/src/discover.ts`, `packages/corpus/src/protocol.ts` and `packages/corpus/src/supersession.ts`, plus `node:crypto`, `node:fs` and `node:path`.
- `packages/corpus/src/view.ts` depends on `packages/corpus/src/classify.ts`, `packages/corpus/src/gitio.ts`, `packages/corpus/src/names.ts`, `packages/corpus/src/protocol.ts`, `packages/corpus/src/supersession.ts` and `packages/corpus/src/scan.ts`, and invokes git through the injected `GitBytesRunner`.
- `packages/corpus/src/supersession.ts` uses `isValidPath` and `documentKey`; `packages/corpus/src/watch.ts` uses `watch` from `node:fs` and `hasDocExtension` from `packages/corpus/src/classify.ts`; `packages/corpus/src/test-support.ts` uses `node:child_process`, `node:fs`, `node:os` and `node:path` and spawns real `git`.

## Review notes

- Check that any new skip reason, tier or source is threaded through `SKIP_REASONS`, `SkipLog.absorb`, `buildScope` and every adapter-shaped result rather than only one path.
- Check caps together: digest truncation in `packages/corpus/src/reflect.ts`, identical-group and skip listing in `packages/corpus/src/scan.ts`, and pair truncation in `packages/corpus/src/similarity.ts` all silently drop data past their limits.
- Check completeness propagation: a new failure in `packages/corpus/src/scan.ts` or `packages/corpus/src/view.ts` must reach `problems` or `complete`, and duplicate-label and mirror cases must not be marked complete.
- Check ordering determinism wherever maps or sets are iterated, especially `detectSupersession`, `collapseIdentical` in `packages/corpus/src/scan.ts` and the read order of duplicate directories.

<!-- openwiki:generated -->

## Used by

- `scripts/docs-eval.ts`
- `scripts/docs-golden.ts`
- `scripts/docs-smoke.ts`
- `scripts/host-smoke.ts`
- `scripts/identity-check.ts`
- `scripts/lane-a-e2e.ts`
- `scripts/ledger-read-eval/compare.ts`
- `scripts/ledger-read-eval/run.ts`
- `scripts/rehearsal.ts`
- `scripts/skills-propose-smoke.ts`
- `scripts/skills-sync-smoke.ts`
- `scripts/uat-phase0.ts`

## Files

- `packages/corpus/src/reflect.ts`
- `packages/corpus/src/scan.ts`
- `packages/corpus/src/similarity.ts`
- `packages/corpus/src/slo.ts`
- `packages/corpus/src/supersession.ts`
- `packages/corpus/src/test-support.ts`
- `packages/corpus/src/view.ts`
- `packages/corpus/src/watch.ts`
