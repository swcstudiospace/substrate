<!-- openwiki:v1 {"module":"packages/mcp-server/src (12/50)","sourcesHash":"05496424931013f9035fec437c133416d8ec368a78948aa292a93be26a0956bc","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/docs-freshness.ts","packages/mcp-server/src/docs-golden.ts","packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts"]} -->
# packages/mcp-server/src (12/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice implements docs freshness and trigger-lag reporting, fail-closed docs ingest, an offline docs-search harness, a lightrag-to-LightRAG migration job, and reply framing for docs results.

## Interface

- `packages/mcp-server/src/docs-freshness.ts` exports `GAUGE_FRESHNESS_SECONDS`, `GAUGE_TRIGGER_LAG_SECONDS`, `CORPUS_FRESHNESS_DATASET`, `LAG_RETRY_MS`, `TRIGGER_RECORD_DEADLINE_MS`, `LAG_EMIT_DEADLINE_MS`, types `FreshnessSettings`, `DatasetFreshness`, `FreshnessInput`, `GaugeSample`, `LagMarker`, `LagMarkers`, `FreshnessState`, `LagAction`, `LagEffects`, `LagOutcome`, `LagSettlerOptions`, and functions `evaluateFreshness`, `corpusFreshnessRow`, `freshnessGauges`, `createFreshnessState`, `freshnessStateToJson`, `freshnessStateFromJson`, `planLagTransitions`, `lagWarningEvent`, `lagRecoveryEvent`, `applyLagActions`, `withDeadline`, plus class `LagSettler`.
- `packages/mcp-server/src/docs-golden.ts` exports `GOLDEN_SOURCE_HOST`, types `GoldenDocument`, `GoldenCorpus`, `GoldenSearchOptions`, `GoldenSearchResult`, and functions `loadGoldenCorpus`, `terms`, `lexicalChunk`, `goldenFake`, `searchGoldenOffline`; `searchGoldenOffline` calls `searchDocs` from `packages/mcp-server/src/docs-search.ts`.
- `packages/mcp-server/src/docs-ingest.ts` exports constants `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, `DEFAULT_INGEST_ROOTS`, `nodeIo`, types including `ScanIo`, `IngestPage`, `IngestInput`, `IngestPageResult`, `IngestOutcome`, `IngestRecord`, `IngestDeps`, `IngestStateFile`, and functions `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `isPlanningPage`, `planningPhaseOf`, `extractPlanningGraphHint`, `batchPagesForIngest`, `planningHintFromJson`, `documentProvenance`, `findingRules`, `normalizeIngestPath`, `changeSha`, `ingestPageRefusal`, `ingestDocs`, `preflightIngestPages`, `batchIngestPages`, `loadIngestRecords`, `saveIngestRecords`; it also re-exports `packages/mcp-server/src/docs-planning-pages.ts`.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimerDeps` and class `DocsLagTimer` with `start`, `stop`, and `flush`.
- `packages/mcp-server/src/docs-migrate.ts` exports `APPROVAL_ENV`, `DATASET_INGEST_LAYOUT`, types `ParsedMigrateArgs`, `ArchivedDocument`, `ArchivedDataset`, `ArchiveLoad`, `ArchiveRead`, `RecordMapping`, `MigrateIo`, `MigrateOutcome`, `GateResult`, `JobInput`, `ApplyOptions`, and functions `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `runGate`, `runDryRun`, `runApply`, `main`.
- `packages/mcp-server/src/docs-notice.ts` exports the string constant `UNTRUSTED_DOCS_NOTICE`.

## Contracts

- In `packages/mcp-server/src/docs-freshness.ts`, `evaluateFreshness` skips datasets with neither versions nor triggers, ignores unparseable timestamps, clamps negative ages to `0`, judges only the newest trigger by `received_at`, treats a trigger as recorded only when both commit and `content_sha256` match a retained version, and treats it as rolled past when the store is at `DATASET_VERSION_RETENTION` and every retained version is newer. `stale` requires `maxAgeHours > 0`; `lagging` requires `triggerLagMinutes > 0` and age at least the threshold. `corpusFreshnessRow` returns `null` for `maxAgeS === 0`, null input, or unparseable input.
- `planLagTransitions` emits a breach for a lagging row with no marker or an unwarned marker, and a recovery for any marker whose dataset is not lagging. `applyLagActions` persists an unwarned marker before emitting a breach, sets `warned` only after successful delivery, deletes a recovery marker only after successful delivery or immediately when never warned, treats an emit result with `stored === false` as failure, and collects failures in `LagOutcome.failed` instead of throwing. `LagSettler.settle` starts at most one flight, filters actions by per-dataset retry time, and wraps emits in `withDeadline`.
- In `packages/mcp-server/src/docs-ingest.ts`, `checkIngestPage` refuses in order `no-source-url`, `outside-roots` for `path` or `real_path`, `page-too-large`, `call-too-large`, then `secret-findings` over stripped body plus `source_url`, commit, `heading_path`, and graph strings. `ingestDocs` refuses `unauthenticated`, `vm-guest`, `doc-index-not-configured`, `lightrag-not-configured`, and `no-pages` before plane work, and serializes per dataset through `withDatasetIngestLock` with default wait `DATASET_INGEST_LOCK_WAIT_MS`. The LightRAG branch checks `knownDatasets` before listing, records per-page `failed` results while other pages continue, and refuses only when every result failed. `loadIngestRecords` returns empty state for `ENOENT` and a `problem` string for unreadable, invalid, or record-less files; `saveIngestRecords` refuses to overwrite an existing unreadable file and writes via a pid-suffixed temp file plus rename.
- In `packages/mcp-server/src/docs-migrate.ts`, dry-run and apply both run archive verification, archive load, record mapping, undocumented-document checks, then gate Part A before Part B. Apply additionally requires the `--part-a` marker record count to equal the live gate count. A dataset replay with any `failed` page is marked refused; pins and cutover are recorded only when every replayed dataset succeeded and the run was not a rehearsal.

## Connections

- `packages/mcp-server/src/docs-freshness.ts` depends on `packages/mcp-server/src/docs-datasets.ts` and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/docs-golden.ts` depends on `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/docs-plane-fake.ts`, `packages/mcp-server/src/docs-ingest.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-freshness.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/planes/docs-wire.ts`, `packages/mcp-server/src/planning-hash-store.ts`, `packages/mcp-server/src/docs-planning-pages.ts`, `packages/mcp-server/src/docs-index/ingest.ts`, `packages/mcp-server/src/docs-index/index.ts`, `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/skills/propose.ts`, and `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `packages/mcp-server/src/metrics-history.ts` plus injected `settle` and `idle` callbacks.
- `packages/mcp-server/src/docs-migrate.ts` depends on `packages/mcp-server/src/config.ts`, `@​substrate/corpus`, `packages/mcp-server/src/dataset-identity.ts`, `packages/mcp-server/src/docs-archive.ts`, `packages/mcp-server/src/docs-datasets.ts`, `packages/mcp-server/src/docs-ingest.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/planes/lightrag.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/parity-run.ts`, `packages/mcp-server/src/planning/checkout.ts`, `packages/mcp-server/src/planning/fs.ts`, and `packages/mcp-server/src/skills/propose.ts`.

## Review notes

- Check threshold edges in `packages/mcp-server/src/docs-freshness.ts`: `>` for staleness, `>=` for lag, zero-threshold disabling, retention boundary in the rolled-past test, and commit-plus-hash matching.
- Check marker ordering in `applyLagActions` and retry filtering in `LagSettler` whenever emit, persist, or deadline behaviour changes.
- Check `packages/mcp-server/src/docs-ingest.ts` gate order, `normalizeIngestPath` handling of `..`, backslashes, and absolute paths, symlink skipping in scans, stat-before-read size enforcement, intra-call `expected_version` planning, and dataset-lock timeout behaviour.
- Check state-file compatibility in `freshnessStateFromJson`, `loadIngestRecords`, and `saveIngestRecords`, especially omitted empty members and refusal to overwrite unreadable files.
- Check `packages/mcp-server/src/docs-migrate.ts` exit-code split between pre-effect refusals and check failures, stale `--part-a` detection, unmapped or undocumented archive refusals, and that subset or rehearsal runs record no cutover.
- Only the excerpts above were reviewed; callers and implementations outside these files were not seen.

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

- `packages/mcp-server/src/docs-freshness.ts`
- `packages/mcp-server/src/docs-golden.ts`
- `packages/mcp-server/src/docs-ingest.ts`
- `packages/mcp-server/src/docs-lag-timer.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/docs-notice.ts`
