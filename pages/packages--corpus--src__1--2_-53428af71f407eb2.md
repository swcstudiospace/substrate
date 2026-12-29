<!-- openwiki:v1 {"module":"packages/corpus/src (1/2)","sourcesHash":"03f9d769b7a4d38fc893764263ebb79888df1bb1fa3e25f787033c55588928f0","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/corpus/src/adapters/github.ts","packages/corpus/src/adapters/greptile-export.ts","packages/corpus/src/authority.ts","packages/corpus/src/backlog-enumerate.ts","packages/corpus/src/classify.ts","packages/corpus/src/coalesce.ts","packages/corpus/src/discover.ts","packages/corpus/src/eval-lexical.ts","packages/corpus/src/eval-live.ts","packages/corpus/src/eval-loop.ts","packages/corpus/src/eval.ts","packages/corpus/src/gitio.ts","packages/corpus/src/guards.ts","packages/corpus/src/hints.ts","packages/corpus/src/index.ts","packages/corpus/src/leaf.ts","packages/corpus/src/mirror.ts","packages/corpus/src/names.ts","packages/corpus/src/protocol.ts"]} -->
# packages/corpus/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

`packages/corpus/src` defines the corpus document model and implements path classification, repository discovery, external scans, authority scoring, change coalescing, mirroring, validation, proofs, and retrieval evaluation.

## Interface

- `packages/corpus/src/protocol.ts` exports `CORPUS_PROTOCOL`, `CORPUS_DATASET`, `CORPUS_ROUTES`, closed lists including `DOC_KINDS`, `DOC_TIERS`, and `CORPUS_SOURCES`, types including `CorpusEntry`, `CorpusDocument`, `CorpusScope`, and plan, ingest, neardup, reflect, gaps, root, proof, and anchor payloads, plus `documentKey`, `sourceUrl`, `isDocKind`, `isDocTier`, and `isCorpusSource`.
- `packages/corpus/src/classify.ts` exports `classify`, `hasDocExtension`, `isExcludedSegment`, `DOC_EXTENSIONS`, and `EXCLUDED_SEGMENTS`; it is called by `packages/corpus/src/adapters/github.ts` and `packages/corpus/src/discover.ts`.
- `packages/corpus/src/adapters/github.ts` exports `scanGithub`, `defaultGhRunner`, `GhRunner`, `GithubScanOptions`, and default limits; `packages/corpus/src/adapters/greptile-export.ts` exports `scanGreptileExport`, `GreptileScanOptions`, and `GREPTILE_TIER`.
- `packages/corpus/src/discover.ts` exports `discoverRepos`, `defaultGitRunner`, `githubSlug`, `repoFromOrigin`, `stripCredentials`, `readEntries`, `hasGitEntry`, and `directoryLabel`; `packages/corpus/src/adapters/greptile-export.ts` calls `readEntries`.
- `packages/corpus/src/authority.ts` exports `scoreDocument`, `AUTHORITY_WEIGHTS`, `AuthorityInput`, and `FeedbackCounts`. `packages/corpus/src/backlog-enumerate.ts` exports `classifyRecord` and `enumerateBacklog`. `packages/corpus/src/coalesce.ts` exports `Coalescer`, `FULL_SWEEP`, and `MAX_TRACKED_REPOS`.
- `packages/corpus/src/names.ts` exports path, repository, and document-name validation and construction, including `isValidRepo`, `isValidPath`, `localRepoId`, `corpusDocumentName`, `parseCorpusDocumentName`, `isSafeCorpusName`, `stripRemoteImages`, and `documentRefusal`. `packages/corpus/src/guards.ts` exports `isRecord`.
- `packages/corpus/src/gitio.ts` exports `defaultGitBytesRunner`, `outputText`, and `TIMED_OUT_CODE`; `packages/corpus/src/mirror.ts` exports `readOrigin`, `mirrorName`, `mirrorPath`, and `ensureMirror`. `packages/corpus/src/hints.ts` exports `writeHint` and `readHints`.
- `packages/corpus/src/leaf.ts` exports `corpusLeafHex`, `leafRefusal`, `isSha256Hex`, and `shortRoot`. Evaluation exports include `generateGolden`, `scoreRun`, and `outlineOf` in `packages/corpus/src/eval.ts`; `createLexicalIndex` and `tokenize` in `packages/corpus/src/eval-lexical.ts`; `runLiveQueries` and `ranksFromSearchReply` in `packages/corpus/src/eval-live.ts`; and `scoreLoopRecall` in `packages/corpus/src/eval-loop.ts`.
- `packages/corpus/src/index.ts` re-exports the shown modules and additional modules whose contents were not shown.

## Contracts

`classify` in `packages/corpus/src/classify.ts` lowercases and normalises a path, returns `null` for non-document extensions or excluded directory segments, and applies its rules in source order. `scoreDocument` in `packages/corpus/src/authority.ts` combines tier, kind, recency, and feedback terms, multiplies by `supersededFactor` when `supersededBy` is non-null, and clamps the result to `0..1`; non-finite or non-positive feedback counts become zero. `enumerateBacklog` in `packages/corpus/src/backlog-enumerate.ts` throws when `due !== degraded + neverArrived + healthy` or any count is negative. `corpusLeafHex` in `packages/corpus/src/leaf.ts` throws for the refusal cases returned by `leafRefusal`. `ensureMirror` in `packages/corpus/src/mirror.ts` returns closed `MirrorState` variants rather than throwing for the handled origin, clone, fetch, and directory cases shown. `writeHint` in `packages/corpus/src/hints.ts` returns a closed `HintWrite` refusal union for the handled cases shown. `runLiveQueries` in `packages/corpus/src/eval-live.ts` counts ranked, degraded, and invalid outcomes and returns early on its deadline or consecutive-failure limit.

## Connections

The shown code depends on Node built-ins `node:child_process`, `node:fs`, `node:path`, and `node:crypto`. Internal dependencies include `classify.ts`, `names.ts`, `guards.ts`, `protocol.ts`, `discover.ts`, `gitio.ts`, `eval.ts`, and imports from `scan.ts` and `supersession.ts`, whose implementations were not shown. `packages/corpus/src/adapters/github.ts` invokes `gh` through an injectable `GhRunner`; `packages/corpus/src/discover.ts` and `packages/corpus/src/gitio.ts` invoke `git` through injectable runners; `packages/corpus/src/eval-live.ts` uses caller-supplied `fetchImpl`, `now`, and `unsafe` functions.

## Review notes

Check closed lists and literal route, kind, tier, source, status, and refusal values in `packages/corpus/src/protocol.ts` and `packages/corpus/src/names.ts` together with every switch, map, and parser that consumes them. Check ordering and boundary behaviour in `classify`, backlog counting, coalescer due selection, lexical ranking, golden-query sampling, and percentile calculation. Check that adapters preserve per-repository completeness, skipped reasons, sorting, caps, and callback behaviour when limits or failure branches change. Check credential-bearing strings, spawned-process argument vectors, path validation, and mirror-origin identity handling in `github.ts`, `discover.ts`, `gitio.ts`, `mirror.ts`, and `eval-live.ts` before altering inputs or error paths.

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
