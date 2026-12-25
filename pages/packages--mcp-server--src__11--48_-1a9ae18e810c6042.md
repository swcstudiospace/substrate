<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/48)","sourcesHash":"23a1a2939d6d4974ea5b80946642203560902355c23e147330a0871e2ce51287","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts","packages/mcp-server/src/docs-index/chunk.ts","packages/mcp-server/src/docs-index/fake-embedder.ts","packages/mcp-server/src/docs-index/index.ts","packages/mcp-server/src/docs-index/ingest.ts","packages/mcp-server/src/docs-index/repo-datasets.ts","packages/mcp-server/src/docs-index/store.ts"]} -->
# packages/mcp-server/src (11/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the docs plane's archiving, dataset bookkeeping, freshness evaluation, offline test harnesses, and self-hosted document index.

## Interface

- `packages/mcp-server/src/docs-archive.ts` exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `lightragArchiveFromEnv`, `docsArchiveSource`, `gitAtCommit`, `archiveDocs`, and `verifyArchive`, plus `DocsArchiveSource`, `ArchiveDeps`, `ArchiveResult`, `ArchivedPageCheck`, and `ArchiveVerdict`. `docsArchiveSource` wraps `listDatasets` from `packages/mcp-server/src/docs-datasets.ts` with local `listDocuments` and `retrieveChunks` implementations.
- `packages/mcp-server/src/docs-datasets.ts` exports `planningDatasetRegistry`, `knownDatasets`, version-store helpers (`createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `versionsToJson`, `versionsFromJson`), pin helpers (`lightragSearchDatasets`, `pinsFromVersions`, `pinsByName`), trigger-store helpers (`createTriggerStore`, `recordTrigger`, `triggersToJson`, `triggersFromJson`), `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, and the skills-sync tracker (`createSkillsSyncTracker`, `noteSkillsSyncFastForward`, `isSyncLive`).
- `packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`; `packages/mcp-server/src/docs-eval-server.ts` exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`. Both call `searchDocs` from `packages/mcp-server/src/docs-search.ts`; the latter also constructs `Substrate` from `packages/mcp-server/src/service.ts`.
- `packages/mcp-server/src/docs-index/chunk.ts` exports `chunkMarkdown` and size limits; `packages/mcp-server/src/docs-index/index.ts` exports `createDocsIndex` and `docIndexDocumentId`; `packages/mcp-server/src/docs-index/ingest.ts` exports `ingestIntoDocIndex`, `pageTitle`, and `namedDataset`; `packages/mcp-server/src/docs-index/store.ts` exports `memoryDocIndexStore`, `bunDocIndexStore`, `fuseRanks`, and `hasIterativeScan`; `packages/mcp-server/src/docs-index/repo-datasets.ts` exports `datasetsByOrigin` and `recallDatasets`; `packages/mcp-server/src/docs-index/fake-embedder.ts` exports `fakeVector` and `fakeEmbedder`.

## Contracts

- `archiveDocs` returns `{ok:false}` without writing when the directory or state file is unset, the state file is missing, queries are empty, query ids are duplicated or fail `SAFE_NAME`, or `refusedMount` refuses the target. `gather` completes all plane reads, baseline retrievals, and page checks before `writeArchive` runs; `writeArchive` writes sorted files with mode `0o600` under directories with mode `0o700`, then writes `manifest.json` last. `verifyArchive` checks each manifest entry for path containment, regular-file status, byte length, and sha256, and flags any unlisted file found by `walk`.
- `retrieveChunks` in `packages/mcp-server/src/docs-archive.ts` throws on an empty `datasetIds` list. `listDocuments` stops after 100 pages of 100 and returns failure past that cap. `pageCheck` sets `match` only when a recorded ingest entry exists, git bytes exist, and the recomputed `changeSha` equals the recorded sha.
- `recordVersion` keeps the last 5 versions per dataset; `recordTrigger` keeps the last 20, deduplicating on commit plus content hash while preserving the first `received_at`. `versionsFromJson` and `triggersFromJson` skip malformed rows; `triggersFromJson` reads only named datasets via `Object.hasOwn` and scans at most 80 tail rows. `DatasetListCache.list` holds a successful list for 60 seconds, never holds a failure, shares one in-flight fetch, and `invalidate` bumps a generation counter so a stale fetch cannot refill the cache.
- `evaluateFreshness` clamps freshness and lag at zero, judges only the newest trigger by `received_at`, and treats a trigger as resolved when a retained version matches both commit and hash or when the full version store has rolled past it. `applyLagActions` persists an unwarned marker before emitting a breach, sets `warned` only after delivery succeeds, and deletes a recovery marker only after its event is delivered; `stored:false` counts as failure. `LagSettler.settle` runs at most one background pass and suppresses retries per dataset for `LAG_RETRY_MS`.
- `createDocsIndex.write` refuses pages over 2000 chunks, non-corpus pages that name their own document id, embedding answers with wrong vector count, non-finite values, wrong width, a model change mid-page, or exceeding the page time budget. `retrieve` truncates the question to 2000 characters, falls back to lexical-only with a `lexicalOnly` reason when the query embedding is unusable, and converts store or embedder throws into `{ok:false}` results.
- `ingestIntoDocIndex` refuses unauthenticated calls, unknown datasets, and `expected_version` conflicts before writing; after a page failure, later pages for the same source URL in the same call are failed without writing, and if every result failed it refuses with the first error.

## Connections

- Both archive and dataset modules build plane requests with a local `callPlane` over a `FetchLike` from `packages/mcp-server/src/planes/docs-wire.ts` or `packages/mcp-server/src/planes/lightrag.ts`, and parse responses with local `readString`, `readNumber`, and `dataOf` helpers.
- `packages/mcp-server/src/docs-archive.ts` depends on `changeSha` and `loadIngestRecords` from `packages/mcp-server/src/docs-ingest.ts`, `stripRemoteImages` from `@​substrate/corpus`, `refusedMount` from `packages/mcp-server/src/ledger-archive.ts`, and `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/docs-datasets.ts` and `packages/mcp-server/src/docs-index/repo-datasets.ts` depend on `gitLayout` and `repoOf` from `packages/mcp-server/src/planning/checkout.ts`; `packages/mcp-server/src/docs-freshness.ts` imports the version and trigger stores from `packages/mcp-server/src/docs-datasets.ts`.
- `packages/mcp-server/src/docs-index/store.ts` takes a `SQL` handle from `bun` for `bunDocIndexStore`; the Postgres `put` deletes and reinserts the document and its chunks inside one `sql.begin` transaction, while `memoryDocIndexStore` replaces the whole document in a `Map`.

## Review notes

- Check any change to `SAFE_NAME`, `safeArchivePath`, or `safeRepoPath` against path traversal through dataset names, query ids, document names, and manifest entries, and confirm `writeArchive` still writes the manifest after all listed files.
- Check redaction coverage in `documentEntry`, `citationEntry`, and `pageCheck` when new fields are added to archive output, since `inventory/_datasets.json`, per-dataset inventories, `baseline/*.json`, and `pages.json` are built from plane-supplied strings.
- Check `DatasetListCache` changes for the generation guard and copy-on-return behaviour, and `resolveDatasets` for invalidating the list source after a create.
- Check backend filtering in `latestVersionFor`, `pinsFromVersions`, and `pinsByName`: a version recorded under one backend must not produce pins or replay completion for another.
- Check `fuseRanks` deduplication: it keys on source URL plus ordinal and additionally drops a later hit whose last two URL segments and content match an earlier hit, which affects which copy of duplicated text is served.
- Check `chunkMarkdown` against front matter, fenced blocks, and heading-only runs, since `pageTitle` and chunk `headingPath` values derive from its block splitting.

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

- `packages/mcp-server/src/docs-archive.ts`
- `packages/mcp-server/src/docs-datasets.ts`
- `packages/mcp-server/src/docs-eval-server.ts`
- `packages/mcp-server/src/docs-freshness.ts`
- `packages/mcp-server/src/docs-golden.ts`
- `packages/mcp-server/src/docs-index/chunk.ts`
- `packages/mcp-server/src/docs-index/fake-embedder.ts`
- `packages/mcp-server/src/docs-index/index.ts`
- `packages/mcp-server/src/docs-index/ingest.ts`
- `packages/mcp-server/src/docs-index/repo-datasets.ts`
- `packages/mcp-server/src/docs-index/store.ts`
