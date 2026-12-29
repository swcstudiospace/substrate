<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/50)","sourcesHash":"89c6c79782d44be706893ad1a8bae7c940642b88e09301879bd687e88e359814","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts"]} -->
# packages/mcp-server/src (13/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search, completion gating, drift detection, and embedding routing, caching, and monitoring for the MCP server.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs`, `withInferredDegraded`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `docsContextMemories`, `docsContextEvents`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, plus types `SearchCitation`, `SearchReply`, `SearchDeps`, `DegradedDataset`, `DocsContext`, `LightragRetriever`, and constants `SNIPPET_CAP`, `STEERING_CAP`, `DOCS_CONTEXT_*`, re-exported `retrieveForSearchLightrag` and `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate`, `CONNECTOR_COMPLETE_PATH`, and types `DodEvidence`, `DodGateDeps`, `DodGateResult`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and drift input/report types. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, `notApplicable`, `DRILL_NAMES`, and related constants/types.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and health/spillover constants/types; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, `renderPlaneEconomicsPanel`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`, `EMBED_ANSWER_PLANES`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`.

## Contracts

- `searchDocs` in `packages/mcp-server/src/docs-search.ts` returns empty `chunks` with `backend: "none"`, `degraded: true` on blank questions, unreadable datasets, or backend failure, optionally substituting a Hindsight reply; it sorts citations by score, caps at 10, redacts and caps snippets at `SNIPPET_CAP`, and caps per-dataset reasons at 200 characters. `searchReplyStorable` returns false for replies with `context`, `steering`, or `tandem`, with `fallback`, `backend: "hindsight"`/`"none"`, non-boolean `degraded`, or non-empty `degraded_datasets`. `withInferredDegraded` corrects contradictory `degraded: false`, treats malformed `tandem`/`fallback`/`degraded_datasets` as degraded, and returns a `structuredClone` copy when possible.
- `runDodGate` in `packages/mcp-server/src/dod-gate.ts` approves only if Linear state is already `completed` or the connector reply parses with `completed: true`; missing `dod` yields `dod-required` without a connector call, and unreadable state, timeout without completed state, non-2xx, unreadable body, or non-JSON yields `dod-unavailable`, with details redacted and capped at 300.
- `analyzeDrift` in `packages/mcp-server/src/drift.ts` sets `ok` only when `findings` is empty, requires prefix length ≥7 in `shaMatches`, and, in the shown code, suppresses `work.unclaimed` for events older than the idle window or on completed/canceled nodes. `formatDriftSnapshot` in `packages/mcp-server/src/drift-snapshot.ts` returns at most 5 lines and coerces missing/invalid probe values to `null` rendered as `unknown`, distinct from empty `views` rendered as `none`.
- `createEmbedRouter` in `packages/mcp-server/src/embed-router.ts` throws `RangeError` for zero/duplicate members or non-positive `healthTtlMs`; it falls over only on `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, `dim-mismatch`, returns `input-refused`/`bad-response` immediately, and returns the first failure when all candidates fail.
- `createEmbeddingService` in `packages/mcp-server/src/embed.ts` rejects `texts.length > MAX_TEXTS_PER_CALL` with `input-refused` before cache lookup, keys entries by `embeddingDigest(model, text, generation)`, returns `bad-response` if any clamped text lacks a vector, and swallows cache read/write failures. `runEmbeddingSync` in `packages/mcp-server/src/embedding-sync.ts` clamps batch size to 1–256, returns status reports instead of rejecting on embed/plane failure, counts payload-unsafe points in `refusedPayloads`, and saves the cursor only after all fresh entries are present or upserted. `EmbeddingDriftDetector.observe` in `packages/mcp-server/src/embedding-drift.ts` ignores empty batches, reports dimension mismatch as drift `1`, and alerts once on crossing `threshold` until drift falls below `clearBelow`. `envFlag` in `packages/mcp-server/src/env-flag.ts` is true only for `1|true|yes|on` case-insensitively after trim.

## Connections

- `packages/mcp-server/src/docs-search.ts` imports `deadline.ts`, `event.ts`, `docs-datasets.ts`, `memory-recall.ts`, `rag-retry.ts`, `tandem-recall.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `redact.ts`, `config.ts`, `docs-ingest.ts`, `docs-index/index.ts`, `dataset-identity.ts`, `docs-notice.ts`, `@​substrate/corpus`, and `@​substrate/observability`.
- `packages/mcp-server/src/dod-gate.ts` imports only types from `mirror.ts` and `redact` from `redact.ts` in the shown code. `packages/mcp-server/src/drift.ts` depends on `lease.ts` and `types.ts`; `packages/mcp-server/src/drift-snapshot.ts` on `drift.ts`; `packages/mcp-server/src/drills.ts` on `env-flag.ts` and `event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts` depends on `planes/tei.ts`; `packages/mcp-server/src/embed-economics.ts` on `embed-router.ts` and `planes/tei.ts`; `packages/mcp-server/src/embed.ts` on `cache.ts`, `embed-router.ts`, and `planes/tei.ts`; `packages/mcp-server/src/embedding-drift.ts` on `recall-enhance.ts`; `packages/mcp-server/src/embedding-sync.ts` on `planes/qdrant.ts`, `memory-quota.ts`, `redact.ts`, and `vector-collections.ts`.

## Review notes

- Check changes to `searchReplyStorable`/`withInferredDegraded` in `packages/mcp-server/src/docs-search.ts` keep degraded, fallback, tandem, context, and steering replies out of caches, and keep `cite` commit markers (`recorded`/`unpinned`/`unrecorded`) consistent with `citationProvenanceCounts`.
- Check `runDodGate` in `packages/mcp-server/src/dod-gate.ts` still makes no connector call without `dod` and never approves on truthy non-`true` `completed` values.
- Check router changes in `packages/mcp-server/src/embed-router.ts` preserve the fall-over versus immediate-return reason split and the `setAdmitted` refusal for the first/unknown plane. Check sync changes in `packages/mcp-server/src/embedding-sync.ts` never advance the cursor after partial upsert failure.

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
