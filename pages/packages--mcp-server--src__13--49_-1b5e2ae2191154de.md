<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/49)","sourcesHash":"825e84f3f4f410982b100499648605cb07f0c4b26adb04be46b9736c6c5f0e9c","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts"]} -->
# packages/mcp-server/src (13/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search, completion gating, drift and drill reporting, and the embedding pipeline from routing and caching through sync, drift detection, and consolidation.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)`, citation and reply types (`SearchCitation`, `SearchReply`, `SearchDeps`), degradation helpers (`withInferredDegraded`, `docsReasonClass`, `primaryDidNotServe`, `searchReplyStorable`, `citationProvenanceCounts`), graph helpers (`planningGraphCounts`, `attachGraphHints`), steering/scope helpers (`augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `STEERING_CAP`), `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, context builders (`docsContextMemories`, `docsContextEvents`), and constants including `SNIPPET_CAP`, `UNTRUSTED_DOCS_NOTICE`, and `retrieveForSearchLightrag`. Within the shown code, `searchDocs` calls the internal plane search; `failed` and the fallbacks call `withInferredDegraded` and `deps.emit`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `CONNECTOR_COMPLETE_PATH`, and `DodEvidence`/`DodGateDeps`/`DodGateResult`; the caller supplies the mirror, fetch implementation, connector URL, and timeout.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, and `DEFAULT_IDLE_SECONDS`. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`, consuming injected synchronous readers.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, `notApplicable`, and drill name/interval/throttle constants.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and health, probe, spillover, and latency constants; the returned `EmbedRouter` implements `embed`, `info`, `health`, `probe`, `snapshot`, and `planesSnapshot`. `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel` over router snapshots. `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, and `decodeVector`.
- `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`.

## Contracts

- Docs search returns empty `chunks` with `backend: "none"`, `degraded: true`, and a `reason` for blank questions, unreadable datasets, and backend failures; Hindsight fallbacks are attempted where injected. `withInferredDegraded` treats fallback, `hindsight`/`none` backends, non-empty `degraded_datasets`, and malformed degraded/fallback/tandem markers as degraded, and clones the reply. `searchReplyStorable` rejects replies carrying `context`, `steering`, or `tandem`, any fallback or substitute backend, non-boolean `degraded`, or non-empty `degraded_datasets`. Citations cap snippets at `SNIPPET_CAP`, dataset reasons at 200 characters, and commit attribution falls back to `dataset-pin:<​name>:unpinned` or `:unrecorded`; LightRAG citations are capped at ten after score sorting.
- `runDodGate` approves only when Linear already reports `completed` or the connector body has `completed === true`; missing `dod` returns `dod-required` before any connector call, and unreadable state, fetch/body/JSON failures, non-2xx replies, and missing flags return `dod-unavailable`. Mirror review failures are collected in `mirrorFailures` and do not stop the sequence.
- `analyzeDrift` distinguishes unreadable sources in `unavailable` from findings; `readDriftSnapshot` maps missing, throwing, or badly shaped probes to `null`, and `formatDriftSnapshot` returns at most five lines, one line only for clean and fresh snapshots.
- The embed router throws `RangeError` for zero members, duplicate planes, or non-positive `healthTtlMs`; plane-level reasons fall over, request-level reasons return immediately, and total failure returns the first failure. The embedding service checks `MAX_TEXTS_PER_CALL` before lookup, keys entries by model plus text, and requires stored dimension to match before decoding.
- `runEmbeddingSync` saves the cursor only after batch handling completes without plane or embed failure; refused payloads are counted and skipped while the cursor still advances. `EmbeddingDriftDetector` reports `warming` until the warmup baseline exists, treats dimension change as drift `1`, and alerts once per drifting run until drift falls below `clearBelow`.

## Connections

- `packages/mcp-server/src/docs-search.ts` depends on `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `@​substrate/corpus`, and `@​substrate/observability` types.
- `packages/mcp-server/src/dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts` in the shown imports. `packages/mcp-server/src/drift.ts` depends on `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` imports only the `DriftFinding` type; `packages/mcp-server/src/drills.ts` depends on `./env-flag.ts` and `./event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts` and `packages/mcp-server/src/embed-economics.ts` depend on `./planes/tei.ts` types; `packages/mcp-server/src/embed.ts` also depends on `./cache.ts`. `packages/mcp-server/src/embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`; `packages/mcp-server/src/embedding-drift.ts` and `packages/mcp-server/src/episode-consolidation.ts` use `cosine` from `./recall-enhance.ts`, and the latter also uses `./anda/port.ts` and `./redact.ts`.

## Review notes

- Check degradation changes against all three places that encode it: `withInferredDegraded`, `searchReplyStorable`, and the reply construction in the plane search, especially tandem legs and lexical-only index replies.
- Check any citation change for dataset attribution, pin selection, corpus rewriting, redaction, and caps; an unattributed chunk must not silently inherit the first dataset's pin.
- Check `runDodGate` changes for the timeout path, which re-reads Linear state, and for detail strings, which are redacted then capped.
- Check drift changes for the unknown-versus-clean distinction (`null` versus `[]`), truncated-window handling in `tipIsLogged`, and holder-only event matching for idle/orphaned leases.
- Check router changes for the fall-over reason set, down-window eligibility, probe-first behaviour, and spillover ordering; check sync changes for cursor advancement on partial payload refusal; check consolidation changes for minimum group size, idempotency key inputs, and shadow mode performing no `observe` call.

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
