<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/47)","sourcesHash":"c465710eec41454ba3d781ba0e9472497f2c1f0d8b2d540277bf764676310448","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts"]} -->
# packages/mcp-server/src (13/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs retrieval, drift and DoD checks, embedding routing and sync, and ledger acknowledgement and drill helpers.

## Interface

`packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)`, `searchReplyStorable`, `citationProvenanceCounts`, `planningGraphCounts`, `attachGraphHints`, `lightragDocumentDataset`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `docsContextMemories`, `docsContextEvents`, plus types `SearchCitation`, `SearchReply`, `DegradedDataset`, `SearchDeps` and constants `UNTRUSTED_DOCS_NOTICE`, `SNIPPET_CAP`, `STEERING_CAP`. `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateResult`. `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`; `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, `MAX_DRIFT_SNAPSHOT_LINES`. `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`. `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, `renderPlaneEconomicsPanel`. `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, `runConsolidation`; `packages/mcp-server/src/event-ack.ts` exports `eventAckFromEnv`, `ackSession`, `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`.

## Contracts

`searchDocs` returns empty degraded replies for blank questions, missing backends, unreadable datasets, breaker-open and exhausted retries, optionally substituting Hindsight citations; snippets are redacted and capped at `SNIPPET_CAP`, reasons at 200 chars, citations sorted by score and capped at 10. Commit attribution uses chunk commit, then ingest record, else `dataset-pin:<​name>:unpinned` or `:unrecorded`; `searchReplyStorable` excludes degraded, partially degraded, `context`, `steering` and `tandem` replies. `runDodGate` approves only on Linear `completed` state or connector `completed: true`; missing `dod`, non-2xx, timeout without completed state, and malformed bodies refuse with redacted, 300-char details. `analyzeDrift` emits nine `DriftKind` findings, treats truncated event windows as inconclusive for `git.tip_unlogged`, and requires holder-matched work events for `lease.idle`/`lease.orphaned`. `readDriftSnapshot`/`formatDriftSnapshot` coerce bad probes to `null`/`unknown` and cap output at 5 lines. `createEmbedRouter` validates non-empty unique planes and positive TTL, falls over only on plane-level reasons, returns request-level refusals immediately, and returns the first failure when all candidates fail. `createEmbeddingService` keys cache entries by SHA-256 of model plus text, validates dimension on decode, and deduplicates texts per call. `EmbeddingDriftDetector` freezes a baseline after `warmup`, reports dimension change as drift 1, and alerts once per run above threshold until below `clearBelow`. `runEmbeddingSync` advances its cursor only after all fresh entries upsert, deduplicates by bank plus content hash, and counts payload-unsafe points as refused. `runConsolidation` does nothing when `off`, writes nothing when `shadow`, and stops on `breaker-open` when `enforce`. `parseAck` requires `evt_` plus 32 hex ids, a listed outcome, a reason for non-`applied`, and a matching consumer name.

## Connections

`docs-search.ts` depends on `./deadline.ts`, `./redact.ts`, `./config.ts`, `./planes/lightrag.ts`, `./planes/docs-wire.ts`, `./tandem-recall.ts`, `./rag-retry.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts` and `@​substrate/corpus`. `dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts` in the shown source. `drift.ts` depends on `./lease.ts` and `./types.ts`; `drift-snapshot.ts` on `./drift.ts` types; `drills.ts` on `./event-seq.ts`. `embed-router.ts` and `embed.ts` depend on `./planes/tei.ts`; `embed.ts` also on `./cache.ts`; `embed-economics.ts` on `embed-router.ts` and `planes/tei.ts` types. `embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, `./vector-collections.ts`; `embedding-drift.ts` and `episode-consolidation.ts` on `./recall-enhance.ts`, the latter also on `./anda/port.ts`; `event-ack.ts` on `./redact.ts`.

## Review notes

Check redaction and caps on every new citation, reason, detail and summary field, and that untrusted text stays framed by `UNTRUSTED_DOCS_NOTICE`. Check commit markers and `dataset_commit` are not conflated, corpus provenance does not leak to non-corpus chunks, and tandem/context/steering replies remain unstorable. Check breaker, retry and shared-deadline paths do not retry `DeadlineError` or circuit-open, and half-open probes do not double-serve. Check drift changes preserve truncated-window, holder-session and completed-node exclusions. Check router spillover only reorders bulk calls under contention, and cache changes preserve model-keyed digests. Check sync cursor, consolidation idempotency key and ack folding order remain unchanged on partial failure.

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
- `packages/mcp-server/src/episode-consolidation.ts`
- `packages/mcp-server/src/event-ack.ts`
