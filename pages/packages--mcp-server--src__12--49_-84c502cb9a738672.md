<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/49)","sourcesHash":"8894dcc0a8cff5c14a96beceb89033275e4b758e9f1c888c8673e1f3833c916d","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (12/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module ingests scanned or posted pages into docs backends, persists ingest state, schedules freshness warnings, replays a legacy archive into LightRAG, and supplies an in-memory plane double plus planning-page helpers.

## Interface

- `packages/mcp-server/src/docs-ingest.ts` exports `ingestDocs`, `preflightIngestPages`, `ingestPageRefusal`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `batchPagesForIngest`, `batchIngestPages`, `loadIngestRecords`, `saveIngestRecords`, `extractPlanningGraphHint`, `planningHintFromJson`, `changeSha`, `findingRules`, `normalizeIngestPath`, `documentProvenance`, `isPlanningPage`, and `planningPhaseOf`, plus constants `INGEST_PAGE_MAX_BYTES` (1,000,000), `INGEST_CALL_MAX_BYTES` (5,000,000), `DEFAULT_INGEST_ROOTS`, `nodeIo`, types including `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestRecord`, and `IngestDeps`, and a re-export of `packages/mcp-server/src/docs-planning-pages.ts`.
- `packages/mcp-server/src/docs-planning-pages.ts` exports `planningContentHash`, `PLANNING_SCAN_ROOTS`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, and `planningScrapeStateForOutcome`.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimer` with `start()`, `stop()`, and `flush()`, and `DocsLagTimerDeps`.
- `packages/mcp-server/src/docs-migrate.ts` exports `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `runGate`, `runDryRun`, `runApply`, `main`, `DATASET_INGEST_LAYOUT`, and `APPROVAL_ENV`. Inside the shown code, `replayDataset` calls `ingestDocs` and `main` calls `runDryRun` or `runApply`.
- `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose `fetch` records requests in `requests` and exposes `uploads`, `deleted`, `documents`, `chunks`, `seeds`, and failure-injection fields, plus helpers `retrievals()`, `parses()`, and `datasetLists()`.

## Contracts

- `ingestDocs` refuses before uploading when `surface` is null (`unauthenticated`), `vmGuest` is true, the selected backend is unconfigured, `pages` is empty, or any page fails `checkIngestPage`. That check runs in order: missing `source_url`, `path` or `real_path` outside roots after `normalizeIngestPath` dot-segment resolution, stripped-body size over the page cap, cumulative size over the call cap, then `findingRules` over body, `source_url`, commit, `heading_path`, and planning-graph strings. Remote images are stripped via `stripRemoteImages` before sizing and hashing.
- `expected_version` is planned for the whole call in `firstVersionConflict` before writes; a mismatch returns `version.stale` with `outcome: "conflict"`, `current_version`, optional `conflict_with`, and `verified_persisted: false`. Work runs under `withDatasetIngestLock`; exceeding `datasetLockWaitMs` (default 180,000 ms in code) returns `dataset-lock-timeout` without running the work.
- In the LightRAG branch shown, an unchanged hash returns `unchanged`, concurrent same-key uploads share `locks`, per-page failures are recorded as `failed`, all-failed calls are refused, and mixed outcomes return `partial: true`. `changed` reflects any `ingested` or `replaced` result. Superseded-document pruning runs only when `deps.prune === true` and ids differ; prune failure is stored as `prune: "failed: …"` and does not fail the page.
- Scanning skips symbolic-link roots and entries, stat-checks size before reading, sorts by path, and derives `source_url` from `pathToFileURL`. `scanIngestPages` skips unreadable entries; `readSkillsCheckoutPages` rethrows non-`ENOENT` failures. `loadIngestRecords` returns empty state for `ENOENT`, a `problem` string for other read, JSON, or shape failures, and defaults missing or invalid record versions to 1. `saveIngestRecords` throws rather than overwrite an existing unreadable file, otherwise writes a `${file}.${process.pid}.tmp` sibling and renames it, emitting `version: 2`.
- `DocsLagTimer.start()` is idempotent, unrefs its interval, and runs one pass immediately; `run()` is single-flight through `pass`, and `flush()` catches rejections from the pass and `idle()`.
- `docs-migrate.ts` refuses on archive verification failure, malformed inventory, unmapped records, documents missing commit or source URL, or gate failure. `runApply` also refuses when the `--part-a` marker is absent or its record count differs from the live gate. Exit 2 covers flag, archive, `LIGHTRAG_URL`, state-file, `--part-a`, and approval refusals in `main`; rehearsal skips persistence and cutover reporting, and pins are recorded only when every replayed dataset succeeded.

## Connections

- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus` (`stripRemoteImages`, `corpusDocumentName`, `isSafeCorpusName`), `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/docs-index/ingest.ts`, `packages/mcp-server/src/dataset-identity.ts`, and `packages/mcp-server/src/planning-hash-store.ts`.
- `packages/mcp-server/src/docs-migrate.ts` depends on `packages/mcp-server/src/docs-archive.ts`, `packages/mcp-server/src/parity-run.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planning/checkout.ts`, `packages/mcp-server/src/planning/fs.ts`, and `packages/mcp-server/src/skills/propose.ts`.
- `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `packages/mcp-server/src/metrics-history.ts` and injected `settle`/`idle` callbacks.

## Review notes

- Check any change to gate order, root normalization, hash inputs, or size measurement against both `batchPagesForIngest` (raw-body sizing) and `batchIngestPages` (stripped-body sizing).
- Check `changed`, `partial`, and `failedKeys` together: a mid-call failure after earlier writes must still surface state changes and must block later pages for the same key.
- Check version-plan logic against in-call duplicate source URLs, legacy LightRAG record keys, and the `corpusNames` path, which skips legacy-key reads.
- Check state-file changes for the unreadable-file overwrite guard, the tmp-then-rename write, and version-1 record loading.
- Check `packages/mcp-server/src/docs-plane-fake.ts` route shapes against the client calls exercised in the shown ingest code, especially multipart upload, parse polling, duplicate handling, and delete retries.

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
- `packages/mcp-server/src/docs-plane-fake.ts`
- `packages/mcp-server/src/docs-planning-pages.ts`
