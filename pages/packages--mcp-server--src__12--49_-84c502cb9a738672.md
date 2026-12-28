<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/49)","sourcesHash":"53902854c38d4209e9946b524a53cc3c8ff6cab08be948dc6f10a44a1c087644","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (12/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module ingests documentation pages into search backends, schedules freshness warnings, migrates archived corpora between planes, and provides test doubles and planning-page helpers.

## Interface

- `packages/mcp-server/src/docs-ingest.ts` exports `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, `DEFAULT_INGEST_ROOTS`, `ScanIo`/`nodeIo`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `isPlanningPage`, `planningPhaseOf`, `extractPlanningGraphHint`, `batchPagesForIngest`/`batchIngestPages`, `planningHintFromJson`, `findingRules`, `normalizeIngestPath`, `changeSha`, `documentProvenance`, `ingestPageRefusal`, `preflightIngestPages`, `ingestDocs`, `loadIngestRecords`, `saveIngestRecords`, and types including `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestRecord`, `IngestDeps`, `IngestStateFile`. It re-exports `packages/mcp-server/src/docs-planning-pages.ts`.
- `packages/mcp-server/src/docs-planning-pages.ts` exports `PlanningPage`, `planningContentHash`, `PLANNING_SCAN_ROOTS`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, and `planningScrapeStateForOutcome`.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimerDeps` and `DocsLagTimer` with `start()`, `stop()`, and `flush()`.
- `packages/mcp-server/src/docs-migrate.ts` exports `APPROVAL_ENV`, `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `DATASET_INGEST_LAYOUT`, `runGate`, `runDryRun`, `runApply`, and `main`.
- `packages/mcp-server/src/docs-notice.ts` exports `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose `fetch` serves dataset, document, parse, delete, and retrieval routes, plus fixture types and request-recording fields.
- Within these sources, `runApply` in `packages/mcp-server/src/docs-migrate.ts` calls `ingestDocs`; `DocsLagTimer` calls injected `settle` and `idle` callbacks.

## Contracts

- `ingestDocs` returns refused outcomes for null `surface`, `vmGuest`, missing index or LightRAG configuration, and empty page lists. `checkIngestPage` checks, in order, missing `source_url`, `path` and `real_path` outside roots after `normalizeIngestPath`, page size over 1,000,000 bytes, cumulative call size over 5,000,000 bytes, then redactor findings over stripped body plus `source_url`, `commit`, `heading_path`, and planning-graph strings.
- `normalizeIngestPath` converts backslashes, rejects absolute paths, and returns `null` when `..` escapes the root. Directory scans skip symlinked roots and entries, stat before reading, skip files over the page cap, tolerate missing paths, and either skip or rethrow other read failures according to the caller-selected policy.
- Ingest serializes per dataset through `withDatasetIngestLock`; waiting beyond `datasetLockWaitMs` (default 180,000 ms) returns `dataset-lock-timeout` without running the work. `staleVersion` is evaluated for all pages before uploads; a mismatch returns `version.stale` with `outcome: "conflict"`, `current_version`, optional `conflict_with`, and `verified_persisted: false`.
- Matching content hashes produce `unchanged`; concurrent uploads for the same key and hash share the in-flight promise in `locks`. LightRAG ingest records individual page failures, returns `partial: true` when at least one page succeeded, and refuses when every result failed. Superseded-document pruning, when enabled, records `pruned_document_id` or a non-fatal `prune: "failed: …"` value.
- `loadIngestRecords` treats a missing file as empty, returns empty state with a `problem` string for unreadable or malformed files, defaults missing record versions to 1, and drops malformed record entries. `saveIngestRecords` refuses to overwrite an existing unreadable file and otherwise writes a pid-suffixed temporary file and renames it.
- `DocsLagTimer.start()` is idempotent, calls `unref()` on the handle, and runs one pass immediately; `run()` reuses an in-flight pass, and `flush()` suppresses rejections from the pass and `idle()`.
- In `packages/mcp-server/src/docs-migrate.ts`, `main` returns 2 for argument, archive, configuration, state-file, `--part-a`, and approval failures; `runDryRun` and `runApply` return 1 on verification, parity-gate, mapping, or replay failures. `runApply` compares the recorded `--part-a` record count against the live gate, and a rehearsal neither persists state nor reports a cutover.
- `DocsPlaneFake` returns a 400 failure when retrieval lacks non-empty `dataset_ids`, rejects non-multipart uploads, and leaves uploaded documents `UNSTART` until a parse request moves them to `RUNNING`.

## Connections

- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus` for image stripping and corpus names, `./redact.ts` for scanning, `./docs-datasets.ts` and `./docs-freshness.ts` for persisted state, `./planes/lightrag.ts` and `./docs-index/ingest.ts` for backends, and Node `crypto`, `fs`, and `path` modules.
- `packages/mcp-server/src/docs-migrate.ts` depends on `./docs-archive.ts`, `./parity-run.ts`, `./dataset-identity.ts`, `./config.ts`, `./planning/checkout.ts`, and `ingestDocs`/`loadIngestRecords`/`saveIngestRecords`.
- `packages/mcp-server/src/docs-planning-pages.ts` depends on `@​substrate/corpus`, Node `crypto`, and `./planning-hash-store.ts`.

## Review notes

- Check gate ordering and that any new uploaded metadata is added to the redactor input in `checkIngestPage` and to `changeSha` when it affects stored content.
- Check changes to record keys, legacy LightRAG key handling, dataset-lock scope, and version planning together, since they jointly determine idempotency and conflict behaviour.
- Check that partial LightRAG failures still set `changed` correctly from `ingested`/`replaced` results, and that prune failures remain recorded per page.
- Check scan changes against both unreadable policies, symlink handling, and the stat-before-read size cap.
- Check `DocsPlaneFake` route shapes whenever plane clients change; tests using it rely on its request recording and failure-injection fields.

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
