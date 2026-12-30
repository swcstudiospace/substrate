<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/52)","sourcesHash":"0d9999540d4e9d8b9fc17eac24ca3bff552af663f96897d4ce0af66a1839c0b3","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts"]} -->
# packages/mcp-server/src (14/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search, a Definition-of-Done gate, drift and drill reporting, and embedding routing, caching, drift detection, and synchronisation for the MCP server.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)`, `withInferredDegraded`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `lightragDocumentDataset`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `docsContextMemories`, `docsContextEvents`, plus types `SearchCitation`, `SearchReply`, `SearchDeps`, `DegradedDataset`, `DocsContext`, `DatasetPin`, `LightragRetriever`, `LightragDatasetList`, `TandemNote`, and constants `SNIPPET_CAP`, `STEERING_CAP`, `DOCS_CONTEXT_*`. Internally `searchDocs` calls `searchDocsPlane`, which calls retrieval, `cite`, `withCorpusProvenance`, `mergeTandem`, and fallback helpers.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, and `CONNECTOR_COMPLETE_PATH`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and `Drift*` types. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DriftSnapshot`, `DriftSnapshotDeps`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `notApplicable`, `signatureOf`, `DivergenceThrottle`, `DRILL_NAMES`, and related constants/types.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter`, `EmbedRouter`, `EmbedPlaneSnapshot`, `EmbedPlaneStats`, `EMBED_*` constants. `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`, `EmbeddingService`, `EmbeddingResult`, `EMBED_ANSWER_PLANES`. `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`, `DriftOptions`, `DriftState`, `DriftPhase`. `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`, `SyncEntry`, `EmbeddingSyncDeps`, `SyncReport`, batch constants. `packages/mcp-server/src/env-flag.ts` exports `envFlag`, called by `drillsFromEnv` in the shown code.

## Contracts

`searchDocs` returns an empty, `degraded: true`, `backend: "none"` reply for blank questions or unreadable datasets instead of throwing; LightRAG/index failures retry where `retryableLightragFailure` permits, then use Hindsight fallback or the same degraded shape. Citations are redacted, snippets sliced to `SNIPPET_CAP`, sorted by descending score, and sliced to 10. `withInferredDegraded` returns a cloned object and forces `degraded: true` for fallback, `hindsight`/`none` backends, non-empty `degraded_datasets`, or malformed `degraded`/`fallback`/`tandem` markers; tandem secondary-leg `timeout`/`failed` alone does not imply degradation. `searchReplyStorable` returns false for replies with `context`, `steering`, or `tandem`, and for fallback/`hindsight`/`none` or degraded/partial replies.

`runDodGate` makes no connector call without `dod`; approval requires Linear state type `completed` or a connector body with `completed === true`. Non-2xx, timeout without completed Linear state, unreachable connector, unreadable body, non-JSON, or missing `completed` returns `dod-unavailable` or `dod-refused`; mirror review failures are collected in `mirrorFailures` and execution continues. Details are redacted and capped at 300 characters.

`analyzeDrift` only emits findings for source combinations marked readable; a truncated event window without `tip_logged` yields an `unavailable` entry rather than `git.tip_unlogged`. `readDriftSnapshot`/`formatDriftSnapshot` coerce probe output, map faults to `null`, render `null` as `unknown`, and reserve `none`/clean rendering for zero counted drift. `DivergenceThrottle.shouldReport` suppresses a repeated signature within its window.

The embed router falls over only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; other failure reasons return immediately, and total failure returns the first attempted failure. `createEmbeddingService` bypasses cache when unconfigured/disabled, deduplicates clamped texts, keys vectors by model and generation, and treats cache read failure as misses. `runEmbeddingSync` saves the cursor only after all non-duplicate batch entries are present or upserted; embed, prepare, or upsert failure returns a status without advancing it.

## Connections

`packages/mcp-server/src/docs-search.ts` depends on `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./memory-recall.ts`, `./rag-retry.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./planes/lightrag-graph.ts`, `./planning/steering-delivery.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `./docs-notice.ts`, `./types.ts`, `@​substrate/corpus`, and `@​substrate/observability`. `packages/mcp-server/src/dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts` in the shown code. `packages/mcp-server/src/drift.ts` depends on `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` type-imports `./drift.ts`. `packages/mcp-server/src/drills.ts` depends on `./env-flag.ts` and `./event-seq.ts`. `packages/mcp-server/src/embed-router.ts` and `packages/mcp-server/src/embed-economics.ts` depend on `./planes/tei.ts` types; `packages/mcp-server/src/embed.ts` also depends on `./cache.ts`. `packages/mcp-server/src/embedding-drift.ts` depends on `./recall-enhance.ts`; `packages/mcp-server/src/embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`.

## Review notes

Check any change to `SearchReply.degraded`, `backend`, `fallback`, `degraded_datasets`, or `tandem` against both `withInferredDegraded` and `searchReplyStorable`, including malformed non-boolean/non-array values. Check dataset attribution changes against `chunkDataset`, `lightragDocumentDataset`, pins, and corpus parsing so citations do not take another dataset's `dataset_commit`. Check `runDodGate` timeout and already-completed paths before the connector call. Check drift changes for truncated-window, expired-lease, and completed-node exclusions. Check embed changes for fall-over versus immediate-return reasons, cache generation/model keying, spillover ordering, and sync cursor advancement.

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
