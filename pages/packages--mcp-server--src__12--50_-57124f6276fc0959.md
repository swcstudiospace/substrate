<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/50)","sourcesHash":"53902854c38d4209e9946b524a53cc3c8ff6cab08be948dc6f10a44a1c087644","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (12/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase ingests, migrates, schedules freshness checks for, and provides test doubles for documentation stored in external document planes.

## Interface

- `packages/mcp-server/src/docs-ingest.ts` exports `ingestDocs`, `preflightIngestPages`, `ingestPageRefusal`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `batchPagesForIngest`, `batchIngestPages`, `extractPlanningGraphHint`, `planningHintFromJson`, `isPlanningPage`, `planningPhaseOf`, `normalizeIngestPath`, `findingRules`, `changeSha`, `documentProvenance`, `loadIngestRecords`, and `saveIngestRecords`, plus constants `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, and `DEFAULT_INGEST_ROOTS` and the `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestRecord`, and `IngestDeps` types. Within the given sources, `packages/mcp-server/src/docs-migrate.ts` calls `ingestDocs` during replay.
- `packages/mcp-server/src/docs-planning-pages.ts`, re-exported by `packages/mcp-server/src/docs-ingest.ts`, exports `planningContentHash`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, `planningScrapeStateForOutcome`, `PLANNING_SCAN_ROOTS`, and `PlanningPage`.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimer`, whose `start`, `stop`, and `flush` methods are driven through injected `settle`, `idle`, `intervalS`, and optional timer functions.
- `packages/mcp-server/src/docs-migrate.ts` exports `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `runGate`, `runDryRun`, `runApply`, `main`, `DATASET_INGEST_LAYOUT`, and `APPROVAL_ENV`.
- `packages/mcp-server/src/docs-notice.ts` exports the constant string `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, an injectable `fetch` implementation recording requests in `requests`, `uploads`, `deleted`, and `documents`, with retrieval, list, create, upload, metadata-update, parse, list-documents, and delete routes.

## Contracts

- `ingestDocs` in `packages/mcp-server/src/docs-ingest.ts` refuses when `surface` is null, `vmGuest` is true, the selected backend is unconfigured, or `pages` is empty. Per page, `checkIngestPage` checks in order: missing `source_url`, `path` and `real_path` outside the roots after dot-segment normalization, stripped-body size over 1,000,000 bytes, cumulative call size over 5,000,000 bytes, then redactor findings over body, `source_url`, `commit`, `heading_path`, and graph strings. `stripRemoteImages` runs before size measurement and hashing.
- Sweeps skip symbolic-link roots, entries, unreadable or oversized files under `scanIngestPages`; `readSkillsCheckoutPages` instead propagates non-`ENOENT` read failures. Results are sorted by path and carry `file:​//` source URLs.
- `expected_version` is planned for every prepared page before uploads via `firstVersionConflict`; a mismatch returns `version.stale` with `outcome: "conflict"`, `current_version`, optional `conflict_with`, and a remedy, and writes nothing for that call. Ingests serialize per dataset through `withDatasetIngestLock`, refusing `dataset-lock-timeout` after `datasetLockWaitMs` or 180,000 ms.
- LightRAG ingest requires the dataset name, after stripping any owner prefix, to be in `knownDatasets`, then resolves it against the listed datasets. Unchanged hashes return `unchanged`; concurrent same-key, same-hash uploads share the in-flight promise in `locks`. Replacement increments `version`; optional pruning deletes the superseded document only after replacement parsing, and prune failure is recorded non-fatally in the result. If every result failed, the call is refused; if some landed, failures appear as per-page `failed` results with `partial: true`.
- `saveIngestRecords` writes version-2 state through a PID-suffixed temporary file and rename, and refuses to overwrite an existing unreadable file. `loadIngestRecords` treats `ENOENT` as empty, reports other read, JSON, and shape problems, skips malformed records, and defaults missing versions to 1.
- `planningIngestTrigger` in `packages/mcp-server/src/docs-planning-pages.ts` hashes at most 200 sorted key-and-sha pairs, compares sanitized per-page hashes, and returns `planning-initial`, `planning-unchanged`, or `planning-changed:<​n>`.
- `DocsLagTimer.start` is idempotent, unrefs its interval, and runs one pass immediately; `run` is single-flight and `flush` catches rejections from the pass and from `idle`.
- Migration in `packages/mcp-server/src/docs-migrate.ts` verifies the archive, requires every archived record to map to an archived dataset and every document to have `commit` and `source_url`, then runs Part A before Part B. `runApply` requires the `--part-a` marker record count to equal the live gate count. `main` returns 2 for argument, archive, configuration, state-file, missing `--part-a`, or approval failures, and otherwise returns the dry-run or apply exit value. A subset or failed apply records no cutover; rehearsal persists no state.

## Connections

- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/planning-hash-store.ts`, `packages/mcp-server/src/docs-index/ingest.ts`, and `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/docs-migrate.ts` depends on `packages/mcp-server/src/docs-archive.ts`, `packages/mcp-server/src/parity-run.ts`, `packages/mcp-server/src/dataset-identity.ts`, and `packages/mcp-server/src/planning/checkout.ts`.
- `packages/mcp-server/src/docs-plane-fake.ts` depends only on the `DocsChunk` type from `packages/mcp-server/src/planes/docs-wire.ts` in the given source.

## Review notes

- Check gate order, root normalization for both `path` and `real_path`, redactor coverage of metadata and graph strings, and that state persistence and cache-visible `changed` flags still reflect partial landings.
- Check version planning against intra-call duplicates, legacy LightRAG record keys, superseded lineage capped by `DATASET_VERSION_RETENTION`, and dataset-lock keying for both backends.
- Check `DocsPlaneFake` route shapes and failure knobs against callers in `packages/mcp-server/src/planes/lightrag.ts`, especially multipart upload, parse polling, duplicate handling, and the required `dataset_ids` retrieval field.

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
