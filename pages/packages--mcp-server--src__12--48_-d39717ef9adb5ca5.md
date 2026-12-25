<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/48)","sourcesHash":"8894dcc0a8cff5c14a96beceb89033275e4b758e9f1c888c8673e1f3833c916d","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (12/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase ingests documentation pages into document planes, refreshes planning pages, schedules freshness warnings, migrates archived corpora between planes, and provides an in-memory plane double for tests.

## Interface

`packages/mcp-server/src/docs-ingest.ts` exports `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, `DEFAULT_INGEST_ROOTS`, `ScanIo`, `nodeIo`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `isPlanningPage`, `planningPhaseOf`, `extractPlanningGraphHint`, `batchPagesForIngest`, `planningHintFromJson`, `findingRules`, `normalizeIngestPath`, `changeSha`, `documentProvenance`, `ingestPageRefusal`, `preflightIngestPages`, `batchIngestPages`, `ingestDocs`, `loadIngestRecords`, and `saveIngestRecords`, plus types including `IngestPage`, `IngestInput`, `IngestPageResult`, `IngestOutcome`, `IngestRecord`, `IngestDeps`, and `IngestStateFile`. It re-exports `packages/mcp-server/src/docs-planning-pages.ts`. `ingestDocs` dispatches to an internal LightRAG path or to `ingestIntoDocIndex`.

`packages/mcp-server/src/docs-planning-pages.ts` exports `PlanningPage`, `planningContentHash`, `PLANNING_SCAN_ROOTS`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, and `planningScrapeStateForOutcome`.

`packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimerDeps` and `DocsLagTimer` with `start()`, `stop()`, and `flush()`.

`packages/mcp-server/src/docs-migrate.ts` exports `APPROVAL_ENV`, `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `DATASET_INGEST_LAYOUT`, `runGate`, `runDryRun`, `runApply`, and `main`, plus related types. Internally, `runApply` calls `ingestDocs` through `replayDataset`.

`packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose `fetch` property handles injected requests, and types including `FakeDataset`, `RecordedRequest`, `FakeChunk`, and `FakeDocument`.

## Contracts

`ingestDocs` returns refused outcomes for a null surface, a VM guest, an unconfigured index or LightRAG backend, and an empty page list. `checkIngestPage` checks, in order: missing `source_url`, `path` and `real_path` outside roots after `normalizeIngestPath`, page size over 1,000,000 bytes, cumulative call size over 5,000,000 bytes, and redactor findings over stripped body plus `source_url`, `commit`, `heading_path`, and graph strings. `normalizeIngestPath` converts backslashes, rejects absolute paths, and returns `null` when `..` escapes the root.

Filesystem scans skip symbolic-link roots and entries, check size via `stat` before `readFile`, sort pages by path, and either skip or rethrow unreadable entries according to the `"skip"` or `"fail"` policy. `extractPlanningGraphHint` returns `undefined` for non-planning paths and skips frontmatter and fenced code when collecting headings and inline links.

`expected_version` mismatches are detected by `staleVersion` and `firstVersionConflict` before uploads; a mismatch produces `version.stale` with `outcome: "conflict"`. Per-dataset work runs through `withDatasetIngestLock`; waiting beyond `datasetLockWaitMs` returns `dataset-lock-timeout`. In the LightRAG path, unchanged hashes return `unchanged`, concurrent uploads with the same key and hash share a settlement, failed pages are recorded as `failed`, and a call where every result failed is refused. `IngestRecord.version` starts at 1 and increments on replacement; superseded entries are retained by slicing to `DATASET_VERSION_RETENTION`.

`loadIngestRecords` returns empty state for a missing file and a `problem` string for unreadable, invalid-JSON, or records-less files; records lacking required string fields are skipped, and missing versions default to 1. `saveIngestRecords` refuses to overwrite an existing unreadable file, writes a PID-suffixed temporary file, then renames it.

`DocsLagTimer.start()` is idempotent, unrefs its interval handle, and runs one pass immediately; `run()` single-flights concurrent ticks; `flush()` catches rejections from the current pass and `idle()`.

`docs-migrate.ts` refuses before ingestion when archive verification, archive loading, record mapping, documented-commit checks, or `runGate` fail. `runApply` requires a readable `--part-a` containing a matching `parity-gate:passed records=<​N>` marker; stale counts refuse the run. Exit code 2 covers flag, archive, configuration, state-file, `--part-a`, and approval refusals; exit code 1 covers verification, gate, and replay failures.

## Connections

`packages/mcp-server/src/docs-ingest.ts` imports from `@​substrate/corpus`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/planes/docs-wire.ts`, `packages/mcp-server/src/planning-hash-store.ts`, `packages/mcp-server/src/docs-planning-pages.ts`, `packages/mcp-server/src/docs-index/ingest.ts`, `packages/mcp-server/src/docs-index/index.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`.

`packages/mcp-server/src/docs-migrate.ts` imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-archive.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-ingest.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/parity-run.ts`, `packages/mcp-server/src/planning/checkout.ts`, `packages/mcp-server/src/planning/fs.ts`, and `packages/mcp-server/src/skills/propose.ts`. `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `packages/mcp-server/src/metrics-history.ts`.

## Review notes

Check gate ordering and refusal reasons in `checkIngestPage`, root normalization for both `path` and `real_path`, and that version conflicts are still planned before any upload. Verify lock cleanup on success, failure, and timeout, and that `changed` reflects partial writes. When changing records, check legacy LightRAG key handling, superseded retention, and state-file load/save behaviour for missing, corrupt, and unreadable files. For migration changes, verify marker freshness, dataset-to-repository mapping, replay roots per layout, and that pins and cutover reporting occur only on full success. For `DocsPlaneFake`, keep request recording, route shapes, and failure-injection flags aligned with the client calls exercised against it.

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
