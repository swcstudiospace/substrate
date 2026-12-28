<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/50)","sourcesHash":"53902854c38d4209e9946b524a53cc3c8ff6cab08be948dc6f10a44a1c087644","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (12/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` ingests documentation pages into external planes, schedules freshness checks, migrates corpora between planes, and provides a test double for those planes.

## Interface

- `packages/mcp-server/src/docs-ingest.ts` exports `ingestDocs`, `preflightIngestPages`, `ingestPageRefusal`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `batchPagesForIngest`, `batchIngestPages`, `extractPlanningGraphHint`, `isPlanningPage`, `planningPhaseOf`, `planningHintFromJson`, `findingRules`, `normalizeIngestPath`, `changeSha`, `documentProvenance`, `loadIngestRecords`, and `saveIngestRecords`, plus types `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestPageResult`, `IngestRecord`, `IngestDeps`, `ScanIo`, and constants `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, `DEFAULT_INGEST_ROOTS`. It re-exports `packages/mcp-server/src/docs-planning-pages.ts`.
- `packages/mcp-server/src/docs-planning-pages.ts` exports `PlanningPage`, `PLANNING_SCAN_ROOTS`, `planningContentHash`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, and `planningScrapeStateForOutcome`. Within the given sources, `ingestDocs` calls `planningScrapeStateForOutcome`, `planningPageKey`-based naming, and planning-page checks.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimer` with `start`, `stop`, and `flush`, and `DocsLagTimerDeps`.
- `packages/mcp-server/src/docs-migrate.ts` exports `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `runGate`, `runDryRun`, `runApply`, `main`, `DATASET_INGEST_LAYOUT`, and `APPROVAL_ENV`. Within the given sources, its replay calls `ingestDocs`, `loadIngestRecords`, and `saveIngestRecords`.
- `packages/mcp-server/src/docs-notice.ts` exports the string constant `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose `fetch` property is injected as a fetch implementation, plus `FakeDataset`, `RecordedRequest`, `FakeChunk`, and `FakeDocument` types.

## Contracts

- `ingestDocs` in `packages/mcp-server/src/docs-ingest.ts` returns a refusal outcome before uploads when `surface` is `null`, `vmGuest` is true, the configured backend is missing, `pages` is empty, or any page fails `checkIngestPage`. `checkIngestPage` checks in order: missing `source_url`, `path` outside roots, `real_path` outside roots, stripped body over `INGEST_PAGE_MAX_BYTES`, cumulative size over `INGEST_CALL_MAX_BYTES`, then `findingRules` over body, `source_url`, `commit`, `heading_path`, and graph strings.
- `normalizeIngestPath` converts backslashes, rejects leading `/`, resolves `.` and `..`, and returns `null` when `..` climbs past the root; `underRoot` requires equality for bare roots or prefix match for roots ending in `/`.
- Scan functions in `packages/mcp-server/src/docs-ingest.ts` skip symbolic-link roots and entries, stat before reading, skip files over `INGEST_PAGE_MAX_BYTES`, and derive `source_url` from `pathToFileURL`. `scanIngestPages` skips unreadable entries; `readSkillsCheckoutPages` rethrows non-`ENOENT` failures.
- Pages with unchanged `changeSha` are reported `unchanged` without upload. Concurrent uploads for the same record key reuse the in-flight promise when the sha matches. `firstVersionConflict` runs before writes; a mismatch returns `version.stale` with `outcome: "conflict"` and no upload for that call.
- Ingests serialize per dataset through `withDatasetIngestLock`; waiting longer than `datasetLockWaitMs` (default 180000) returns `dataset-lock-timeout`. On the LightRAG path, individual page failures are recorded as `failed`; the call refuses only when every result failed, otherwise it returns `partial: true`.
- `loadIngestRecords` returns empty state for missing, invalid, or malformed files and sets `problem` for non-`ENOENT` read errors or missing `records`; `saveIngestRecords` refuses to overwrite an existing unreadable file and writes via a pid-suffixed temp file then `rename`.
- `DocsLagTimer` runs at most one settle pass at a time, clears its handle on `stop`, and `flush` swallows rejections from the pass and from `idle`.
- `packages/mcp-server/src/docs-migrate.ts` `main` returns exit 2 for argument, archive, `LIGHTRAG_URL`, state-file, `--part-a`, and approval failures, and delegates to `runDryRun` or `runApply` otherwise. `runApply` refuses on unreadable or stale `--part-a`, failed precondition, unknown requested datasets, or an empty archive; it persists state only when not rehearsing and either fully applied or some keys were written, and records cutover only for a non-rehearsal full-archive success.
- `DocsPlaneFake.fetch` records every request, returns 404 for unmatched routes, requires non-empty `dataset_ids` for retrieval, requires a multipart `file` part for uploads, and transitions documents `UNSTART` to `RUNNING` on parse and to `DONE` or `FAIL` on document listing according to `parseBehavior` and `parseDonePolls`.

## Connections

- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus` for `stripRemoteImages`, `corpusDocumentName`, and `isSafeCorpusName`; on `packages/mcp-server/src/planes/lightrag.ts` and `packages/mcp-server/src/docs-index/ingest.ts` for plane writes; on `packages/mcp-server/src/redact.ts` for `REDACTION_RULES`, `redact`, and `redactSkillContent`; and on `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/dataset-identity.ts`, and `packages/mcp-server/src/planning-hash-store.ts` for versions, freshness, identity, and planning keys.
- `packages/mcp-server/src/docs-migrate.ts` depends on `packages/mcp-server/src/docs-archive.ts` for `verifyArchive` and `gitAtCommit`, `packages/mcp-server/src/parity-run.ts` for `runPartA` and `runPartB`, `packages/mcp-server/src/config.ts` for LightRAG configuration, and `packages/mcp-server/src/planning/checkout.ts` plus `packages/mcp-server/src/planning/fs.ts` for checkout identity.
- `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `packages/mcp-server/src/metrics-history.ts` and on its injected `settle` and `idle` callbacks.
- `packages/mcp-server/src/docs-plane-fake.ts` depends only on the `DocsChunk` type from `packages/mcp-server/src/planes/docs-wire.ts`.

## Review notes

- Check any change to gate order or `normalizeIngestPath` against both `path` and `real_path`, and keep metadata and graph strings inside the `findingRules` input.
- Check lock changes for slot settlement on every exit path and for cleanup of `datasetIngestQueues`, `locks`, and legacy record keys.
- Check version changes against `staleVersion` planned-versus-saved semantics and against the state-file loading defaults for missing `version` and missing `versions`.
- Check LightRAG changes for the track-id to document-id resolution, the single-document requirement, duplicate-original handling, and prune behaviour when `deps.prune` is true.
- Check `packages/mcp-server/src/docs-plane-fake.ts` route shapes against callers whenever plane request or response fields change, since tests use it as the contract double.
- Check `packages/mcp-server/src/docs-migrate.ts` for refusals that must occur before any `ingestDocs` call, and for state persistence and cutover conditions on partial, subset, and rehearsal applies.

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

- `packages/mcp-server/src/docs-ingest.ts`
- `packages/mcp-server/src/docs-lag-timer.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-notice.ts`
- `packages/mcp-server/src/docs-plane-fake.ts`
- `packages/mcp-server/src/docs-planning-pages.ts`
