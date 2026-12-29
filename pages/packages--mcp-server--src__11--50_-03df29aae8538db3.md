<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/50)","sourcesHash":"e54f50f03ed2a38f95242dac9f1ca9d7907419826fd3f5a39e77ef2ca8acb668","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements docs-plane sweeps, archiving, dataset and freshness bookkeeping, and offline search-evaluation harnesses.

## Interface

- `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, and plan/report types. `runAllMarkdownIngest` consumes a supplied `AllMarkdownPlan` and an optional `IngestCall`; nothing in the shown source calls `planAllMarkdown`.
- `packages/mcp-server/src/docs-archive.ts` exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `lightragArchiveFromEnv`, `docsArchiveSource`, `gitAtCommit`, `archiveDocs`, `verifyArchive`, and archive types. Internally `docsArchiveSource` delegates dataset listing to `listDatasets` from `packages/mcp-server/src/docs-datasets.ts`.
- `packages/mcp-server/src/docs-datasets.ts` exports `SKILLS_DATASET`, `planningDatasetRegistry`, `knownDatasets`, version/trigger store helpers and JSON converters, `lightragSearchDatasets`, `pinsFromVersions`, `pinsByName`, `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, and skills-sync tracker functions.
- `packages/mcp-server/src/docs-freshness.ts` exports gauge names, `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, freshness-state JSON converters, `planLagTransitions`, lag-event builders, `applyLagActions`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-eval-server.ts` exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`.
- `packages/mcp-server/src/docs-golden.ts` exports `GOLDEN_SOURCE_HOST`, `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`.

## Contracts

- `packages/mcp-server/src/docs-allmarkdown.ts` checks raw size before reading, computes SHA-256 from raw bytes, deduplicates clean pages by hash within a group in inspected order, and batches only unique clean pages for known datasets. Files classified `refused` produce leave-out entries containing path, rule names, and hash. `runAllMarkdownIngest` throws when `apply` is true without an ingest function, writes outputs before sending, returns `0` for a dry run, stops a group after a refused batch while continuing other groups, and returns `1` if any batch was refused or page failed.
- `packages/mcp-server/src/docs-archive.ts` returns `{ ok: false, reason }` for missing configuration, preflight failures, failed plane/state reads, empty dataset lists, unsafe dataset/query names, or duplicate names. `gitAtCommit` returns `null` unless the commit matches its pattern and the path passes `safeRepoPath`. `verifyArchive` reports mismatches for malformed/missing manifests, unsafe listed paths, non-files, length or hash differences, and unlisted files.
- `packages/mcp-server/src/docs-datasets.ts` retains five versions and twenty accepted triggers per dataset, scans at most `TRIGGER_SCAN_MAX` stored trigger rows, skips malformed stored rows, and keeps the first `received_at` for a repeated trigger commit/hash pair. `DatasetListCache` caches only successful lists until expiry, drops its hold on failure or `invalidate`, and prevents an older-generation fetch from refilling the cache.
- `packages/mcp-server/src/docs-freshness.ts` clamps negative ages to zero, ignores unparseable timestamps when finding the newest ingest, and treats a waiting trigger as resolved when a retained version matches both commit and content hash or when a full retained history is newer than the trigger. `applyLagActions` persists breach markers before emitting and sets `warned` only after successful delivery; recovery deletes markers only after the shown success path.

## Connections

These files depend on `stripRemoteImages`, lexical/corpus helpers, and dataset constants from `@​substrate/corpus`; on ingest, search, config, service, redaction, planning, ledger-archive, and docs-wire modules in the same package; and on Node `crypto`, `child_process`, `fs`, `path`, and `url` APIs, plus `zod` in `packages/mcp-server/src/docs-archive.ts`.

## Review notes

Check ordering and counting in the all-markdown walk, gate composition, and dedup path; manifest path handling and write ordering in the archive; cache generation/invalidation and backend-filtered pin selection in datasets; trigger-resolution and marker retry behavior in freshness; and fake-plane ordering, candidate caps, and citation-to-key mapping in the evaluation harnesses.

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

- `packages/mcp-server/src/docs-allmarkdown.ts`
- `packages/mcp-server/src/docs-archive.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-eval-server.ts`
- `packages/mcp-server/src/docs-freshness.ts`
- `packages/mcp-server/src/docs-golden.ts`
