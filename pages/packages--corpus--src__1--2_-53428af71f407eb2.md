<!-- openwiki:v1 {"module":"packages/corpus/src (1/2)","sourcesHash":"834020158603cb3d85a11cf25d52a1d02de11e4849ccb0dba3b648b5a860d891","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/corpus/src/adapters/github.ts","packages/corpus/src/adapters/greptile-export.ts","packages/corpus/src/authority.ts","packages/corpus/src/backlog-enumerate.ts","packages/corpus/src/classify.ts","packages/corpus/src/coalesce.ts","packages/corpus/src/discover.ts","packages/corpus/src/eval-lexical.ts","packages/corpus/src/eval-live.ts","packages/corpus/src/eval-loop.ts","packages/corpus/src/eval.ts","packages/corpus/src/gitio.ts","packages/corpus/src/guards.ts","packages/corpus/src/hints.ts","packages/corpus/src/index.ts","packages/corpus/src/leaf.ts","packages/corpus/src/mirror.ts","packages/corpus/src/names.ts","packages/corpus/src/protocol.ts"]} -->
# packages/corpus/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the corpus library that discovers, classifies, scans, names, scores, and evaluates documentation documents for ingestion and retrieval.

## Interface

`packages/corpus/src/index.ts` re-exports the public surface of the modules below.

- `packages/corpus/src/protocol.ts`: `CORPUS_PROTOCOL`, `CORPUS_ROUTES`, `DOC_KINDS`/`DocKind`, `DOC_TIERS`/`DocTier`, `CORPUS_SOURCES`, `CorpusEntry`, `CorpusDocument`, plan/ingest/neardup/reflect/gaps/root/proof/anchor request and response types, bounds such as `MAX_PLAN_ENTRIES` and `MAX_INGEST_DOCUMENTS`, `documentKey`, `sourceUrl`, `isDocKind`, `isDocTier`, and `isCorpusSource`.
- `packages/corpus/src/classify.ts`: `classify`, `hasDocExtension`, `isExcludedSegment`, `DOC_EXTENSIONS`, and `EXCLUDED_SEGMENTS`; it is called by `packages/corpus/src/adapters/github.ts` and `packages/corpus/src/discover.ts`.
- `packages/corpus/src/discover.ts`: `discoverRepos`, `githubSlug`, `repoFromOrigin`, `stripCredentials`, `readEntries`, `hasGitEntry`, `directoryLabel`, `defaultGitRunner`, and the `Checkout`, `Collection`, and `DiscoverResult` types.
- `packages/corpus/src/adapters/github.ts`: `scanGithub`, `defaultGhRunner`, `GhRunner`, and defaults `DEFAULT_GITHUB_MAX_REPOS`, `DEFAULT_GITHUB_CONCURRENCY`, and `DEFAULT_GITHUB_LIST_LIMIT`.
- `packages/corpus/src/adapters/greptile-export.ts`: `scanGreptileExport` and `GREPTILE_TIER`.
- `packages/corpus/src/authority.ts`: `scoreDocument`, `AUTHORITY_WEIGHTS`, `AuthorityInput`, and `FeedbackCounts`.
- `packages/corpus/src/backlog-enumerate.ts`: `classifyRecord` and `enumerateBacklog`.
- `packages/corpus/src/coalesce.ts`: `Coalescer`, `FULL_SWEEP`, `MAX_TRACKED_REPOS`, and `DueSync`.
- `packages/corpus/src/eval.ts`, `packages/corpus/src/eval-lexical.ts`, `packages/corpus/src/eval-live.ts`, and `packages/corpus/src/eval-loop.ts`: `generateGolden`, `scoreRun`, `seededRandom`, `outlineOf`, `createLexicalIndex`, `tokenize`, `runLiveQueries`, `ranksFromSearchReply`, `documentKeyOfUrl`, `scoreLoopRecall`, and `shuffledLoopCases`.
- `packages/corpus/src/names.ts`: `isValidRepo`, `isValidPath`, `localRepoId`, `corpusDocumentName`, `parseCorpusDocumentName`, `isSafeCorpusName`, `isAcceptableFileSource`, `stripRemoteImages`, and `documentRefusal`.
- `packages/corpus/src/leaf.ts`, `packages/corpus/src/mirror.ts`, `packages/corpus/src/hints.ts`, `packages/corpus/src/gitio.ts`, and `packages/corpus/src/guards.ts`: `corpusLeafHex`, `leafRefusal`, `isSha256Hex`, `shortRoot`, `ensureMirror`, `readOrigin`, `mirrorName`, `mirrorPath`, `writeHint`, `readHints`, `defaultGitBytesRunner`, `outputText`, and `isRecord`.

## Contracts

- `classify` in `packages/corpus/src/classify.ts` lowercases and normalises the path, returns `null` for non-document extensions or excluded directory segments, and otherwise returns the first matching kind and tier in its fixed rule order.
- `scoreDocument` in `packages/corpus/src/authority.ts` computes a weighted sum from `AUTHORITY_WEIGHTS`, multiplies by `supersededFactor` when `supersededBy` is non-null, and clamps the result to `0..1`; non-finite or non-positive feedback counts are treated as zero and null or non-finite age uses `unknownRecency`.
- `enumerateBacklog` in `packages/corpus/src/backlog-enumerate.ts` throws when `due !== degraded + neverArrived + healthy` or any count is negative, and returns corpora sorted by name without mutating records.
- `scanGithub` in `packages/corpus/src/adapters/github.ts` returns an empty sorted result with a note when `owner` fails `NAME_PART` or `gh repo list` fails or is unparseable; per-repository failures add entries to `skipped` and mark that `RepoReport.complete` false without aborting other repositories, entries are sorted by `compareEntries`, entries never carry bodies, and bodies are passed only to `onBody`.
- `scanGreptileExport` in `packages/corpus/src/adapters/greptile-export.ts` returns no entries when the requested `maxTier` is below `GREPTILE_TIER`, applies `allowRepos` before `maxRepos`, and records directory read failures in `problems` and notes.
- `documentRefusal` in `packages/corpus/src/names.ts` returns the first of `bad-repo`, `bad-path`, `too-large`, `unsafe-name`, or `empty-document` in that order; `isValidPath` rejects empty, absolute, backslash, control-character, and empty/`.`/`..` segment paths.
- `corpusLeafHex` in `packages/corpus/src/leaf.ts` throws when `leafRefusal` returns `bad-sha256` or `bad-text`; `leafRefusal` rejects hashes that are not 64 lowercase hex characters and repo or path strings containing lone surrogates.
- `writeHint` in `packages/corpus/src/hints.ts` returns a closed `HintWrite` refusal instead of throwing for bad directory, oversized body, full spool, or unwritable spool; `readHints` removes matched hint files whether valid or malformed and leaves non-matching files alone.
- `runLiveQueries` in `packages/corpus/src/eval-live.ts` does not throw, pre-filters queries with the injected `unsafe` callback treating a throwing callback as unsafe, and stops with `aborted: "deadline"` or `"consecutive-failures"` after `LIVE_RUN_DEADLINE_MS` or `LIVE_MAX_CONSECUTIVE_FAILURES`.

## Connections

- Node built-ins: `node:child_process` in `packages/corpus/src/adapters/github.ts`, `packages/corpus/src/discover.ts`, and `packages/corpus/src/gitio.ts`; `node:fs` and `node:path` in `packages/corpus/src/discover.ts`, `packages/corpus/src/adapters/greptile-export.ts`, `packages/corpus/src/hints.ts`, and `packages/corpus/src/mirror.ts`; `node:crypto` in `packages/corpus/src/eval.ts`, `packages/corpus/src/leaf.ts`, `packages/corpus/src/mirror.ts`, and `packages/corpus/src/names.ts`.
- External executables reached only through injected runners: `gh` via `GhRunner` in `packages/corpus/src/adapters/github.ts` and `git` via `GitRunner` and `GitBytesRunner` in `packages/corpus/src/discover.ts` and `packages/corpus/src/gitio.ts`.
- Internal imports include `classify`, `guards`, `names`, `protocol`, `scan`, and `supersession` in the adapters; `protocol` in `packages/corpus/src/authority.ts` and `packages/corpus/src/eval.ts`; `classify` and `names` in `packages/corpus/src/discover.ts`; `eval` in the other eval modules; and `discover` and `gitio` in `packages/corpus/src/mirror.ts`.
- `packages/corpus/src/eval-live.ts` depends on a caller-supplied `fetchImpl`, monotonic `now`, and `unsafe` predicate, and sends to `LIVE_SEARCH_PATH` under the caller-supplied base URL.

## Review notes

- Check any change to `DOC_KINDS`, `DocTier`, or rule order in `packages/corpus/src/classify.ts` against the exhaustive `kindScore` record in `packages/corpus/src/authority.ts` and the closed lists in `packages/corpus/src/protocol.ts`.
- Check changes to `corpusDocumentName` and `parseCorpusDocumentName` in `packages/corpus/src/names.ts` for encode/decode round-tripping of `%` and `/`, the sha-only legacy form, and the `kind.tier.commit` suffix validation.
- Check changes to origin identity, legacy names, or timeout handling in `packages/corpus/src/mirror.ts` for the `fetched`/`unfetched`/`stale`/`absent` result for each failure branch of `ensureMirror`.
- Check changes to `Coalescer` in `packages/corpus/src/coalesce.ts` for debounce versus `maxWaitMs` due calculation, the full-sweep drop rule in `due`, and the `maxTracked` bound in `signal`.
- Check deterministic ordering and seeded sampling in `packages/corpus/src/eval.ts`, `packages/corpus/src/eval-lexical.ts`, and `packages/corpus/src/eval-loop.ts`, and the duplicate-collapse and rerank ordering in `createLexicalIndex`.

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

- `packages/corpus/src/adapters/github.ts`
- `packages/corpus/src/adapters/greptile-export.ts`
- `packages/corpus/src/authority.ts`
- `packages/corpus/src/backlog-enumerate.ts`
- `packages/corpus/src/classify.ts`
- `packages/corpus/src/coalesce.ts`
- `packages/corpus/src/discover.ts`
- `packages/corpus/src/eval-lexical.ts`
- `packages/corpus/src/eval-live.ts`
- `packages/corpus/src/eval-loop.ts`
- `packages/corpus/src/eval.ts`
- `packages/corpus/src/gitio.ts`
- `packages/corpus/src/guards.ts`
- `packages/corpus/src/hints.ts`
- `packages/corpus/src/index.ts`
- `packages/corpus/src/leaf.ts`
- `packages/corpus/src/mirror.ts`
- `packages/corpus/src/names.ts`
- `packages/corpus/src/protocol.ts`
