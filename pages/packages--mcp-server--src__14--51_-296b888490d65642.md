<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/51)","sourcesHash":"0d9999540d4e9d8b9fc17eac24ca3bff552af663f96897d4ce0af66a1839c0b3","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts"]} -->
# packages/mcp-server/src (14/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search, Definition-of-Done gating, drift and drill checks, and embedding routing, caching, synchronisation, and monitoring.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)` returning `SearchReply`, plus helpers `withInferredDegraded`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, `docsContextMemories`, `docsContextEvents`, citation/context types, and caps `SNIPPET_CAP`, `STEERING_CAP`, `DOCS_CONTEXT_*`. It re-exports `retrieveForSearchLightrag` and `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateDeps`, and `DodGateResult`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `extractCommitSha`, `shaMatches`, `formatDrift`, `DEFAULT_IDLE_SECONDS`, and drift input/report types. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, `notApplicable`, `DRILL_NAMES`, and drill constants.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and health, stats, snapshot, and spillover types/constants. `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`, and `EMBED_ANSWER_PLANES`. `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`. `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`, and batch constants. `packages/mcp-server/src/env-flag.ts` exports `envFlag`.

## Contracts

- `searchDocs` returns a degraded, empty-chunk reply for a blank question through `failed`; backend, breaker, dataset-list, retrieval, and lexical-only failures produce `SearchReply` values with `degraded`, `reason`, `backend`, and optional `degraded_datasets`. Snippets pass through `redactValue` and are sliced to `SNIPPET_CAP`; per-dataset reasons are redacted and capped at 200 characters. `searchReplyStorable` returns `false` for replies carrying `context`, `steering`, or `tandem`, for `fallback`/`hindsight`/`none` backends, and for degraded or non-empty `degraded_datasets` replies. `withInferredDegraded` corrects contradictory degraded flags, treats malformed tandem/fallback/degraded data as degraded, and returns a structured clone where possible.
- `runDodGate` approves only when Linear state is already `completed` or the connector JSON has `completed === true`. Missing `dod` returns `dod-required` before any connector POST. Unreadable Linear state, connector timeout without completed Linear state, unreachable connector, unreadable body, non-2xx, non-JSON, or missing `completed` returns `dod-unavailable` or `dod-refused`; forwarded details are redacted and capped at 300 characters.
- `analyzeDrift` emits only the nine `DriftKind` values in the source. `shaMatches` requires a prefix match of at least seven hex characters. `lease.idle` measures from the later of last work-kind event and `claimed_at`, excluding heartbeats. `work.unclaimed` skips held, already-reported, older-than-idle, and completed/cancelled nodes. `formatDriftSnapshot` coerces invalid signals to `unknown`, returns at most five lines, and returns one line only for clean and fresh snapshots.
- `createEmbedRouter` throws `RangeError` for no members, duplicate planes, or non-positive/non-finite `healthTtlMs`. Fall-over occurs only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; other failure reasons return immediately. `createEmbeddingService` bypasses cache when unconfigured, disabled, absent, empty, or generation is `null`, and returns `input-refused` above `MAX_TEXTS_PER_CALL` before lookup.
- `runEmbeddingSync` clamps batch size to 1–256, returns `plane-unavailable` or `embed-unavailable` without advancing the cursor, saves the cursor only after required upserts succeed, and counts payloads rejected by `payloadIsSafe`. `EmbeddingDriftDetector.observe` returns `drift: 1` for dimension mismatch and alerts once when crossing `threshold` until drift falls below `clearBelow`.

## Connections

- `packages/mcp-server/src/docs-search.ts` imports `deadline.ts`, `event.ts`, `docs-datasets.ts`, `memory-recall.ts`, `rag-retry.ts`, `tandem-recall.ts`, `planes/docs-wire.ts`, `planes/lightrag.ts`, `planes/lightrag-graph.ts`, `planning/steering-delivery.ts`, `redact.ts`, `config.ts`, `docs-ingest.ts`, `docs-index/index.ts`, `dataset-identity.ts`, `docs-notice.ts`, `types.ts`, `@​substrate/corpus`, and `@​substrate/observability`.
- `packages/mcp-server/src/dod-gate.ts` imports types from `mirror.ts` and `redact` from `redact.ts`. `packages/mcp-server/src/drift.ts` imports lease helpers from `lease.ts` and types from `types.ts`; `packages/mcp-server/src/drift-snapshot.ts` imports only the `DriftFinding` type from `drift.ts`. `packages/mcp-server/src/drills.ts` imports `env-flag.ts` and `event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts`, `packages/mcp-server/src/embed.ts`, and `packages/mcp-server/src/embed-economics.ts` depend on `planes/tei.ts`; `embed.ts` also uses `cache.ts`. `packages/mcp-server/src/embedding-drift.ts` uses `cosine` from `recall-enhance.ts`. `packages/mcp-server/src/embedding-sync.ts` uses `planes/qdrant.ts`, `memory-quota.ts`, `redact.ts`, and `vector-collections.ts`.

## Review notes

- Check changes to degraded/replay logic against `withInferredDegraded`, `searchReplyStorable`, and `primaryDidNotServe` together, especially malformed fields, tandem legs, fallback markers, and lexical-only index replies.
- Check any citation change for dataset attribution, commit fallback markers, corpus rewriting, redaction, snippet caps, score sort, and the ten-citation cap.
- Check `runDodGate` changes preserve the ordering: Linear state first, mirror review second, no connector call without `dod`, and timeout settlement by re-reading Linear state.
- Check drift changes preserve unknown-versus-clean distinctions, truncated-window handling, holder-only idle measurement, and exclusions for completed or cancelled work.
- Check embedding changes preserve plane fall-over classes, first-failure return, cache key model/generation separation, cursor advancement only after successful upsert, and payload refusal before upsert.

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
