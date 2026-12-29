<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/51)","sourcesHash":"53902854c38d4209e9946b524a53cc3c8ff6cab08be948dc6f10a44a1c087644","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/docs-ingest.ts","packages/mcp-server/src/docs-lag-timer.ts","packages/mcp-server/src/docs-migrate.ts","packages/mcp-server/src/docs-notice.ts","packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts"]} -->
# packages/mcp-server/src (13/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements fail-closed document ingest, planning-page tracking, freshness-lag scheduling, and the lightrag-to-LightRAG migration for the docs plane, with a test double for that plane.

## Interface

`packages/mcp-server/src/docs-ingest.ts` exports `ingestDocs`, `ingestPageRefusal`, `preflightIngestPages`, `scanIngestPages`, `readSkillsCheckoutPages`, `skillsCheckoutRoots`, `batchPagesForIngest`, `batchIngestPages`, `isPlanningPage`, `planningPhaseOf`, `extractPlanningGraphHint`, `planningHintFromJson`, `findingRules`, `normalizeIngestPath`, `changeSha`, `documentProvenance`, `loadIngestRecords`, `saveIngestRecords`, and the constants `INGEST_PAGE_MAX_BYTES`, `INGEST_CALL_MAX_BYTES`, and `DEFAULT_INGEST_ROOTS`, plus types including `IngestPage`, `IngestInput`, `IngestOutcome`, `IngestRecord`, `IngestDeps`, and `ScanIo`. It re-exports `packages/mcp-server/src/docs-planning-pages.ts`.

`packages/mcp-server/src/docs-planning-pages.ts` exports `planningContentHash`, `sanitizePlanningBody`, `planningPageSha`, `planningIngestTrigger`, `planningScrapeStateForOutcome`, `PLANNING_SCAN_ROOTS`, and `PlanningPage`. Within the supplied sources, `packages/mcp-server/src/docs-ingest.ts` uses `planningPageKey` and `planningScrapeStateForOutcome`.

`packages/mcp-server/src/docs-lag-timer.ts` exports `DocsLagTimer` with `start()`, `stop()`, and `flush()`, taking injected `settle`, `idle`, `intervalS`, and optional `timers`.

`packages/mcp-server/src/docs-migrate.ts` exports `parseMigrateArgs`, `partAMarker`, `partARecorded`, `loadArchive`, `migrationKnown`, `mapRecords`, `runGate`, `runDryRun`, `runApply`, `main`, `DATASET_INGEST_LAYOUT`, and `APPROVAL_ENV`. Inside it, `replayDataset` calls `ingestDocs`, and `runApply` calls `loadIngestRecords` and `saveIngestRecords`.

`packages/mcp-server/src/docs-notice.ts` exports only `UNTRUSTED_DOCS_NOTICE`. `packages/mcp-server/src/docs-plane-fake.ts` exports `DocsPlaneFake`, whose injected `fetch` records requests and serves dataset, document, parse, delete, and retrieval routes, plus fixture types and controls.

## Contracts

In `packages/mcp-server/src/docs-ingest.ts`, `ingestDocs` refuses with `changed: false` when `surface` is null (`unauthenticated`), when `vmGuest` is true (`vm-guest`), when no plane is configured (`lightrag-not-configured` or `doc-index-not-configured`), or when `pages` is empty (`no-pages`). Per page, `checkIngestPage` refuses, in order, for missing `source_url`, `path` or `real_path` outside roots after `normalizeIngestPath` dot-segment resolution, stripped body over 1,000,000 bytes, cumulative call size over 5,000,000 bytes, and any `findingRules` hit over body, `source_url`, `commit`, `heading_path`, and planning-graph strings (`secret-findings`). `findingRules` runs `REDACTION_RULES`, `redactSkillContent`, and a `redact` difference fallback (`unknown-rule`).

Scanning lstat-checks roots and entries, never follows symbolic links as roots or inside trees, stat-checks size before reading, and sorts by path. `scanIngestPages` skips absent or unreadable entries; `readSkillsCheckoutPages` fails the scan on non-missing read errors. `skillsCheckoutRoots` only accepts directories matching `SKILL_NAME_RE` that hold a regular `SKILL.md`.

Uploads are hash-idempotent via `changeSha` (sanitized body, plus graph entities and relations when a hint exists) and deduplicate concurrent retries through the `locks` map. `expected_version` is planned for the whole call by `firstVersionConflict` under the per-dataset ingest lock before any write; a mismatch refuses `version.stale` with `outcome: "conflict"`, `current_version`, optional `conflict_with`, and `verified_persisted: false`. The dataset lock refuses `dataset-lock-timeout` after `datasetLockWaitMs` or 180,000 ms. On the LightRAG path, individual page failures are recorded as `failed`; if nothing landed, the call refuses, otherwise it returns `partial: true`. Superseded documents are pruned only when `prune` is true, with failures recorded as `prune: "failed: …"` without failing the page.

State persistence is version 2 (`records`, `versions`, optional `triggers` and `lag`). Loading a missing file yields empty state; a corrupt or unreadable file yields empty state with a `problem` string, and `saveIngestRecords` refuses to overwrite an existing unreadable file. Saves write a PID-suffixed temp file and rename it.

`packages/mcp-server/src/docs-lag-timer.ts` makes `start()` idempotent, unrefs its interval, keeps `run()` single-flight, and makes `flush()` swallow rejections from the pass and `idle()`.

`packages/mcp-server/src/docs-migrate.ts` verifies the archive, requires every archived record to map to an archived dataset and every document to carry `commit` and `source_url`, then runs Part A before Part B of the parity gate before ingesting. `runApply` also requires the `--part-a` file to contain the current gate's record count. A dataset with any failed page is refused; pins and the cutover event are recorded only on a fully successful, non-rehearsal, whole-archive apply.

## Connections

`packages/mcp-server/src/docs-ingest.ts` depends on `@​substrate/corpus` (`stripRemoteImages`, `corpusDocumentName`, `isSafeCorpusName`), `./docs-datasets.ts`, `./docs-freshness.ts`, `./planes/lightrag.ts`, `./docs-index/ingest.ts`, `./redact.ts`, `./dataset-identity.ts`, `./planning-hash-store.ts`, and `./docs-planning-pages.ts`. `packages/mcp-server/src/docs-migrate.ts` depends on `./docs-archive.ts`, `./parity-run.ts`, `./dataset-identity.ts`, `./planning/checkout.ts`, and `@​substrate/corpus`. `packages/mcp-server/src/docs-lag-timer.ts` depends only on the `TimerApi` type from `./metrics-history.ts` and injected callbacks. `packages/mcp-server/src/docs-plane-fake.ts` depends on the `DocsChunk` type from `./planes/docs-wire.ts`.

## Review notes

Check that any new refusal stays fail-closed, locator-only in warnings, and ordered before uploads. Verify path changes against both `path` and `real_path`, symlink handling, and the stat-before-read size cap. Check that redactor coverage still includes metadata and graph strings, and that `changeSha` changes exactly when uploaded content or graph data changes. For version changes, test planned multi-page conflicts, unchanged pages, and failed earlier pages. For persistence, test version-1 loading, corrupt files, and the no-overwrite rule. For `packages/mcp-server/src/docs-migrate.ts`, check that exit codes (0 success, 1 check or replay failure, 2 refusal before effect) and the stale-marker refusal are preserved. For `packages/mcp-server/src/docs-plane-fake.ts`, check that retrieval still rejects missing `dataset_ids` and that document run progression matches what ingest polling expects.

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
