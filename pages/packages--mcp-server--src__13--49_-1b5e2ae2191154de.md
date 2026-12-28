<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/49)","sourcesHash":"86b236afafa51e2d4188632a892a394f8d9b08e446944f80ef4e226609bdfbce","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts"]} -->
# packages/mcp-server/src (13/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search with citations, completion gating, drift and drill checks, and embedding routing, caching, sync, and drift monitoring.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)`, `UNTRUSTED_DOCS_NOTICE`, `SNIPPET_CAP`, `SearchReply`, `SearchCitation`, `SearchDeps`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `docsContextMemories`, `docsContextEvents`, `lightragDocumentDataset`, and re-exports `retrieveForSearchLightrag`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateDeps`, and `DodGateResult`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift(inputs)`, `formatDrift(report)`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and drift input/report/finding types; `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot(deps)`, `formatDriftSnapshot(snap, nowMs?)`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `DRILL_NAMES`, `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, and `signatureOf`.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter(deps)` returning a `TeiClient` plus `planesSnapshot()`, with `EMBED_PLANE_HEALTH_TTL_MS`, `EMBED_SPILLOVER_DEFAULTS`, and snapshot/stats types; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService(deps)`, `embeddingDigest`, `encodeVector`, and `decodeVector`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync(deps)` and `pointIdForHash`; `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`; `packages/mcp-server/src/event-ack.ts` exports `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, `ackSession`, and `eventAckFromEnv`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`.

## Contracts

- `searchDocs` returns an empty, degraded reply for a blank question. In `docs-search.ts`, citations are redacted, snippets capped at `SNIPPET_CAP` (1200), per-dataset reasons redacted and capped at 200, results score-sorted and capped at 10, and commit falls back to `dataset-pin:<​name>:unpinned` or `:unrecorded` markers when no document commit is known. `searchReplyStorable` returns false for degraded replies, non-empty `degraded_datasets`, or replies carrying `context`, `steering`, or `tandem`.
- `runDodGate` returns `approved` only for Linear state `completed` or a connector body with explicit `completed: true`; missing `dod` returns `dod-required` without a connector call, and unreadable Linear state, connector timeout/non-2xx/non-JSON, or a missing `completed` flag returns `dod-unavailable` with redacted, 300-character-capped detail.
- `analyzeDrift` sets `ok` only when `findings` is empty, records unreadable sources in `unavailable`, and `shaMatches` requires at least 7 characters. `readDriftSnapshot` and `formatDriftSnapshot` coerce missing or malformed probe values to `null`/`unknown` and cap output at 5 lines.
- `createEmbedRouter` throws `RangeError` for zero members, duplicate planes, or non-positive `healthTtlMs`. Its `embed` falls over only on `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; other failure reasons return immediately. `createEmbeddingService` returns `input-refused` above `MAX_TEXTS_PER_CALL` before cache lookup.
- `runEmbeddingSync` advances and saves the cursor only after all fresh entries are upserted or already present. `EmbeddingDriftDetector.observe` ignores empty batches. `parseAck` rejects malformed event ids, outcomes, consumers, and missing reasons for `declined`/`failed`.

## Connections

- `docs-search.ts` depends on `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./memory-recall.ts`, `./rag-retry.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./planning/steering-delivery.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `@​substrate/observability`, and `@​substrate/corpus`.
- `dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts` within the shown imports. `drift.ts` depends on `./lease.ts` and `./types.ts`; `drift-snapshot.ts` depends on `./drift.ts` types.
- `embed-router.ts` depends on `./planes/tei.ts` types; `embed.ts` depends on `./cache.ts`, `./embed-router.ts`, and `./planes/tei.ts`; `embed-economics.ts` depends on `./embed-router.ts` and `./planes/tei.ts`. `embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`; `embedding-drift.ts` and `episode-consolidation.ts` depend on `./recall-enhance.ts`, with the latter also on `./anda/port.ts` and `./redact.ts`.

## Review notes

- Check that any new `SearchReply` field that is per-call is added to `searchReplyStorable`, and that new degraded paths set `degraded_datasets` so partial replies are not cached.
- Check commit attribution in `cite`, `chunkDataset`, and `withCorpusProvenance` together: pin, `dataset_commit`, and corpus overrides are assigned in separate steps.
- Check `runDodGate` ordering: Linear state is read before `mirror.review(ctx)`, and the no-`dod` return occurs before the connector `fetch`.
- Check router changes against both candidate selection and `orderFor` spillover, since spillover only reorders the candidate list. Check sync changes for cursor movement on every early return.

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
- `packages/mcp-server/src/event-ack.ts`
