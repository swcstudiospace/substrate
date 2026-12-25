<!-- openwiki:v1 {"module":"packages/corpus/src (1/2)","sourcesHash":"7db7b15cea11677e8162302bae33fbad1c546c3dc6e43a899c1e89cbeb324fcd","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/corpus/src/adapters/github.ts","packages/corpus/src/adapters/greptile-export.ts","packages/corpus/src/authority.ts","packages/corpus/src/backlog-enumerate.ts","packages/corpus/src/classify.ts","packages/corpus/src/coalesce.ts","packages/corpus/src/discover.ts","packages/corpus/src/eval-lexical.ts","packages/corpus/src/eval-live.ts","packages/corpus/src/eval-loop.ts","packages/corpus/src/eval.ts","packages/corpus/src/gitio.ts","packages/corpus/src/guards.ts","packages/corpus/src/hints.ts","packages/corpus/src/index.ts","packages/corpus/src/leaf.ts","packages/corpus/src/mirror.ts","packages/corpus/src/names.ts","packages/corpus/src/protocol.ts"]} -->
# packages/corpus/src (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements corpus discovery, classification, naming, authority scoring, synchronisation coalescing, and retrieval evaluation under `packages/corpus/src`.

## Interface

- `packages/corpus/src/index.ts` re-exports the modules shown here and additional modules whose contents are not in this excerpt.
- `packages/corpus/src/protocol.ts` exports `CORPUS_PROTOCOL`, `CORPUS_ROUTES`, `DOC_KINDS`, `DOC_TIERS`, `CORPUS_SOURCES`, request/response interfaces, limits, `documentKey`, `sourceUrl`, `isDocKind`, `isDocTier`, and `isCorpusSource`.
- `packages/corpus/src/classify.ts` exports `classify`, `hasDocExtension`, `isExcludedSegment`, `DOC_EXTENSIONS`, and `EXCLUDED_SEGMENTS`; it is called by `packages/corpus/src/adapters/github.ts` and `packages/corpus/src/discover.ts`.
- `packages/corpus/src/discover.ts` exports `discoverRepos`, `readEntries`, `hasGitEntry`, `githubSlug`, `repoFromOrigin`, `stripCredentials`, `directoryLabel`, and `defaultGitRunner`.
- `packages/corpus/src/adapters/github.ts` exports `scanGithub`, `defaultGhRunner`, `GhRunner`, and defaults for repository count, concurrency, and list limit.
- `packages/corpus/src/adapters/greptile-export.ts` exports `scanGreptileExport` and `GREPTILE_TIER`.
- `packages/corpus/src/authority.ts` exports `scoreDocument` and `AUTHORITY_WEIGHTS`. `packages/corpus/src/backlog-enumerate.ts` exports `classifyRecord` and `enumerateBacklog`. `packages/corpus/src/coalesce.ts` exports `Coalescer`, `FULL_SWEEP`, and `MAX_TRACKED_REPOS`.
- `packages/corpus/src/eval.ts` exports `generateGolden`, `withCopyGroups`, `outlineOf`, `plainText`, `wordsOf`, `seededRandom`, `recallAtK`, `mrr`, `percentile`, and `scoreRun`. `packages/corpus/src/eval-lexical.ts` exports `tokenize` and `createLexicalIndex`; `packages/corpus/src/eval-live.ts` exports `runLiveQueries`, `ranksFromSearchReply`, and `documentKeyOfUrl`; `packages/corpus/src/eval-loop.ts` exports `shuffledLoopCases` and `scoreLoopRecall`.
- `packages/corpus/src/names.ts` exports validation, naming, and refusal helpers including `isValidRepo`, `isValidPath`, `localRepoId`, `corpusDocumentName`, `parseCorpusDocumentName`, and `documentRefusal`. `packages/corpus/src/leaf.ts` exports `corpusLeafHex`, `leafRefusal`, `isSha256Hex`, and `shortRoot`. `packages/corpus/src/hints.ts` exports `writeHint` and `readHints`. `packages/corpus/src/mirror.ts` exports `ensureMirror`, `readOrigin`, `mirrorName`, and `mirrorPath`. `packages/corpus/src/gitio.ts` exports `defaultGitBytesRunner` and `outputText`. `packages/corpus/src/guards.ts` exports `isRecord`.

## Contracts

- `classify` in `packages/corpus/src/classify.ts` lowercases paths, rejects non-document extensions and excluded directories, applies `.planning` rules before general rules, and returns `null` for non-candidates.
- `scoreDocument` in `packages/corpus/src/authority.ts` combines tier, kind, recency, and feedback terms, multiplies by `0.4` when `supersededBy` is non-null, and clamps the result to `0..1`. Non-finite or negative feedback counts are treated as zero; null or non-finite age uses `unknownRecency`.
- `enumerateBacklog` in `packages/corpus/src/backlog-enumerate.ts` throws when `due !== degraded + neverArrived + healthy` or any count is negative.
- `scanGithub` in `packages/corpus/src/adapters/github.ts` returns empty results with a note for an invalid owner or failed listing, records per-repository failures in `skipped` and incomplete `RepoReport` values, skips archived and `skipRepos` entries, caps selected repositories, and validates paths, symlink mode, empty files, and size before fetching blobs.
- `scanGreptileExport` in `packages/corpus/src/adapters/greptile-export.ts` returns no entries when requested `maxTier` is below `GREPTILE_TIER`, applies `allowRepos` before `maxRepos`, and records invalid paths and load failures through `SkipLog`.
- `Coalescer` in `packages/corpus/src/coalesce.ts` clamps `debounceMs` to at least `0`, `maxWaitMs` to at least `debounceMs`, and `maxTracked` to at least `1`; `due` marks returned bursts running and, for a full sweep, deletes covered non-running pending entries whose `lastAtMs <​= atMs`.
- `corpusLeafHex` in `packages/corpus/src/leaf.ts` throws for non-lowercase-hex SHA-256 values or lone surrogates. `documentRefusal` in `packages/corpus/src/names.ts` returns the first applicable refusal among `bad-repo`, `bad-path`, `too-large`, `unsafe-name`, and `empty-document`.
- `writeHint` in `packages/corpus/src/hints.ts` returns closed `HintWrite` refusals instead of throwing for invalid directories, oversized bodies, full spools, and unwritable spools. `ensureMirror` in `packages/corpus/src/mirror.ts` returns closed `MirrorState` variants for fetched, unfetched, stale, and absent mirrors.
- `runLiveQueries` in `packages/corpus/src/eval-live.ts` pre-filters queries through `unsafe`, treats a throwing `unsafe` check as unsafe, counts ranked, degraded, and failed replies separately, and stops on deadline or consecutive failures.

## Connections

- `packages/corpus/src/adapters/github.ts` depends on `classify`, `guards`, `names`, `protocol`, `scan`, and `supersession`, and runs `gh` through an injected `GhRunner` defaulting to `node:child_process` `execFile`.
- `packages/corpus/src/adapters/greptile-export.ts` depends on `discover`, `names`, `protocol`, `scan`, and `supersession`, using `node:fs` and `node:path`.
- `packages/corpus/src/discover.ts` depends on `classify` and `names`, and runs `git` through an injected `GitRunner` defaulting to `spawnSync`. `packages/corpus/src/mirror.ts` depends on `discover` and `gitio`.
- `packages/corpus/src/eval-lexical.ts` and `packages/corpus/src/eval-loop.ts` depend on `eval.ts`; `packages/corpus/src/eval-live.ts` depends on `guards.ts` and `eval.ts`.
- `packages/corpus/src/hints.ts` depends on `guards.ts` and `node:fs`; `packages/corpus/src/leaf.ts` and `packages/corpus/src/names.ts` use `node:crypto`.

## Review notes

- Check closed lists and `Record<​DocKind, number>` completeness in `packages/corpus/src/protocol.ts` and `packages/corpus/src/authority.ts` when kinds or tiers change.
- Check rule ordering in `packages/corpus/src/classify.ts`, especially `.planning`, digest, agents, ADR, runbook, docs, and readme precedence.
- Check round-tripping between `corpusDocumentName` and `parseCorpusDocumentName` in `packages/corpus/src/names.ts`, and leaf encoding changes against `CORPUS_LEAF_DOMAIN` in `packages/corpus/src/leaf.ts`.
- Check concurrency, cap, skip, and truncation handling in `packages/corpus/src/adapters/github.ts`, worktree/clone collapsing and duplicate labels in `packages/corpus/src/discover.ts`, and origin identity changes in `packages/corpus/src/mirror.ts`.
- Check deterministic ordering, duplicate grouping, and sampling in `packages/corpus/src/eval.ts`, and lock, stale-lock, and spool-bound handling in `packages/corpus/src/hints.ts`.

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
