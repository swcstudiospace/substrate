<!-- openwiki:v1 {"module":"packages/mcp-server/src (13/48)","sourcesHash":"25ee41ffbffffe7247bd94c32ab4c8781eae0d88fedd92f859eed58c50608e78","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/docs-search.ts","packages/mcp-server/src/dod-gate.ts","packages/mcp-server/src/drift-snapshot.ts","packages/mcp-server/src/drift.ts","packages/mcp-server/src/drills.ts","packages/mcp-server/src/embed-economics.ts","packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts"]} -->
# packages/mcp-server/src (13/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides documentation search, completion gating, drift detection, embedding routing and storage, and several ledger-derived maintenance checks.

## Interface

- `packages/mcp-server/src/docs-search.ts` exports `searchDocs`, citation and reply types, `UNTRUSTED_DOCS_NOTICE`, `SNIPPET_CAP`, and helpers including `docsReasonClass`, `primaryDidNotServe`, `citationProvenanceCounts`, `searchReplyStorable`, `planningGraphCounts`, `attachGraphHints`, `augmentQuestionWithSteering`, `normalizeRepoId`, `scopedDatasetName`, `parseLightRagJson`, `hindsightCite`, `hindsightFallbackReply`, and `lightragDocumentDataset`; it also re-exports `retrieveForSearchLightrag`.
- `packages/mcp-server/src/dod-gate.ts` exports `runDodGate`, `CONNECTOR_COMPLETE_PATH`, `DodEvidence`, `DodGateDeps`, and `DodGateResult`.
- `packages/mcp-server/src/drift.ts` exports `analyzeDrift`, `formatDrift`, `extractCommitSha`, `shaMatches`, `DEFAULT_IDLE_SECONDS`, and the drift input, finding, and report types.
- `packages/mcp-server/src/drift-snapshot.ts` exports `readDriftSnapshot`, `formatDriftSnapshot`, `DRIFT_LAG_BUDGET_MS`, and `MAX_DRIFT_SNAPSHOT_LINES`.
- `packages/mcp-server/src/drills.ts` exports `DRILL_NAMES`, drill settings and results, `drillsFromEnv`, `diffNodeStates`, `auditPosition`, `windowSeqGaps`, `DivergenceThrottle`, and `signatureOf`.
- `packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter`, plane-state and statistics types, and health, probe, latency-ring, and spillover constants.
- `packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `embeddingDigest`, `encodeVector`, `decodeVector`, `EMBED_ANSWER_PLANES`, and embedding result types.
- `packages/mcp-server/src/embed-economics.ts` exports `PLANE_COSTS`, `planeEconomicsRows`, and `renderPlaneEconomicsPanel`.
- `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector` and its options and state types.
- `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`, batch constants, and sync dependency, entry, status, and report types.
- `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, `runConsolidation`, `SUMMARY_MAX_CHARS`, and related types.
- `packages/mcp-server/src/event-ack.ts` exports `parseAck`, `foldAcks`, `countByOutcome`, `isRepeat`, `ackSession`, `eventAckFromEnv`, outcome constants, and acknowledgement types.

## Contracts

- `searchDocs` returns a degraded empty reply for a blank question; dataset failures are isolated in `degraded_datasets`, reasons are redacted and capped at 200 characters, snippets at `SNIPPET_CAP`, and replies are sorted by score and capped at ten citations. `searchReplyStorable` rejects replies carrying `context`, `steering`, or `tandem`, and any degraded or partially degraded reply.
- Citation commits use a recorded document or chunk commit, otherwise `dataset-pin:<​name>:unpinned` when a record exists without a commit, or `dataset-pin:<​name>:unrecorded` when no record exists; `dataset_commit` separately carries the dataset pin.
- `runDodGate` approves immediately if Linear already reports a completed state, collects mirror-review failures without stopping, refuses without `dod`, and approves a connector response only when `completed === true`; unreadable state, timeout without later completion, unreachable connector, non-2xx response, unreadable body, invalid JSON, and missing `completed` all refuse.
- `analyzeDrift` emits only the nine `DriftKind` values shown; truncated event windows do not by themselves prove an unlogged git tip, expired leases are not treated as held, and idle checks exclude heartbeat-only activity.
- `readDriftSnapshot` and `formatDriftSnapshot` coerce malformed probe values to `null`, render unknown signals as `unknown`, and return at most five lines.
- `createEmbedRouter` throws `RangeError` for no members, duplicate planes, or a non-positive non-finite health TTL. It falls over only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch`, and `dim-mismatch`; `input-refused` and `bad-response` return immediately.
- `createEmbeddingService` checks `MAX_TEXTS_PER_CALL` before cache work, deduplicates clamped texts within a call, validates cached dimensions and bytes, and returns `bad-response` if a requested vector is missing after lookup and embedding.
- `runEmbeddingSync` caps batch size at 256, deduplicates by bank collection and content hash, and saves the next cursor only after required embeds, preparation, and upserts succeed.
- `EmbeddingDriftDetector` reports `warming` until the warmup count is reached, alerts once when drift crosses `threshold`, and clears only below `clearBelow`.
- `clusterEpisodes` compares each entry with each group's first member, caps group size, and drops groups below `minMembers`; `composeSummary` returns `null` without member ids or text.
- `parseAck` requires `evt_` plus 32 hex characters, a listed outcome, a reason for `declined` or `failed`, and a consumer matching its pattern; malformed acknowledgement rows are skipped by `foldAcks`.

## Connections

- `packages/mcp-server/src/docs-search.ts` depends on deadline, redaction, tandem recall, corpus, observability, dataset, ingest, index, LightRAG, and document-wire types.
- `packages/mcp-server/src/dod-gate.ts` imports only mirror types and `redact` from the shown files.
- `packages/mcp-server/src/drift.ts` depends on lease state and view helpers; `packages/mcp-server/src/drift-snapshot.ts` depends on its `DriftFinding` type.
- `packages/mcp-server/src/drills.ts` depends on `seqReport`; `packages/mcp-server/src/embedding-drift.ts` and `packages/mcp-server/src/episode-consolidation.ts` depend on `cosine`.
- `packages/mcp-server/src/embed-router.ts` depends on TEI client types; `packages/mcp-server/src/embed.ts` depends on the cache, router snapshots, and TEI limits; `packages/mcp-server/src/embed-economics.ts` reads router snapshots and TEI plane names.
- `packages/mcp-server/src/embedding-sync.ts` depends on Qdrant types, payload safety, redaction, and vector collection naming; `packages/mcp-server/src/episode-consolidation.ts` writes through `NexusPort.observe`; `packages/mcp-server/src/event-ack.ts` depends only on `redact`.

## Review notes

Check redaction and caps when changing search, gate details, context blocks, steering, or acknowledgement reasons; check commit-marker and dataset-attribution changes against recorded, unpinned, and unrecorded documents. Preserve shared-deadline, retry-exclusion, breaker, and fallback behaviour in `packages/mcp-server/src/docs-search.ts`. In embedding changes, verify plane provenance, cache model keys, spillover eligibility, cursor advancement, payload refusal, drift hysteresis, consolidation idempotency, and acknowledgement folding order.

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
