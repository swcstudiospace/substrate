<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/48)","sourcesHash":"b94759843558f7e16ff339fc3c92f5ce6eb316290103c964f30f3c2dc2dd001e","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements the docs plane's bulk ingest, dataset bookkeeping, freshness tracking, archiving, and offline evaluation harnesses.

## Interface

- `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs` and `nodeMarkdownFs()`, plus `discoverGroups`, `planAllMarkdown`, and `runAllMarkdownIngest` with the `AllMarkdownPlan`, `GroupPlan`, `LeaveOutGroup`, `PlanInput`, and `RunOptions` types. Within the provided source, `runAllMarkdownIngest` consumes `plan.batches` and calls the injected `IngestCall` per batch.
- `packages/mcp-server/src/docs-archive.ts` exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `docsArchiveSource`, `lightragArchiveFromEnv`, `gitAtCommit`, `archiveDocs`, and `verifyArchive`.
- `packages/mcp-server/src/docs-datasets.ts` exports `planningDatasetRegistry`, `knownDatasets`, the version store helpers (`createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `versionsToJson`, `versionsFromJson`), the trigger store helpers (`recordTrigger`, `triggersToJson`, `triggersFromJson`), `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, and the skills-sync tracker (`createSkillsSyncTracker`, `noteSkillsSyncFastForward`, `isSyncLive`).
- `packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-eval-server.ts` exports `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`; `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`. No external callers are shown in the provided source.

## Contracts

- In `packages/mcp-server/src/docs-allmarkdown.ts`, discovery treats children of the repos root as checkouts and children of other roots as worktrees attributed through the `.git` file. Dot-named directories are skipped and counted at discovery, excluded directory names are pruned, milestone paths under `/.planning/milestones/` are counted and never read, and symlinks are skipped. Files are size-checked from stat before any read and again after `stripRemoteImages`; a page over `INGEST_PAGE_MAX_BYTES` at either stage is never gated or sent. Clean pages are deduplicated by raw-byte sha256 within one group, first copy in unit order winning. Gate-refused pages are never sent and appear in the leave-out output with path, rule names, and hash only. `runAllMarkdownIngest` throws when `apply` is set without an ingest call, returns 0 on a dry run or a clean apply, and returns 1 when any batch is refused or any page fails; a refused batch stops its group while other groups continue. Report files are written with directory mode `0o700` and file mode `0o600`.
- In `packages/mcp-server/src/docs-archive.ts`, `archiveDocs` refuses a null directory, a missing state file, zero baseline queries, non-unique or unsafe dataset or query names, and a non-empty target directory; `preflight` also calls `refusedMount`. Nothing is written until all plane reads succeed, and the manifest is written last. `gitAtCommit` returns null unless the commit matches `/^[0-9a-f]{7,40}$/` and the path is repo-relative without `..`. `verifyArchive` fails on a missing or malformed manifest, on any listed file whose length or sha256 differs, on unsafe listed paths, and on any unlisted file present on disk.
- In `packages/mcp-server/src/docs-datasets.ts`, `recordVersion` keeps the last five versions per dataset (`DATASET_VERSION_RETENTION`) and `versionsFromJson` skips malformed rows. `triggersFromJson` reads only named datasets, scans at most `TRIGGER_SCAN_MAX` rows from the tail, and requires parseable dates with fields within `TRIGGER_FIELD_MAX`. `DatasetListCache` holds a successful list for `DATASET_LIST_TTL_MS`, never holds a failed list, shares one in-flight fetch, and `invalidate` bumps a generation counter so a superseded fetch does not refill the cache. `resolveDatasets` creates a dataset only on a name miss and invalidates the list source after a create.
- In `packages/mcp-server/src/docs-freshness.ts`, `evaluateFreshness` judges only the newest accepted trigger per dataset by `received_at`; a trigger counts as resolved when a retained version carries both its commit and content hash, or when the full retained history is newer than it. Ages are clamped at zero. `applyLagActions` persists the marker before emitting a breach warning and sets `warned` only after the emit succeeds; a recovery deletes the marker only after a successful emit. `LagSettler.settle` starts at most one background pass and suppresses datasets inside their retry interval.

## Connections

- `packages/mcp-server/src/docs-allmarkdown.ts` depends on `findingRules`, `batchPagesForIngest`, `extractPlanningGraphHint`, `isPlanningPage`, and `INGEST_PAGE_MAX_BYTES` from `packages/mcp-server/src/docs-ingest.ts`, on `stripRemoteImages` from `@​substrate/corpus`, and on `planningSessionId` and `nodePlanningFs` from the planning modules.
- `packages/mcp-server/src/docs-archive.ts` depends on `changeSha` and `loadIngestRecords` from `packages/mcp-server/src/docs-ingest.ts`, `listDatasets` from `packages/mcp-server/src/docs-datasets.ts`, `refusedMount` from `packages/mcp-server/src/ledger-archive.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and wire types from `packages/mcp-server/src/planes/docs-wire.ts`.
- `packages/mcp-server/src/docs-eval-server.ts` depends on `Substrate` from `packages/mcp-server/src/service.ts`, `searchDocs` from `packages/mcp-server/src/docs-search.ts`, and the lexical index and rank readers from `@​substrate/corpus`. `packages/mcp-server/src/docs-golden.ts` depends on `searchDocs`, `DocsPlaneFake` from `packages/mcp-server/src/docs-plane-fake.ts`, and `datasetIdentity` from `packages/mcp-server/src/dataset-identity.ts`.

## Review notes

- Check any change to the gate composition string in `inspectCandidate` in `packages/mcp-server/src/docs-allmarkdown.ts` against the composition `docs-ingest.ts` uses, and confirm refused pages still carry no page text into `leave-out.json`.
- Check worktree attribution in `attribute` and unit ordering in `discoverGroups`: both determine which copy of a duplicated page is sent and under which dataset.
- Check path handling in `packages/mcp-server/src/docs-archive.ts` when `SAFE_NAME`, `safeRepoPath`, `safeArchivePath`, or the manifest walk changes, and confirm `writeArchive` still writes the manifest last.
- Check `DatasetListCache.invalidate` and the generation guard together; a create or a failed list must not leave a stale list servable.
- Check freshness changes for the retry and marker-ordering sequence in `applyLagActions`: a failed emit must leave the transition retryable.
- Treat `packages/mcp-server/src/docs-eval-server.ts` and `packages/mcp-server/src/docs-golden.ts` as pipeline harnesses: their lexical retrieval exercises production search code after the plane, not embedding quality.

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
