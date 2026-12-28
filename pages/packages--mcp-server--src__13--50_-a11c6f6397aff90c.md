<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/50)","sourcesHash":"825e84f3f4f410982b100499648605cb07f0c4b26adb04be46b9736c6c5f0e9c","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts"]} -->
# packages/mcp-server/src (13/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This subset of `packages/mcp-server/src` provides docs search and citation shaping, a Linear completion gate, drift and reconciliation checks, and the embedding routing, caching, sync, and monitoring pipeline.

## Interface

- `packages/mcp-server/src/docs-search.ts`: exports `searchDocs`, `SearchDeps`, `SearchReply`, `SearchCitation`, `DegradedDataset`, `DocsContext`, `withInferredDegraded`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `lightragDocumentDataset`, `docsContextMemories`, `docsContextEvents`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `retrieveForSearchLightrag`, `UNTRUSTED_DOCS_NOTICE`, `SNIPPET_CAP`, `STEERING_CAP`, and context limits. Callers inject datasets, pins, provenance, retrievers, tandem, and fallback through `SearchDeps`.
- `packages/mcp-server/src/dod-gate.ts`: exports `runDodGate`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, and `CONNECTOR_COMPLETE_PATH`.
- `packages/mcp-server/src/drift.ts`: exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DriftInputs`, `DriftReport`, `DriftFinding`, and `DEFAULT_IDLE_SECONDS`; `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts`: exports `DRILL_NAMES`, `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, and `notApplicable`.
- `packages/mcp-server/src/embed-router.ts`: exports `createEmbedRouter` returning an `EmbedRouter` with `embed`, `info`, `health`, `probe`, `snapshot`, and `planesSnapshot`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, and `decodeVector`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`.

## Contracts

- `searchDocs` returns an empty degraded reply for blank questions and backend failures rather than throwing. `cite` redacts fields, caps snippets at `SNIPPET_CAP`, uses the chunk or ingest-record commit, otherwise emits `dataset-pin:<​name>:unpinned` or `:unrecorded`, and keeps `dataset_commit` separate. `withInferredDegraded` treats fallback, `hindsight`, `none`, non-empty `degraded_datasets`, and malformed markers as degraded regardless of a contradictory `degraded: false`, and clones its result. `searchReplyStorable` refuses replies carrying `context`, `steering`, or `tandem`, plus fallback, `hindsight`/`none`, non-boolean `degraded`, or non-empty `degraded_datasets`. LightRAG retries exclude circuit-open and deadline failures; index lexical-only replies are marked degraded with every readable dataset listed.
- `runDodGate` approves only on Linear state `completed` or an explicit connector `completed: true`. Missing `dod` produces `dod-required` without calling the connector; mirror review failures are collected and the sequence continues; transport, timeout, non-2xx, body-read, JSON, and missing-flag failures produce `dod-unavailable` or `dod-refused` with redacted, capped detail. A timeout re-reads Linear state before refusing.
- `analyzeDrift` distinguishes unknown sources via `sources` and `unavailable`; a truncated event window without the git tip is inconclusive, not `git.tip_unlogged`. `lease.idle` measures from the last work-kind event or `claimed_at`, not heartbeat; `work.unclaimed` ignores old events and completed or canceled nodes. `readDriftSnapshot` and `formatDriftSnapshot` coerce malformed probe values to `null`/unknown, preserve empty views as clean, and return at most five lines.
- `createEmbedRouter` throws on zero or duplicate planes and invalid `healthTtlMs`. Fall-over occurs only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; `input-refused` and `bad-response` return immediately. All-candidate failure returns the first failure. Spillover applies only to bulk calls when local interactive p95 exceeds the configured bound.
- The embedding service keys cache entries by SHA-256 of model plus text, validates dimension and decoded bytes, deduplicates clamped texts, checks `MAX_TEXTS_PER_CALL` before lookup, and stamps answers `local`, `tailnet`, `cache`, or `mixed`. `runEmbeddingSync` advances its cursor only after all required upserts succeed, deduplicates by bank collection and content hash, and counts payloads failing `payloadIsSafe` without sending them. `EmbeddingDriftDetector` reports `warming` until warmup, treats dimension change as drift `1`, and alerts once per drifting run until drift falls below `clearBelow`. `envFlag` is true only for `1`, `true`, `yes`, or `on`, case-insensitive after trimming. `runConsolidation` does nothing when `off`, writes nothing when `shadow`, requires member ids for a summary, and stops enforcing at `breaker-open`.

## Connections

`packages/mcp-server/src/docs-search.ts` depends on `deadline.ts`, `event.ts`, `docs-datasets.ts`, `memory-recall.ts`, `rag-retry.ts`, `tandem-recall.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `planning/steering-delivery.ts`, `redact.ts`, `config.ts`, `docs-ingest.ts`, `docs-index/index.ts`, `dataset-identity.ts`, `docs-notice.ts`, `@​substrate/corpus`, and `@​substrate/observability`. `packages/mcp-server/src/dod-gate.ts` depends only on `mirror.ts` types and `redact.ts` within this subset. `packages/mcp-server/src/drift.ts` depends on `lease.ts` and `types.ts`; `packages/mcp-server/src/drift-snapshot.ts` depends on `drift.ts` types. `packages/mcp-server/src/drills.ts` depends on `env-flag.ts` and `event-seq.ts`. The embedding files depend on `planes/tei.ts`, `planes/qdrant.ts`, `cache.ts`, `embed-router.ts`, `recall-enhance.ts`, `memory-quota.ts`, `vector-collections.ts`, and `anda/port.ts`.

## Review notes

Check that changes to degraded inference stay consistent across `withInferredDegraded`, `searchReplyStorable`, and cache or replay boundaries; that citation commit, dataset attribution, redaction, and caps change together; and that retry, breaker, deadline, tandem, and fallback paths cannot throw out of search. For drift, preserve the unknown-versus-clean distinction and the truncated-window rule. For embeddings, preserve fall-over reason classification, cache model/dimension keying, provenance stamping, cursor advancement only on full success, and payload refusal before upsert.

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
