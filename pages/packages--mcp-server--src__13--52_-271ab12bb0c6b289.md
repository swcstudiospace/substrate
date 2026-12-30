<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/52)","sourcesHash":"53902854c38d4209e9946b524a53cc3c8ff6cab08be948dc6f10a44a1c087644","sourceSha":"2c719a0e3b5724a02e55ea07100f997b9736a6ad","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (13/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` ingests documentation pages into the LightRAG and document-index planes, schedules freshness-lag checks, migrates archived lightrag data to LightRAG, and provides planning-page helpers and test doubles for those flows.

## Interface

- `packages/mcp-server/src/docs-ingest.ts` exports ingest entry points `ingestDocs`, `preflightIngestPages`, `ingestPageRefusal`, batching helpers `batchPagesForIngest` and `batchIngestPages`, scanners `scanIngestPages`, `readSkillsCheckoutPages` and `skillsCheckoutRoots`, planning extraction `isPlanningPage`, `planningPhaseOf`, `extractPlanningGraphHint` and `planningHintFromJson`, gating helpers `findingRules`, `normalizeIngestPath` and `changeSha`, provenance lookup `documentProvenance`, persistence `loadIngestRecords` and `saveIngestRecords`, constants `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES` and `DEFAULT_INGEST_ROOTS`, and the `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestRecord` and `IngestDeps` types; it also re-exports `packages/mcp-server/src/docs-planning-pages.ts`.
- `packages/mcp-server/src/docs-planning-pages.ts` exports `planningContentHash`, `PLANNING_SCAN_ROOTS`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger` and `planningScrapeStateForOutcome`; within the shown source, `docs-ingest.ts` calls `planningScrapeStateForOutcome`.
- `packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimer` with `start`, `stop` and `flush`, driven by injected `settle`, `idle` and `intervalS`.
- `packages/mcp-server/src/docs-migrate.ts` exports the CLI entry `main`, `parseMigrateArgs`, `runDryRun`, `runApply`, `runGate`, archive helpers `loadArchive`, `mapRecords` and `migrationKnown`, marker helpers `partAMarker` and `partARecorded`, `APPROVAL_ENV` and `DATASET_INGEST_LAYOUT`; within the shown source, its replay calls `ingestDocs`, `loadIngestRecords` and `saveIngestRecords`.
- `packages/mcp-server/src/docs-notice.ts` exports the string constant `UNTRUSTED_DOCS_NOTICE` and has no imports in the shown source.
- `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose `fetch` property is injectable as a fetch implementation and whose `requests`, `uploads`, `deleted`, `documents`, `chunks` and failure-injection fields record or control its behaviour.

## Contracts

- `ingestDocs` refuses before any upload when `surface` is null, `vmGuest` is true, the selected backend is unconfigured, or `pages` is empty, returning `{ok: false, refused: true, reason, changed}` outcomes and emitting a locator-only warning when a surface exists.
- Per page, `checkIngestPage` checks in order: missing `source_url`, `path` or `real_path` outside roots after `normalizeIngestPath` dot-segment resolution, page size over 1,000,000 bytes or call total over 5,000,000 bytes after `stripRemoteImages`, then redactor findings over body, `source_url`, `commit`, `heading_path` and graph strings; any failure refuses the whole call in `ingestDocs`.
- `normalizeIngestPath` converts backslashes, refuses absolute paths, and returns null when `..` climbs past the root.
- Scan functions skip symbolic-link roots and entries, stat-check size before reading, and sort by path; `scanIngestPages` skips unreadable entries while `readSkillsCheckoutPages` rethrows non-ENOENT failures, and `skillsCheckoutRoots` only roots directories passing `SKILL_NAME_RE` that contain a regular `SKILL.md`.
- Ingest records are keyed by dataset and source URL, version starts at 1 and increments per replacement, an `expected_version` mismatch is checked for all pages before the first upload and returns `version.stale` with `outcome: "conflict"`, and per-dataset work runs under an in-process queue that refuses `dataset-lock-timeout` after the configured wait.
- On the LightRAG path shown, an unchanged hash returns `unchanged`, concurrent same-key same-hash uploads share the in-flight task, a failed page is recorded `failed` and later pages for a failed key are not written, and if every page failed the call is refused; optional prune of a superseded document records `pruned_document_id` or a non-fatal `prune: "failed: …"`.
- `loadIngestRecords` starts empty on ENOENT, reports a `problem` string and returns empty state on unreadable, invalid-JSON or records-less files, defaults legacy record versions to 1, and loads version lists through `versionsFromJson`; `saveIngestRecords` refuses to overwrite an existing unreadable file and writes via a pid-suffixed temp file renamed into place.
- `DocsLagTimer.start` is idempotent, unrefs its interval handle and runs a pass immediately; `run` is single-flight and `flush` swallows rejections from the pass and from `idle`.
- `docs-migrate.ts` requires archive verification, inventory mapping and a passing parity gate before ingestion, refuses unmapped records and documents lacking commit or source URL, requires `--apply` to present a `--part-a` file whose recorded record count equals the live gate's, checks `SUBSTRATE_DOCS_MIGRATE_APPROVED=1` in `main`, returns exit 2 for flag, archive, `LIGHTRAG_URL`, state-file, missing `--part-a` and approval refusals, and records pins and a cutover only on a fully successful non-rehearsal whole-archive apply.
- `DocsPlaneFake.fetch` records every request, rejects JSON document uploads with `code: 101`, requires `dataset_ids` on retrieval, creates suffixed dataset names on collision, and leaves unparsed documents `UNSTART`.

## Connections

- `packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus` for `stripRemoteImages`, `corpusDocumentName` and `isSafeCorpusName`, on `./dataset-identity.ts`, `./docs-datasets.ts`, `./docs-freshness.ts`, `./config.ts`, `./docs-search.ts`, `./planes/lightrag.ts`, `./planes/docs-wire.ts`, `./planning-hash-store.ts`, `./docs-planning-pages.ts`, `./docs-index/ingest.ts`, `./docs-index/index.ts`, `./redact.ts`, `./skills/propose.ts` and `./types.ts`.
- `packages/mcp-server/src/docs-migrate.ts` depends on `./config.ts`, `@​substrate/corpus`, `./dataset-identity.ts`, `./docs-archive.ts`, `./docs-datasets.ts`, `./docs-ingest.ts`, `./event.ts`, `./planes/lightrag.ts`, `./parity-run.ts`, `./planning/checkout.ts`, `./planning/fs.ts` and `./skills/propose.ts`.
- `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `./metrics-history.ts`; `packages/mcp-server/src/docs-planning-pages.ts` depends on `@​substrate/corpus`, `./docs-ingest.ts` types and `./planning-hash-store.ts`; `packages/mcp-server/src/docs-plane-fake.ts` depends on the `DocsChunk` type from `./planes/docs-wire.ts`.

## Review notes

- Check gate ordering and that new metadata fields are added to the `findingRules` scan input in `checkIngestPage`, since the scan covers body plus outgoing metadata.
- Check any change to `normalizeIngestPath`, roots handling or symlink handling against both `path` and `real_path`, and against directory and single-file roots.
- Check version-plan changes in `firstVersionConflict` and `staleVersion` for the absent-record, planned-in-call and saved-record cases, and that the check still runs before writes under the dataset lock.
- Check `changed` reporting on partial LightRAG failures, since callers use it to persist records and invalidate caches.
- Check state-file changes against the unreadable-file non-overwrite rule in `saveIngestRecords` and legacy-record handling in `loadIngestRecords`.
- Check `DocsPlaneFake` route shapes whenever plane client calls change, since tests are held to the fake's shapes.
- Check `docs-migrate.ts` replay roots and dataset layouts when adding datasets, since pages outside the selected roots are refused as `outside-roots`.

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
