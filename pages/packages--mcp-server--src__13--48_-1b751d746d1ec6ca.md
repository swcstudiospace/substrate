<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/48)","sourcesHash":"c465710eec41454ba3d781ba0e9472497f2c1f0d8b2d540277bf764676310448","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts"]} -->
# packages/mcp-server/src (13/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides docs search, a Definition-of-Done gate, drift detection and formatting, reconciliation drills, embedding routing and economics, and event acknowledgement helpers.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs`, `searchReplyStorable`, `citationProvenanceCounts`, `planningGraphCounts`, `attachGraphHints`, `docsContextMemories`, `docsContextEvents`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, `lightragDocumentDataset`, `retrieveForSearchLightrag`, and types including `SearchDeps`, `SearchReply`, `SearchCitation`, and `DegradedDataset`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate`, `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateDeps`, and `DodGateResult`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and the `DriftInputs`/`DriftReport`/`DriftFinding` types; `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `DRILL_NAMES`, `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, and `signatureOf`.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter` and its snapshot/stats types; `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, and `decodeVector`; `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync` and `pointIdForHash`; `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, and `runConsolidation`; `packages/mcp-server/src/event-ack.ts` exports `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, and `ackSession`.

## Contracts

- `searchDocs` in `packages/mcp-server/src/docs-search.ts` returns a degraded empty reply for a blank question. Citations are built by `cite`, which redacts title, URL, heading and snippet, caps snippets at `SNIPPET_CAP` (1200), resolves commit from chunk or ingest record, otherwise emits `dataset-pin:<​name>:unpinned` or `:unrecorded`, and adds `dataset_commit` only when a pin exists. `searchReplyStorable` returns false when `context`, `steering`, or `tandem` keys are present, when `degraded` is true, or when `degraded_datasets` is non-empty.
- `runDodGate` in `packages/mcp-server/src/dod-gate.ts` returns `approved` with `alreadyDone: true` when Linear state type is `completed`, refuses `dod-required` when `dod` is absent without calling the connector, and approves with `alreadyDone: false` only when the parsed connector body has `completed === true`. Linear-state read failure, fetch failure, non-2xx, unreadable body, non-JSON, and missing `completed` map to `dod-unavailable`; explicit non-true completion maps to `dod-refused`. Details pass through `redact` and a 300-character cap.
- `analyzeDrift` in `packages/mcp-server/src/drift.ts` emits findings only for the enumerated `DriftKind` values, records unreadable sources in `unavailable`, and sets `ok` to `findings.length === 0`. `shaMatches` requires a prefix match with the shorter side at least 7 characters. `formatDriftSnapshot` in `packages/mcp-server/src/drift-snapshot.ts` returns at most five lines, coercing invalid probe values to `null`.
- `createEmbedRouter` in `packages/mcp-server/src/embed-router.ts` throws `RangeError` for zero members, duplicate planes, or non-positive `healthTtlMs`. Its `embed` falls over only for reasons in `FALL_OVER_REASONS`; other failure reasons return immediately. `runEmbeddingSync` in `packages/mcp-server/src/embedding-sync.ts` clamps batch size to 1–256 and saves the cursor only after the batch is fully present or upserted.
- `parseAck` in `packages/mcp-server/src/event-ack.ts` accepts only `evt_` plus 32 hex characters for `event_id`, requires a reason for non-`applied` outcomes, and caps redacted reason text at `ACK_REASON_MAX`.

## Connections

- `packages/mcp-server/src/docs-search.ts` depends on `./deadline.ts`, `./event.ts`, `./docs-datasets.ts`, `./memory-recall.ts`, `./rag-retry.ts`, `./tandem-recall.ts`, `./planes/docs-wire.ts`, `./planes/lightrag.ts`, `./planning/steering-delivery.ts`, `./redact.ts`, `./config.ts`, `./docs-ingest.ts`, `./docs-index/index.ts`, `./dataset-identity.ts`, `@​substrate/corpus`, and `@​substrate/observability`.
- `packages/mcp-server/src/dod-gate.ts` imports only types from `./mirror.ts` and `redact` from `./redact.ts`.
- `packages/mcp-server/src/drift.ts` imports from `./lease.ts` and `./types.ts`; `packages/mcp-server/src/drift-snapshot.ts` imports the `DriftFinding` type from `./drift.ts`; `packages/mcp-server/src/drills.ts` imports `seqReport` from `./event-seq.ts`.
- `packages/mcp-server/src/embed-router.ts` and `packages/mcp-server/src/embed-economics.ts` depend on `./planes/tei.ts` and `./embed-router.ts` types; `packages/mcp-server/src/embed.ts` depends on `./cache.ts` and `./planes/tei.ts`; `packages/mcp-server/src/embedding-sync.ts` depends on `./planes/qdrant.ts`, `./memory-quota.ts`, `./redact.ts`, and `./vector-collections.ts`.

## Review notes

- In `packages/mcp-server/src/docs-search.ts`, check every change to commit attribution, `degraded_datasets`, and reply-shape conditionals against `searchReplyStorable`, since added reply keys can change caching behaviour.
- In `packages/mcp-server/src/dod-gate.ts`, check that approval still requires an explicit `completed === true` and that new error paths still redact and cap detail text.
- In `packages/mcp-server/src/drift.ts`, check window/truncation handling (`tip_logged`, `events_truncated`) before changing `git.tip_unlogged` or `ledger.silent` logic.
- In `packages/mcp-server/src/embed-router.ts`, check any new `TeiReason` against `FALL_OVER_REASONS`, because classification determines whether another plane is tried.
- In `packages/mcp-server/src/embedding-sync.ts`, check cursor advancement remains after successful upsert and that payload refusal still increments `refusedPayloads` without sending the point.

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
