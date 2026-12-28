<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/49)","sourcesHash":"b94759843558f7e16ff339fc3c92f5ce6eb316290103c964f30f3c2dc2dd001e","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements bulk Markdown ingest, checksummed archiving, dataset and version bookkeeping, freshness tracking, and offline evaluation for the docs plane.

## Interface

- `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, and `runAllMarkdownIngest`, plus plan, group, error, and run types. `planAllMarkdown` produces `AllMarkdownPlan.batches`; `runAllMarkdownIngest` consumes that plan and invokes the injected `IngestCall` only when `apply` is true.
- `packages/mcp-server/src/docs-archive.ts` exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `lightragArchiveFromEnv`, `docsArchiveSource`, `gitAtCommit`, `archiveDocs`, and `verifyArchive`, plus `DocsArchiveSource`, `ArchiveDeps`, `ArchiveResult`, and `ArchiveVerdict`.
- `packages/mcp-server/src/docs-datasets.ts` exports `planningDatasetRegistry`, `knownDatasets`, version-store helpers (`createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `pinsFromVersions`, `pinsByName`, `versionsToJson`, `versionsFromJson`), trigger-store helpers (`createTriggerStore`, `recordTrigger`, `triggersToJson`, `triggersFromJson`), `DatasetListCache`, `DIRECT_DATASET_LIST`, `listDatasets`, `createDataset`, `resolveDatasets`, `refreshDataset`, and skills-sync helpers (`createSkillsSyncTracker`, `noteSkillsSyncFastForward`, `isSyncLive`).
- `packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, state conversion helpers, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, and `LagSettler`.
- `packages/mcp-server/src/docs-eval-server.ts` exports `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`. `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`. Both call production `searchDocs` or `Substrate.searchDocs` paths.

## Contracts

- In `packages/mcp-server/src/docs-allmarkdown.ts`, discovery treats children of the repos root as checkouts and children of other roots as worktrees, skips dot-named directories, prunes `ALL_MARKDOWN_EXCLUDED_DIRS`, skips symlinks, counts `/.planning/milestones/` files without reading them, and rejects files over `INGEST_PAGE_MAX_BYTES` from `stat` before reading. Dedup is by raw-byte SHA-256 within one group, keeping the first copy in checkout-then-worktree order. Gating runs `findingRules` over stripped body, `file:​//` source URL, commit, empty heading, and planning-graph strings; refused pages are not sent and are recorded in `leave-out.json` with path, rule names, and hash only. `writeOutputs` creates the state directory with mode `0700` and files with `0600`. `runAllMarkdownIngest` throws if `apply` is set without an ingest function, writes outputs before sending, stops a group after a refused batch while continuing other groups, and returns `1` if any batch was refused or any page failed.
- In `packages/mcp-server/src/docs-archive.ts`, `archiveDocs` returns `{ok:false}` without writing when the directory is null, the state file is missing, queries are empty or non-unique or unsafe as file names, dataset names are unsafe or duplicated, the target is non-empty, or `refusedMount` refuses it. `gather` completes all dataset, document, baseline, and page checks before `writeArchive` writes files and then the manifest. `verifyArchive` checks manifest-listed files for existence, regular-file status, byte length, and SHA-256, flags unlisted files, and rejects unsafe manifest paths. `gitAtCommit` returns `null` unless the commit matches `/^[0-9a-f]{7,40}$/` and the path is relative without `..` or a leading `-`.
- In `packages/mcp-server/src/docs-datasets.ts`, `recordVersion` keeps the last five versions per dataset (`DATASET_VERSION_RETENTION`); `recordTrigger` keeps twenty per dataset and preserves the first `received_at` for a duplicate commit/hash. `versionsFromJson` and `triggersFromJson` skip malformed rows; trigger reading scans at most `TRIGGER_SCAN_MAX` tail rows and caps fields at `TRIGGER_FIELD_MAX`. `DatasetListCache` holds a successful list for `DATASET_LIST_TTL_MS`, drops the hold on failure or `invalidate`, shares one in-flight fetch, and uses a generation counter so a stale fetch cannot refill after invalidation. `resolveDatasets` creates only on a name miss unless `createOnMiss` is false, and invalidates the list source after a create.
- In `packages/mcp-server/src/docs-freshness.ts`, `evaluateFreshness` clamps negative ages to zero, treats `maxAgeHours: 0` and `triggerLagMinutes: 0` as disabled judgments, judges only the newest trigger by `received_at`, and treats a trigger as resolved when a retained version matches both commit and content hash or when the full version store has rolled past it. `applyLagActions` persists a breach marker before emitting, sets `warned` only after successful delivery, deletes a recovery marker only after successful delivery, and reports failures through `effects.report` without throwing.
- In `packages/mcp-server/src/docs-eval-server.ts`, `planeFetch` answers only `POST /query`, returns chunks in reverse hit order, and `evalRanksFromReply` deduplicates corpus keys while keeping `null` slots for non-corpus citations. In `packages/mcp-server/src/docs-golden.ts`, `lexicalChunk` returns `null` when no paragraph shares a question term.

## Connections

- `packages/mcp-server/src/docs-allmarkdown.ts` depends on `@​substrate/corpus` (`stripRemoteImages`), `./docs-ingest.ts` (`batchPagesForIngest`, `extractPlanningGraphHint`, `findingRules`, `INGEST_PAGE_MAX_BYTES`, `isPlanningPage`), and `./planning/checkout.ts` / `./planning/fs.ts` for checkout keys.
- `packages/mcp-server/src/docs-archive.ts` depends on `zod`, `@​substrate/corpus`, `./docs-ingest.ts` (`changeSha`, `loadIngestRecords`), `./docs-datasets.ts` (`listDatasets`), `./ledger-archive.ts` (`refusedMount`), `./redact.ts`, and `./planes/docs-wire.ts` types and knobs.
- `packages/mcp-server/src/docs-datasets.ts` depends on `@​substrate/corpus` (`CORPUS_DATASET`), `./planning/checkout.ts` (`gitLayout`), and `./planes/docs-wire.ts` types. `packages/mcp-server/src/docs-freshness.ts` depends on `./docs-datasets.ts` stores and retention constants.
- `packages/mcp-server/src/docs-eval-server.ts` depends on `@​substrate/corpus`, `./config.ts`, `./docs-search.ts`, `./service.ts`, and `./tandem-recall.ts`. `packages/mcp-server/src/docs-golden.ts` depends on `./dataset-identity.ts`, `./docs-search.ts`, `./docs-plane-fake.ts`, and `./docs-ingest.ts` types.

## Review notes

- Check that any new output path in `packages/mcp-server/src/docs-allmarkdown.ts` preserves the leave-out redaction boundary (path, rules, hash only) and the `0700`/`0600` modes, and that size-cap, strip, and gate ordering in `inspectCandidate` matches `./docs-ingest.ts` composition.
- Check attribution and dedup changes against unit ordering in `discoverGroups` and `planAllMarkdown`: group scope, checkout-first order, and standalone-worktree keying affect both dataset routing and which copy is sent.
- Check `packages/mcp-server/src/docs-archive.ts` for manifest completeness: `writeArchive` sorts files before writing entries, `verifyArchive` walks the whole tree for unlisted files, and page checks derive paths by replacing `__` with `/` in document names.
- Check `DatasetListCache` changes for the generation/inflight interaction, and `triggersFromJson` for the `Object.hasOwn` dataset restriction and tail-scan bounds.
- Check `LagSettler.settle` for single-flight behavior and retry gating, and the eval harnesses for scope isolation: they exercise production search wiring over lexical fakes, not embedding relevance.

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
