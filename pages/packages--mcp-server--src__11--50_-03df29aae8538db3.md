<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/50)","sourcesHash":"b94759843558f7e16ff339fc3c92f5ce6eb316290103c964f30f3c2dc2dd001e","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements bulk markdown ingest, dataset and version bookkeeping, checksummed docs archiving, freshness and trigger-lag reporting, and offline search-evaluation harnesses for the docs plane.

## Interface

- `packages/mcp-server/src/docs-allmarkdown.ts`: exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, and plan/report types. Within the shown source, `planAllMarkdown` calls `discoverGroups` output via `PlanInput`; `runAllMarkdownIngest` consumes `plan.batches` and the injected `IngestCall`.
- `packages/mcp-server/src/docs-archive.ts`: exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `lightragArchiveFromEnv`, `gitAtCommit`, `docsArchiveSource`, `archiveDocs`, `verifyArchive`, and archive types. `archiveDocs` uses `DocsArchiveSource`; `docsArchiveSource` adapts `listDatasets` from `packages/mcp-server/src/docs-datasets.ts`.
- `packages/mcp-server/src/docs-datasets.ts`: exports `SKILLS_DATASET`, `planningDatasetRegistry`, `knownDatasets`, version-store helpers (`recordVersion`, `latestVersion`, `latestVersionFor`, `pinsFromVersions`, `pinsByName`, `versionsToJson`, `versionsFromJson`), trigger-store helpers (`recordTrigger`, `triggersToJson`, `triggersFromJson`), `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, and skills-sync tracker helpers (`createSkillsSyncTracker`, `noteSkillsSyncFastForward`, `isSyncLive`).
- `packages/mcp-server/src/docs-freshness.ts`: exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, `LagSettler`, and gauge/retry constants.
- `packages/mcp-server/src/docs-eval-server.ts`: exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, `evalKeyOfUrl`. Its search functions call `Substrate.searchDocs` or `searchDocs` directly.
- `packages/mcp-server/src/docs-golden.ts`: exports `GOLDEN_SOURCE_HOST`, `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, `searchGoldenOffline`, which calls `searchDocs` against `DocsPlaneFake`.

## Contracts

- In `packages/mcp-server/src/docs-allmarkdown.ts`, size is checked from stat before reading and again on the stripped body; over-cap, unreadable, and gate-refused candidates produce no `IngestPage`. Dedup is by raw-byte SHA-256 within one group in unit order. Groups with unknown datasets get status `skipped-unknown-dataset` and no batches. `runAllMarkdownIngest` throws if `apply` is true without an ingest function, sends nothing on dry run, stops a group after a refused batch while continuing other groups, and returns `1` if any batch was refused or any page failed. State directory is mode `0700`; written files are `0600`.
- In `packages/mcp-server/src/docs-archive.ts`, `archiveDocs` returns `{ok:false}` for unset dir/state file, preflight failures, or gather failures before `writeArchive` is reached. `verifyArchive` rejects missing/malformed manifests, unsafe paths, non-regular files, length or SHA-256 mismatches, and unlisted files. `gitAtCommit` returns `null` unless the commit matches its regex and the path is relative without `..` segments or a leading `-`.
- In `packages/mcp-server/src/docs-datasets.ts`, `recordVersion` keeps the last five versions per dataset; `versionsFromJson` and `triggersFromJson` skip malformed rows without throwing. `DatasetListCache` holds successful lists for `DATASET_LIST_TTL_MS`, drops the hold on failure or `invalidate()`, and shares one in-flight fetch. `resolveDatasets` creates only on name-miss unless `createOnMiss` is false.
- In `packages/mcp-server/src/docs-freshness.ts`, freshness and lag seconds are clamped at zero; a trigger counts as resolved when a retained version matches both commit and content hash, or when the full version store has rolled past it. `applyLagActions` persists breach markers before emitting and marks `warned` only after successful delivery; failures are collected, not thrown. `LagSettler.settle` starts at most one background pass and enforces retry intervals and emit deadlines.

## Connections

These files depend on `packages/mcp-server/src/docs-ingest.ts` (`findingRules`, `INGEST_PAGE_MAX_BYTES`, `batchPagesForIngest`, `changeSha`, `loadIngestRecords`), `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/service.ts`, `packages/mcp-server/src/planes/docs-wire.ts`, `packages/mcp-server/src/planning/checkout.ts`, `packages/mcp-server/src/ledger-archive.ts` (`refusedMount`), `packages/mcp-server/src/redact.ts`, `@​substrate/corpus` (`stripRemoteImages`, lexical index and document-key helpers), `zod`, and Node `fs`, `child_process`, `crypto`, `path`, and `url` modules.

## Review notes

- Check that cap, dedup, and gate ordering in `inspectCandidate` matches the guarded ingest composition, and that refused entries in `leave-out.json` still contain only path, rule names, and hash.
- Check dataset attribution and identity mapping: worktree-to-repo attribution in `docs-allmarkdown.ts`, planning registry fallback in `docs-datasets.ts`, and the `lightrag::` record keys built in `docs-golden.ts` must stay consistent, since a mismatch silently misfiles or misattributes pages.
- Check cache generation handling in `DatasetListCache` and state-file round-trips (`versionsFromJson`, `triggersFromJson`, `freshnessStateFromJson`) for retention limits and skipped-row behaviour.
- Check archive path handling (`safeRepoPath`, `safeArchivePath`, manifest walk) and file modes when touching `docs-archive.ts` or the all-markdown writer.
- Check that eval harnesses (`docs-eval-server.ts`, `docs-golden.ts`) still exercise production `searchDocs` paths rather than reimplementing ranking, sorting, or citation logic locally.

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
