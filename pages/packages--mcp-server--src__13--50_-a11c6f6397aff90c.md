<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/50)","sourcesHash":"825e84f3f4f410982b100499648605cb07f0c4b26adb04be46b9736c6c5f0e9c","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts"]} -->
# packages/mcp-server/src (13/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the MCP server provides substrate docs search, a Definition-of-Done gate, drift analysis and reporting, reconciliation drills, and embedding routing, caching, sync, drift detection, and episode consolidation.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs`, `SearchReply`/`SearchCitation`/`SearchDeps`, `withInferredDegraded`, `searchReplyStorable`, `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `attachGraphHints`, `planningGraphCounts`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, `docsContextMemories`, `docsContextEvents`, `SNIPPET_CAP`, `STEERING_CAP`, and re-exports `retrieveForSearchLightrag` and `UNTRUSTED_DOCS_NOTICE`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, and `CONNECTOR_COMPLETE_PATH` (`/v1/complete-issue`).
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and the `DriftInputs`/`DriftReport`/`DriftFinding` types.
- `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `drillsFromEnv`, `DRILL_NAMES`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, and `notApplicable`.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, and `decodeVector`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/env-flag.ts` exports `envFlag`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`.

## Contracts

- `searchDocs` returns a degraded, empty reply for a blank question and routes through `searchDocsPlane`; citations are redacted, snippet-capped at `SNIPPET_CAP`, score-sorted, and limited to 10. Commit attribution falls back to `dataset-pin:<​name>:unpinned` or `:unrecorded`; corpus-named documents rewrite title, URL, commit, and `dataset` to `corpus`.
- `withInferredDegraded` returns a cloned object, treats `fallback`, `hindsight`/`none` backends, non-empty `degraded_datasets`, and malformed `degraded`/`fallback`/`tandem` markers as degraded, and corrects a contradictory `degraded: false`; `searchReplyStorable` refuses replies carrying `context`, `steering`, or `tandem`, any `fallback`, a `hindsight`/`none` backend, `degraded: true`, or non-empty `degraded_datasets`.
- `runDodGate` approves only on Linear state `completed` or an explicit connector `completed: true`; missing `dod` returns `dod-required` without a connector call, mirror-review failures are collected in `mirrorFailures` and do not stop the sequence, and unreadable state, non-2xx, non-JSON, missing-flag, unreachable, and timeout outcomes return `dod-unavailable` or `dod-refused` with redacted, 300-character details.
- `analyzeDrift` emits only the nine `DriftKind` values, treats a truncated event window without a whole-ledger answer as unknown rather than `git.tip_unlogged`, measures `lease.idle` from work-kind events or `claimed_at`, and skips `work.unclaimed` for old events and completed or canceled nodes.
- `readDriftSnapshot` coerces each probe independently to `null` on missing, throwing, or malformed input, distinguishes an empty view list from `null`, and `formatDriftSnapshot` returns one line only for clean-and-fresh snapshots and at most five otherwise.
- `createEmbedRouter` throws `RangeError` for no members, duplicate planes, or a non-positive/non-finite `healthTtlMs`; it falls over only on `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`, returns other failures immediately, and returns the first failure when all candidates fail.
- `createEmbeddingService` checks `MAX_TEXTS_PER_CALL` on the original count, deduplicates clamped texts, treats cache read failures as misses, stops cache writes after the first failed chunk, and returns `bad-response` if any input lacks a vector; its plane is `cache`, `mixed`, or the serving plane.
- `EmbeddingDriftDetector.observe` ignores empty batches, reports `warming` with `drift: null` before warmup, sets drift to 1 on dimension mismatch, and alerts only on the crossing into `drifting` until drift falls below `clearBelow`.
- `runEmbeddingSync` clamps batch size to 1–256, returns `plane-unavailable` or `embed-unavailable` without saving the cursor, refuses payloads failing `payloadIsSafe`, and saves the cursor only after all required upserts succeed.
- `runConsolidation` does nothing when `off`, writes nothing when `shadow`, counts Nexus outcomes when `enforce`, and stops after a `breaker-open` result; `composeSummary` returns `null` without member ids or body text.

## Connections

- `packages/mcp-server/src/docs-search.ts` depends on `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./memory-recall.ts`, `./rag-retry.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `./docs-notice.ts`, `@​substrate/corpus`, and `@​substrate/observability` types.
- `packages/mcp-server/src/dod-gate.ts` depends only on `./mirror.ts` types and `./redact.ts`; `packages/mcp-server/src/drift.ts` depends on `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` depends on `./drift.ts` types; `packages/mcp-server/src/drills.ts` depends on `./env-flag.ts` and `./event-seq.ts`.
- The embedding files depend on `./planes/tei.ts`, `./cache.ts`, `./recall-enhance.ts`, `./planes/qdrant.ts`, `./memory-quota.ts`, `./vector-collections.ts`, `./redact.ts`, and `./anda/port.ts`.

## Review notes

- Check that any new `SearchReply` field is considered in `withInferredDegraded`, `searchReplyStorable`, and `docsReasonClass`, and that per-call fields stay out of cached replies.
- Check redaction and caps (`SNIPPET_CAP`, `STEERING_CAP`, 200-character dataset reasons, 300-character gate details) on every new text path into citations, events, or replies.
- Check that backend dispatch, breaker checks, retry eligibility, and the shared deadline still leave the index and LightRAG planes independent, and that tandem or fallback paths cannot mark a reply storable.
- Check that plane-health, spillover, and fall-over changes preserve the first-failure rule and the interactive-p95 contention signal in `packages/mcp-server/src/embed-router.ts`.
- Check that cursor advancement in `packages/mcp-server/src/embedding-sync.ts` and idempotency keys in `packages/mcp-server/src/episode-consolidation.ts` change only when their underlying identity inputs change.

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
