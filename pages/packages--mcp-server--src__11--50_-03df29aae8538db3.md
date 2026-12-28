<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/50)","sourcesHash":"b94759843558f7e16ff339fc3c92f5ce6eb316290103c964f30f3c2dc2dd001e","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/docs-allmarkdown.ts","packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase handles bulk Markdown ingest planning, docs-plane dataset and version bookkeeping, checksummed archiving, freshness and trigger-lag tracking, and offline evaluation harnesses for docs search.

## Interface

- `packages/mcp-server/src/docs-allmarkdown.ts` exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, and `runAllMarkdownIngest`, with types including `DiscoveredGroups`, `AllMarkdownPlan`, `GroupPlan`, `LeaveOutGroup`, `PlanInput`, and `RunOptions`. `discoverGroups` feeds `planAllMarkdown`; `runAllMarkdownIngest` consumes the resulting plan and an injected `IngestCall`.
- `packages/mcp-server/src/docs-archive.ts` exports `ARCHIVE_VERSION`, `MANIFEST_FILE`, `lightragArchiveFromEnv`, `docsArchiveSource`, `gitAtCommit`, `archiveDocs`, and `verifyArchive`, with `DocsArchiveSource`, `ArchiveDeps`, and `ReadAtCommit` injection points.
- `packages/mcp-server/src/docs-datasets.ts` exports `planningDatasetRegistry`, `knownDatasets`, `SKILLS_DATASET`, version-store helpers (`createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `versionsToJson`, `versionsFromJson`), trigger-store helpers (`createTriggerStore`, `recordTrigger`, `triggersToJson`, `triggersFromJson`), `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, `lightragSearchDatasets`, `pinsFromVersions`, `pinsByName`, and skills-sync tracker helpers.
- `packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, state conversion helpers, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, and `LagSettler`, plus gauge-name and timing constants.
- `packages/mcp-server/src/docs-eval-server.ts` exports `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`, `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, and `evalKeyOfUrl`. `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, and `searchGoldenOffline`.

## Contracts

- In `packages/mcp-server/src/docs-allmarkdown.ts`, discovery treats children of the repos root as checkouts and children of other roots as worktrees attributed via their `.git` file. Dot-named and excluded directories are skipped during discovery; walks prune excluded names, skip symlinks, count `/.planning/milestones/` files without reading them, and reject files over `INGEST_PAGE_MAX_BYTES` from `stat` before reading. Dedup uses raw-byte SHA-256 within a group, keeping the first copy in checkout-then-worktree order. A candidate is composed from stripped body, `file:​//` source URL, commit, empty heading, and planning-graph strings before `findingRules` runs; refused, oversized, duplicate, and unreadable candidates are not added to send batches. `runAllMarkdownIngest` throws when `apply` is true without an ingest function, writes outputs before any send, returns `0` for a dry run or clean apply and `1` when a batch is refused or a page fails, and stops only the refused batch's group.
- In `packages/mcp-server/src/docs-archive.ts`, `archiveDocs` returns `{ ok: false }` without writing when the directory or state file is unset, preflight fails, or gathering fails; the manifest is written last by `writeArchive`. `verifyArchive` fails on a missing or malformed manifest, unsafe paths, missing or non-regular files, length or SHA-256 drift, and unlisted files. `gitAtCommit` returns `null` unless the commit matches its pattern and the path is repo-relative without `..`.
- In `packages/mcp-server/src/docs-datasets.ts`, `recordVersion` keeps five versions per dataset and `recordTrigger` keeps twenty triggers, preserving the first `received_at` for a repeated commit-plus-hash. Parsers skip malformed rows. `DatasetListCache` holds a successful list for `DATASET_LIST_TTL_MS`, does not hold failures, and `invalidate` prevents an older in-flight fetch from refilling the cache. `resolveDatasets` creates only on a name miss unless `createOnMiss` is false.
- In `packages/mcp-server/src/docs-freshness.ts`, freshness is clamped at zero, a trigger is treated as resolved when a retained version matches its commit and hash or the full version history has rolled past it, and `applyLagActions` persists an unwarned marker before emitting and marks it warned only after successful delivery; recovery deletes the marker only after successful delivery or silently when never warned.

## Connections

- `packages/mcp-server/src/docs-allmarkdown.ts` depends on `docs-ingest.ts` for caps, gates, batching, and page types, on `@​substrate/corpus` for `stripRemoteImages`, and on the planning filesystem and checkout-key helpers.
- `packages/mcp-server/src/docs-archive.ts` depends on `docs-ingest.ts` (`changeSha`, `loadIngestRecords`), `docs-datasets.ts` (`listDatasets`), `ledger-archive.ts` (`refusedMount`), `redact.ts`, and the docs-wire plane types.
- `packages/mcp-server/src/docs-datasets.ts` depends on planning checkout layout, docs-wire list outcomes, and the corpus dataset constant. `packages/mcp-server/src/docs-freshness.ts` consumes its version and trigger stores.
- `packages/mcp-server/src/docs-eval-server.ts` wires `@​substrate/corpus` lexical indexing through `Substrate.searchDocs` and `searchDocs` with a fake plane fetch. `packages/mcp-server/src/docs-golden.ts` wires a corpus-backed `DocsPlaneFake` through `searchDocs`.

## Review notes

- Check changes to exclusion, milestone, size-cap, and dot-directory handling against both discovery and walk counting in `packages/mcp-server/src/docs-allmarkdown.ts`; check that refused pages still enter only `leave_out` with path, rules, and hash.
- Check attribution and unit ordering, since dedup keeps the first copy and the primary unit supplies the commit and dataset key.
- Check `packages/mcp-server/src/docs-archive.ts` path validation, manifest ordering, and the gather-before-write sequence; check `verifyArchive` still rejects unlisted files.
- Check retention, timeout, cache-generation, and backend-filtering changes in `packages/mcp-server/src/docs-datasets.ts`, and marker persistence ordering in `packages/mcp-server/src/docs-freshness.ts`.
- For the harnesses, check that fake-plane ordering, candidate caps, and citation-to-key mapping remain the variables under test rather than production ranking.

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
