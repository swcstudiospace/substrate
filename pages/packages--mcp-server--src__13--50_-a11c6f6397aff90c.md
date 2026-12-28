<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/50)","sourcesHash":"49b12c9856806c70c1d08e7792f1a3610f19b82a812b2303805c559098e75ce2","sourceSha":"9684c8ff4d6b394254d0a4a457d02a68fdc0f925","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts"]} -->
# packages/mcp-server/src (13/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search and completion gating alongside drift detection, reconciliation drills, and the embedding pipeline.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs` as the main entry point, plus `SearchReply`, `SearchCitation`, `SearchDeps`, `withInferredDegraded`, `searchReplyStorable`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `planningGraphCounts`, `attachGraphHints`, `lightragDocumentDataset`, `hindsightCite`, `hindsightFallbackReply`, `parseLightRagJson`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `docsContextMemories`, `docsContextEvents`, `SNIPPET_CAP`, `STEERING_CAP`, and re-exports `retrieveForSearchLightrag` and `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, and `CONNECTOR_COMPLETE_PATH`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and the `DriftInputs`/`DriftReport`/`DriftFinding` types. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, `notApplicable`, and the `DRILL_*` constants.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and `EmbedPlaneSnapshot`/`EmbedPlaneStats`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, `runConsolidation`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`.

## Contracts

- `searchDocs` in `packages/mcp-server/src/docs-search.ts` returns a `failed` reply (empty chunks, `backend: "none"`, `degraded: true`) on an empty question. Citations are redacted and sliced to `SNIPPET_CAP`; per-dataset reasons are redacted and capped at 200 chars. `cite` falls back to `dataset-pin:<​name>:unpinned` or `:unrecorded` when no commit is known, and separately records `dataset_commit` from the pin. `withInferredDegraded` deep-clones via `structuredClone` and forces `degraded: true` when `fallback`, `backend: "hindsight"`/`"none"`, non-empty `degraded_datasets`, or malformed `degraded`/`fallback`/`tandem` markers are present. `searchReplyStorable` returns false for replies carrying `context`, `steering`, or `tandem`, for fallback/`hindsight`/`none` backends, and for non-boolean `degraded`.
- `runDodGate` in `packages/mcp-server/src/dod-gate.ts` returns `dod-unavailable` when the initial Linear state read throws, returns `approved` with `alreadyDone: true` when state type is `completed`, collects `mirror.review` failures without stopping, returns `dod-required` when `dod` is absent without calling the connector, and only approves on an explicit `completed: true` in a parsed JSON body; timeouts re-read Linear state before deciding.
- `analyzeDrift` in `packages/mcp-server/src/drift.ts` emits findings only for the `DriftKind` cases encoded in its branches, uses prefix matching in `shaMatches` with a 7-character minimum, and treats a truncated event window with no whole-ledger answer as unknown via `tipIsLogged`.
- `readDriftSnapshot` and `formatDriftSnapshot` in `packages/mcp-server/src/drift-snapshot.ts` coerce each probe through shape checks, map faults to `null`, and cap output at `MAX_DRIFT_SNAPSHOT_LINES`.
- `createEmbedRouter` in `packages/mcp-server/src/embed-router.ts` throws `RangeError` on zero members, duplicate planes, or non-positive `healthTtlMs`. Fall-over occurs only for reasons in `FALL_OVER_REASONS`; other failures return immediately. `embed` in `packages/mcp-server/src/embed.ts` returns `input-refused` above `MAX_TEXTS_PER_CALL` before any cache lookup.
- `runEmbeddingSync` in `packages/mcp-server/src/embedding-sync.ts` saves the cursor only after every fresh entry is upserted or already present; `EmbeddingDriftDetector.observe` returns `warming` until `warmup` vectors accumulate; `runConsolidation` in `packages/mcp-server/src/episode-consolidation.ts` writes nothing in `shadow` mode and stops after a `breaker-open` result in `enforce` mode.

## Connections

- `packages/mcp-server/src/docs-search.ts` depends on `./deadline.ts`, `./docs-datasets.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `@​substrate/corpus`, and `@​substrate/observability`.
- `packages/mcp-server/src/dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts` within the shown imports.
- `packages/mcp-server/src/drift.ts` depends on `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` depends on `./drift.ts` types; `packages/mcp-server/src/drills.ts` depends on `./env-flag.ts` and `./event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts` and `packages/mcp-server/src/embed-economics.ts` depend on `./planes/tei.ts` types; `packages/mcp-server/src/embed.ts` depends on `./cache.ts` and `./planes/tei.ts`; `packages/mcp-server/src/embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`.

## Review notes

- In `packages/mcp-server/src/docs-search.ts`, check that commit attribution, `dataset_commit`, and the `unrecorded`/`unpinned` markers stay distinct, that `degraded` derivation and `searchReplyStorable` agree, and that new reply fields are excluded from caching when they are per-call.
- In `packages/mcp-server/src/dod-gate.ts`, check the connector is never called without `dod` and that no path approves without an explicit `completed: true` or a `completed` Linear state.
- In `packages/mcp-server/src/drift.ts`, check idle/orphan logic still keys on the holder's own session events and that window-truncation handling does not manufacture `git.tip_unlogged`.
- In `packages/mcp-server/src/embed-router.ts`, check any new `TeiReason` is classified as plane-level or request-level correctly, since that determines fall-over and down-marking.
- In `packages/mcp-server/src/embedding-sync.ts`, check the cursor still advances only on full success and payloads still pass `payloadIsSafe` before upsert.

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

- `packages/mcp-server/src/docs-search.ts`
- `packages/mcp-server/src/dod-gate.ts`
- `packages/mcp-server/src/drift-snapshot.ts`
- `packages/mcp-server/src/drift.ts`
- `packages/mcp-server/src/drills.ts`
- `packages/mcp-server/src/embed-economics.ts`
- `packages/mcp-server/src/embed-router.ts`
- `packages/mcp-server/src/embed.ts`
- `packages/mcp-server/src/embedding-drift.ts`
- `packages/mcp-server/src/embedding-sync.ts`
- `packages/mcp-server/src/env-flag.ts`
- `packages/mcp-server/src/episode-consolidation.ts`
