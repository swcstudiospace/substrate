<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/49)","sourcesHash":"25ee41ffbffffe7247bd94c32ab4c8781eae0d88fedd92f859eed58c50608e78","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts"]} -->
# packages/mcp-server/src (13/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides docs search, Definition-of-Done gating, drift and drill reporting, and the embedding, consolidation, and event-acknowledgement helpers used by the MCP server.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs(deps, question)`, `SearchReply`, `SearchCitation`, `DegradedDataset`, `DocsContext`, `UNTRUSTED_DOCS_NOTICE`, `SNIPPET_CAP`, `STEERING_CAP`, `searchReplyStorable`, `primaryDidNotServe`, `docsReasonClass`, `citationProvenanceCounts`, `planningGraphCounts`, `attachGraphHints`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, `docsContextMemories`, `docsContextEvents`, and the `DOCS_CONTEXT_*` limits.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate(deps, ctx, dod?)`, `DodEvidence`, `DodGateDeps`, `DodGateResult`, and `CONNECTOR_COMPLETE_PATH`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and the `Drift*` types. `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `DRILL_NAMES`, `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, `signatureOf`, and `notApplicable`.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and `EmbedPlaneSnapshot`; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, and `decodeVector`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`; `packages/mcp-server/src/event-ack.ts` exports `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, `ackSession`, and `eventAckFromEnv`.

## Contracts

- `searchDocs` in `packages/mcp-server/src/docs-search.ts` returns empty `chunks` with `backend: "none"` and `degraded: true` for an empty question or total failure, after trying `deps.hindsight` when present. Snippets pass through `redactValue` and are sliced to `SNIPPET_CAP`; per-dataset reasons pass through `redact` and are sliced to 200 characters. Citations are sorted by descending `score` and sliced to 10. `cite` uses `chunk.commit` when present, otherwise the ingest record's commit, otherwise `dataset-pin:<​name>:unpinned` when a record exists without a commit and `dataset-pin:<​name>:unrecorded` when no record exists; `dataset_commit` is copied from the pin when a pin exists. `searchReplyStorable` returns `false` when `context`, `steering`, or `tandem` is present, when `degraded` is true, or when `degraded_datasets` is non-empty.
- `runDodGate` in `packages/mcp-server/src/dod-gate.ts` returns `approved` only when Linear state has `type === "completed"` or the connector body has `completed === true`. Without `dod` it returns `dod-required` without calling the connector. A failed initial `linearState` read, non-2xx reply, unreadable body, non-JSON body, or missing `completed` returns `dod-unavailable`; a timeout re-reads Linear state and approves only on `completed`. Details pass through `redact` and are capped at 300 characters.
- `analyzeDrift` in `packages/mcp-server/src/drift.ts` sets `ok` from `findings.length === 0` and lists unread sources in `unavailable`. `tipIsLogged` returns the explicit `tip_logged` value when boolean, `true` when the tip is in the event window, `null` when the window is truncated and the tip is absent, and `false` otherwise. `lease.idle` measures from the later of the last work-kind event and `claimed_at`, excluding heartbeats; `work.unclaimed` ignores events older than the idle window and nodes in `completed` or `canceled` state.
- `readDriftSnapshot` and `formatDriftSnapshot` in `packages/mcp-server/src/drift-snapshot.ts` coerce each probe result to a typed value or `null`; `formatDriftSnapshot` returns one line when total drift is 0, the ledger is not behind, and lag is within `DRIFT_LAG_BUDGET_MS`, otherwise at most `MAX_DRIFT_SNAPSHOT_LINES` lines with `unknown` for null signals.
- `createEmbedRouter` in `packages/mcp-server/src/embed-router.ts` throws `RangeError` for zero members, duplicate planes, or a non-positive `healthTtlMs`. Its `embed` falls over only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; other failure reasons return immediately. The spillover reorder applies only with a `spillover` policy, at least `minBatch` texts, at least two candidates, `local` first, and local `interactiveP95Ms` above `localInteractiveP95BoundMs`.
- `createEmbeddingService` in `packages/mcp-server/src/embed.ts` keys cache entries by `embeddingDigest(model, text)`, which hashes `` `${model}\n${text}` `` with SHA-256. It returns `input-refused` when `texts.length > MAX_TEXTS_PER_CALL` on the cache path, treats a rejected `peekMany` as no hits, and sets `plane` to `cache`, `mixed`, or the serving plane according to where vectors came from.
- `runEmbeddingSync` in `packages/mcp-server/src/embedding-sync.ts` saves the cursor only after every fresh entry is upserted; a failed `findIds`, `embed`, `prepare`, or `upsert` returns `plane-unavailable` or `embed-unavailable` without saving it. `EmbeddingDriftDetector.observe` in `packages/mcp-server/src/embedding-drift.ts` reports `drift: 1` for a dimension change and sets `alert: true` only on the observation that first crosses `threshold` while not already `drifting`.
- `runConsolidation` in `packages/mcp-server/src/episode-consolidation.ts` returns zero counts for `off`, plans without observing for `shadow`, and in `enforce` breaks the loop on `breaker-open`. `parseAck` in `packages/mcp-server/src/event-ack.ts` requires `evt_` plus 32 hex characters, requires a non-empty reason for `declined` and `failed`, redacts the reason, and caps it at `ACK_REASON_MAX`.

## Connections

- `packages/mcp-server/src/docs-search.ts` imports from `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./memory-recall.ts`, `./rag-retry.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./planning/steering-delivery.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `@​substrate/corpus`, and `@​substrate/observability`.
- `packages/mcp-server/src/dod-gate.ts` imports types from `./mirror.ts` and `redact` from `./redact.ts`. `packages/mcp-server/src/drift.ts` imports from `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` imports the `DriftFinding` type from `./drift.ts`; `packages/mcp-server/src/drills.ts` imports `seqReport` from `./event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts` and `packages/mcp-server/src/embed-economics.ts` import types from `./planes/tei.ts`; `packages/mcp-server/src/embed.ts` imports from `./cache.ts` and `./planes/tei.ts`; `packages/mcp-server/src/embedding-sync.ts` imports from `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`; `packages/mcp-server/src/embedding-drift.ts` and `packages/mcp-server/src/episode-consolidation.ts` import `cosine` from `./recall-enhance.ts`, and the latter also imports `./anda/port.ts`; `packages/mcp-server/src/event-ack.ts` imports `redact` from `./redact.ts`.

## Review notes

- In `packages/mcp-server/src/docs-search.ts`, check any change to `cite`, `chunkDataset`, or `withCorpusProvenance` against the commit-marker cases (`recorded`, `unpinned`, `unrecorded`, corpus) and check that new reply fields are excluded by `searchReplyStorable` when they are per-call.
- In `packages/mcp-server/src/dod-gate.ts`, check that approval still requires an explicit `completed === true` or a `completed` Linear state, and that no new path calls the connector without `dod`.
- In `packages/mcp-server/src/drift.ts` and `packages/mcp-server/src/drift-snapshot.ts`, check that unknown signals stay `null`/`unknown` rather than becoming zero counts, and that truncated-window handling in `tipIsLogged` is preserved.
- In `packages/mcp-server/src/embed-router.ts`, check the fall-over reason set and the `candidates` fallback when every configured plane is inside its down window. In `packages/mcp-server/src/embed.ts`, check that the `MAX_TEXTS_PER_CALL` test uses the original text count before clamping or deduplication.
- In `packages/mcp-server/src/embedding-sync.ts`, check that `saveCursor` remains after all upserts and that duplicate detection stays scoped by collection plus `contentHash`. In `packages/mcp-server/src/episode-consolidation.ts`, check that `composeSummary` still returns `null` for a group with no member ids.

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
