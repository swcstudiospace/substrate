<!-- openwiki:v1 {"module":"packages/mcp-server/src (11/48)","sourcesHash":"21bcd19b80ebab8406dd897a440d939fe701fbe9190d5cb262ce294c0c4382f1","sourceSha":"35649fef7135daea1f76b8cfbca8c43ad10fc8fe","sources":["packages/mcp-server/src/docs-archive.ts","packages/mcp-server/src/docs-datasets.ts","packages/mcp-server/src/docs-eval-server.ts","packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts"]} -->
# packages/mcp-server/src (11/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase archives and verifies the docs plane, tracks dataset versions and freshness, and provides offline harnesses for evaluating docs search.

## Interface

`packages/mcp-server/src/docs-archive.ts` exports `archiveDocs`, `verifyArchive`, `gitAtCommit`, `docsArchiveSource`, `lightragArchiveFromEnv`, `ARCHIVE_VERSION`, `MANIFEST_FILE`, and types `DocsArchiveSource`, `ArchiveDeps`, `ArchiveResult`, `ArchiveVerdict`, `ArchivedPageCheck`, `ArchiveQuery`, `ReadAtCommit`. `docsArchiveSource` adapts the plane client to `listDatasets` from `packages/mcp-server/src/docs-datasets.ts`.

`packages/mcp-server/src/docs-datasets.ts` exports `planningDatasetRegistry`, `knownDatasets`, `SKILLS_DATASET`, version-store helpers (`createVersionStore`, `recordVersion`, `latestVersion`, `latestVersionFor`, `versionsToJson`, `versionsFromJson`), trigger-store helpers (`createTriggerStore`, `recordTrigger`, `triggersToJson`, `triggersFromJson`), `listDatasets`, `DatasetListCache`, `DIRECT_DATASET_LIST`, `createDataset`, `resolveDatasets`, `refreshDataset`, `lightragSearchDatasets`, `pinsFromVersions`, `pinsByName`, and skills-sync helpers (`createSkillsSyncTracker`, `noteSkillsSyncFastForward`, `isSyncLive`).

`packages/mcp-server/src/docs-freshness.ts` exports `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, `LagSettler`, and gauge/retry constants.

`packages/mcp-server/src/docs-eval-server.ts` exports `createServerEvalSearch`, `planeFetch`, `evalRanksFromReply`, `evalKeyOfUrl`, `SERVER_EVAL_CANDIDATES`, `EVAL_HINDSIGHT_BANK`. `packages/mcp-server/src/docs-golden.ts` exports `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, `searchGoldenOffline`, `GOLDEN_SOURCE_HOST`. Within the shown code, `searchGoldenOffline` and the eval-server functions call `searchDocs`; no other external callers are shown.

## Contracts

`archiveDocs` in `packages/mcp-server/src/docs-archive.ts` returns `{ok:false,reason}` without writing when `dir` is null, `stateFile` is null or missing, queries are empty/duplicate/non-`SAFE_NAME`, the target exists as a non-directory or non-empty directory, `refusedMount` refuses, any plane read fails, no datasets are listed, dataset names are duplicate/non-`SAFE_NAME`, or `loadIngestRecords` reports a problem. Gathering completes before `writeArchive` runs; files are sorted by path, written `0600` under `0700` directories, with `manifest.json` written last. `verifyArchive` returns mismatches for a missing/malformed manifest, unsafe paths, missing/non-regular files, length or sha256 drift, and unlisted files. `gitAtCommit` returns null unless the commit matches `^[0-9a-f]{7,40}$` and the path is relative without `..` or a leading `-`; `pageCheck.match` is false when the record, commit, or git bytes are absent or hashes differ. `retrieveChunks` throws on empty `datasetIds`.

`packages/mcp-server/src/docs-datasets.ts` keeps at most 5 versions and 20 triggers per dataset. `recordTrigger` deduplicates on commit+hash, preserving the first `received_at`. `versionsFromJson`/`triggersFromJson` skip malformed rows without throwing; `triggersFromJson` reads only named datasets, scans at most 80 tail rows, and rejects fields over 200 chars or unparseable dates. `DatasetListCache` holds successful lists for `DATASET_LIST_TTL_MS` (60s), never holds failures, shares one in-flight fetch, and `invalidate` bumps a generation so stale fetches do not refill. `resolveDatasets` creates only on name-miss unless `createOnMiss===false`, invalidating the list source after each create attempt.

`packages/mcp-server/src/docs-freshness.ts` is pure except injected effects: `evaluateFreshness` omits datasets with neither version nor trigger, clamps negative ages to 0, marks stale only when `maxAgeHours>0`, and treats a trigger as resolved when a retained version matches commit+hash or the full history has rolled past it. `applyLagActions` persists the marker before emitting and sets `warned` only after successful delivery; recovery deletes the marker only on success. `LagSettler.settle` starts at most one background pass and suppresses retries until `LAG_RETRY_MS`.

## Connections

`packages/mcp-server/src/docs-archive.ts` depends on `node:child_process`, `node:crypto`, `node:fs`, `zod`, `@​substrate/corpus` (`stripRemoteImages`), `./docs-ingest.ts` (`changeSha`, `loadIngestRecords`), `./ledger-archive.ts` (`refusedMount`), `./redact.ts`, `./planes/docs-wire.ts`, and `./docs-datasets.ts`. `packages/mcp-server/src/docs-datasets.ts` depends on `@​substrate/corpus`, `./planning/checkout.ts`, `./docs-search.ts`, `./config.ts`. `packages/mcp-server/src/docs-freshness.ts` depends only on `./docs-datasets.ts` and `./types.ts`. `packages/mcp-server/src/docs-eval-server.ts` depends on `@​substrate/corpus`, `./config.ts`, `./docs-search.ts`, `./service.ts`, `./tandem-recall.ts`; `packages/mcp-server/src/docs-golden.ts` depends on `./docs-search.ts`, `./docs-plane-fake.ts`, `./dataset-identity.ts`, `./docs-ingest.ts`.

## Review notes

Check changes to plane-response parsing in `packages/mcp-server/src/docs-archive.ts` and `packages/mcp-server/src/docs-datasets.ts` (duplicated `callPlane`/`readString`/`dataOf`) for shape, `code!==0`, and non-JSON handling; to `SAFE_NAME`, path, or commit validation for traversal or argument-injection gaps; to redaction of names, URLs, and paths in archived files; and to manifest verification for symlink or unlisted-file cases. Check retention, tail-scan, and backend filtering in `packages/mcp-server/src/docs-datasets.ts` for silent data loss, and `DatasetListCache` generation/inflight logic for stale reads. Check `packages/mcp-server/src/docs-freshness.ts` roll-past and dedupe logic for missed or duplicate warnings. Check the fakes in `packages/mcp-server/src/docs-eval-server.ts` and `packages/mcp-server/src/docs-golden.ts` for ordering, deduplication, and dataset-scope assumptions that could mask production behaviour.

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
