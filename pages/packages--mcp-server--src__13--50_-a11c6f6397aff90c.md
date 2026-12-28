<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/50)","sourcesHash":"6df5c9a40c12f6268acf7f8b5cbad65428cc2ca0d1f0ecd0a307f14e79dde75a","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/docs-plane-fake.ts","packages/mcp-server/src/docs-planning-pages.ts","packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts"]} -->
# packages/mcp-server/src (13/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search and planning-ingest triggers, drift detection, a Definition-of-Done gate, reconciliation drills, embedding-plane reporting, and an in-memory docs-plane double for tests.

## Interface

`docs-plane-fake.ts` exports `DocsPlaneFake` (injectable `fetch`, seeded `datasets`/`chunks`, mutable failure knobs `failRetrievalWith`, `failListWith`, `failDeleteWith`, `failMetaWith`, `failUploadWhen`, `chunkShape`, `parseBehavior`, `parseDonePolls`, `answer`, `serveUploadsAsChunks`, `echoHeadings`, and inspectors `requests`, `uploads`, `deleted`, `documents`, `inFlight`/`maxInFlight`, `retrievals()`, `parses()`, `datasetLists()`), plus `FakeDataset`, `RecordedRequest`, `FakeChunkShape`, `FakeChunk`, `FakeDocument`.

`docs-planning-pages.ts` exports `PlanningPage`, `planningContentHash`, `PLANNING_SCAN_ROOTS`, `sanitizePlanningBody`, `planningPageSha`, `PlanningIngestTrigger`, `planningIngestTrigger`, `planningScrapeStateForOutcome`.

`docs-search.ts` exports `SNIPPET_CAP`, `SearchCitation`, `DegradedDataset`, `DocsContext`, `SearchReply`, `withInferredDegraded`, `DocsReasonClass`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `LightragRetriever`, `LightragDatasetList`, context limits, `docsContextMemories`, `docsContextEvents`, `DatasetPin`, `SearchDeps`, `STEERING_CAP`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `LightRagHit`, `parseLightRagJson`, `hindsightCite`, `DocsBreakerState`, `hindsightFallbackReply`, `searchDocs`, `attachGraphHints`, `TandemLegStatus`, `TandemNote`, `lightragDocumentDataset`, and re-exports `retrieveForSearchLightrag` and `UNTRUSTED_DOCS_NOTICE`.

`dod-gate.ts` exports `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, `runDodGate`. `drift.ts` exports `DEFAULT_IDLE_SECONDS`, drift input/report types, `extractCommitSha`, `shaMatches`, `analyzeDrift`, `formatDrift`. `drift-snapshot.ts` exports `DriftViewCount`, `DriftSnapshot`, `DriftSnapshotDeps`, `DRIFT_LAG_BUDGET_MS`, `readDriftSnapshot`, `MAX_DRIFT_SNAPSHOT_LINES`, `formatDriftSnapshot`. `drills.ts` exports `DRILL_NAMES`, `DrillName`, drill constants, `drillsFromEnv`, `Divergence`, `DrillResult`, `notApplicable`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`. `embed-economics.ts` exports `PlaneCost`, `PLANE_COSTS`, `PlaneEconomicsRow`, `planeEconomicsRows`, `renderPlaneEconomicsPanel`.

## Contracts

In `docs-plane-fake.ts`, retrieval without non-empty `dataset_ids` returns HTTP 400 `code:102`; upload without multipart `file` parts returns 400 `code:101`; unknown routes return 404; unknown dataset/document ids return `code:102`; uploads start `UNSTART`, `parse` moves them to `RUNNING`, and `listDocuments` advances polls to `DONE` after `parseDonePolls` or `FAIL` when `parseBehavior` is `fail`. Duplicate dataset names receive `(n)` suffixes; retrieval slices to `page_size` (default 30).

In `docs-planning-pages.ts`, `planningContentHash` sorts `key\nsha` pairs and slices to `maxPages`; `planningIngestTrigger` with `previous === null` reports `planning-initial`, with no moved keys `planning-unchanged`, otherwise `planning-changed:<​n>`. `planningScrapeStateForOutcome` returns `SUCCESS` for `total===0` or `failed===0`, `PARTIAL` for `0<​failed<​total`, else `ERROR`.

In `docs-search.ts`, `searchDocs` routes empty questions to `failed`; `withInferredDegraded` forces `degraded:true` for fallback/`hindsight`/`none`/non-empty `degraded_datasets` and for malformed `degraded`, `fallback`, `degraded_datasets`, or tandem fields, and returns a clone. `searchReplyStorable` returns false when `context`, `steering`, or `tandem` keys exist, when `fallback` is present, backend is `hindsight`/`none`, or degradation is present. Citations redact fields and truncate snippets to `SNIPPET_CAP`; per-dataset reasons redact and truncate to 200 chars; `parseLightRagJson` caps at 10 hits and returns `[]` for unrecognized shapes.

In `dod-gate.ts`, `runDodGate` returns refused `dod-unavailable` when the initial Linear read throws, approves with `alreadyDone:true` when Linear state type is `completed`, returns `dod-required` without calling the connector when `dod` is absent, and approves only when the connector JSON `completed === true`; non-2xx, non-JSON, missing flag, body-read failure, and timeout paths all return refused variants, with timeout re-reading Linear state.

In `drift.ts`, `shaMatches` requires prefix match with shorter length ≥7; `analyzeDrift` only compares git/ledger when both sources are true, only emits `git.tip_unlogged`/`ledger.silent` when `tipIsLogged` is decided, and treats truncated windows as unknown. `lease.idle` measures from last work-kind event or `claimed_at`, excluding heartbeats; `work.unclaimed` skips held, completed/canceled, and events older than the idle window.

In `drift-snapshot.ts`, missing or throwing probes and unrecognized shapes coerce to `null` (unknown), distinct from `[]` (clean); `formatDriftSnapshot` returns one line only when clean and fresh (`lagMs <​= DRIFT_LAG_BUDGET_MS`), otherwise up to `MAX_DRIFT_SNAPSHOT_LINES`. In `drills.ts`, `drillsFromEnv` clamps interval to 60–86400 defaulting to 900; `DivergenceThrottle.shouldReport` suppresses repeats within its window. In `embed-economics.ts`, `servedShare` is `null` when total served is 0, and unconfigured planes render without served numbers.

## Connections

`docs-plane-fake.ts` depends on `DocsChunk` from `./planes/docs-wire.ts`. `docs-planning-pages.ts` depends on `node:crypto`, `stripRemoteImages` from `@​substrate/corpus`, `IngestPage` from `./docs-ingest.ts`, and `planningPageKey` from `./planning-hash-store.ts`. `docs-search.ts` depends on `node:crypto`, `@​substrate/observability`, `@​substrate/corpus`, and local `deadline.ts`, `event.ts`, `docs-datasets.ts`, `memory-recall.ts`, `rag-retry.ts`, `tandem-recall.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `planning/steering-delivery.ts`, `redact.ts`, `config.ts`, `docs-ingest.ts`, `docs-index/index.ts`, `dataset-identity.ts`, `types.ts`, `docs-notice.ts`. `dod-gate.ts` depends only on types from `./mirror.ts` and `redact` from `./redact.ts`. `drift.ts` depends on `./lease.ts` and `./types.ts`; `drift-snapshot.ts` on `./drift.ts`; `drills.ts` on `./env-flag.ts` and `./event-seq.ts`; `embed-economics.ts` on `./embed-router.ts` and `./planes/tei.ts`.

## Review notes

Check any change to `docs-plane-fake.ts` against the client wire shapes: multipart recording records byte counts not text, `minimal` chunk shape omits ids/score, and `serveUploadsAsChunks`/`echoHeadings` alter metadata echo. Check `docs-search.ts` changes for cache/store boundaries (`withInferredDegraded`, `searchReplyStorable`), shared-deadline and retry logic, dataset attribution via `lightragDocumentDataset`, and tandem merging never rejecting. Check `dod-gate.ts` for approval only on explicit `completed:true` and redacted, capped details. Check `drift.ts` boundary cases for abbreviated SHAs, truncated event windows, and idle thresholds; `drift-snapshot.ts` for unknown-vs-clean distinction; `drills.ts` for throttle expiry; `embed-economics.ts` for null-share rendering.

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

- `packages/mcp-server/src/docs-plane-fake.ts`
- `packages/mcp-server/src/docs-planning-pages.ts`
- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/dod-gate.ts`
- `packages/mcp-server/src/drift-snapshot.ts`
- `packages/mcp-server/src/drift.ts`
- `packages/mcp-server/src/drills.ts`
- `packages/mcp-server/src/embed-economics.ts`
