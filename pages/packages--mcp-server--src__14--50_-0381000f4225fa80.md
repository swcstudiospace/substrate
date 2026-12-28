<!-- openwiki:v1 {"module":"packages/mcp-server/src (14/50)","sourcesHash":"f1f0d5405f885ed3c03f31777795203f5992b1d60d8683bf22596b80093302a2","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/embed-router.ts","packages/mcp-server/src/embed.ts","packages/mcp-server/src/embedding-drift.ts","packages/mcp-server/src/embedding-sync.ts","packages/mcp-server/src/env-flag.ts","packages/mcp-server/src/episode-consolidation.ts","packages/mcp-server/src/event-ack.ts","packages/mcp-server/src/event-attest.ts","packages/mcp-server/src/event-buffer.ts","packages/mcp-server/src/event-bus.ts","packages/mcp-server/src/event-dead-letter.ts","packages/mcp-server/src/event-gate.ts","packages/mcp-server/src/event-id.ts","packages/mcp-server/src/event-outbox.ts","packages/mcp-server/src/event-schema.ts","packages/mcp-server/src/event-seq.ts"]} -->
# packages/mcp-server/src (14/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides embedding routing, caching, synchronisation and drift monitoring, plus pure and stateful helpers for reliable, validated, acknowledged and attestable ledger events.

## Interface

`packages/mcp-server/src/embed-router.ts` exports `createEmbedRouter`, `EmbedRouter`, `EmbedRouterDeps`, `EmbedRouterMember`, `EmbedPlaneSnapshot`, `EmbedPlaneStats`, `EmbedSpilloverPolicy`, and constants including `EMBED_PLANE_HEALTH_TTL_MS`, `EMBED_PROBE_FIRST_TIMEOUT_MS`, `EMBED_PLANE_STATES`, `EMBED_INTERACTIVE_MAX_TEXTS`, `EMBED_LATENCY_RING_SIZE` and `EMBED_SPILLOVER_DEFAULTS`. Its router implements `TeiClient` and adds `planesSnapshot()`.

`packages/mcp-server/src/embed.ts` exports `createEmbeddingService`, `EmbeddingService`, `EmbeddingResult`, `EmbedAnswerPlane`, `EMBED_ANSWER_PLANES`, `embeddingDigest`, `encodeVector` and `decodeVector`. `packages/mcp-server/src/embedding-drift.ts` exports `EmbeddingDriftDetector`, `DriftOptions`, `DriftPhase` and `DriftState`; `packages/mcp-server/src/embedding-sync.ts` exports `runEmbeddingSync`, `pointIdForHash`, sync types and batch constants. `packages/mcp-server/src/episode-consolidation.ts` exports `clusterEpisodes`, `composeSummary`, `runConsolidation` and related types.

`packages/mcp-server/src/env-flag.ts` exports `envFlag`. Event modules export parsers, switches, stores and helpers: `parseAck`, `foldAcks`, `countByOutcome` and `isRepeat` in `packages/mcp-server/src/event-ack.ts`; `eventIntact`, `attestationBody` and `parseIds` in `packages/mcp-server/src/event-attest.ts`; `EventBuffer` and `DeadLetterStore` in `packages/mcp-server/src/event-buffer.ts`; `createEventBus` in `packages/mcp-server/src/event-bus.ts`; another `DeadLetterStore` in `packages/mcp-server/src/event-dead-letter.ts`; gate, schema, sequence, deterministic-ID and outbox helpers in `packages/mcp-server/src/event-gate.ts`, `packages/mcp-server/src/event-schema.ts`, `packages/mcp-server/src/event-seq.ts`, `packages/mcp-server/src/event-id.ts` and `packages/mcp-server/src/event-outbox.ts`.

No external call sites are shown in the supplied sources; internally, the embedding service calls its injected `TeiClient`, the sync calls injected `readBatch`, `embed`, `plane`, cursor and callback dependencies, and consolidation calls the injected Nexus `observe`.

## Contracts

`createEmbedRouter` throws `RangeError` for no members, duplicate planes or non-positive/non-finite `healthTtlMs`. It falls over only for `timeout`, `unavailable`, `breaker-open`, `not-configured`, `model-mismatch` and `dim-mismatch`; other embed failures return immediately. Fresh `down` planes are skipped for the TTL, unless every configured plane is down. Unknown planes with `probe` are probed first; definitive failure marks them down, while probe rejection proceeds. If all attempts fail, the first failure is returned. Successful embeds stamp `plane`. Spillover applies only with a configured policy, at least `minBatch` texts, local first, eligible tailnet, and local interactive p95 above the configured bound.

The embedding service bypasses cache when unconfigured, disabled, absent or given no texts. Above `MAX_TEXTS_PER_CALL`, it returns `input-refused` before lookup. Cached vectors must decode and match the known dimension. It deduplicates clamped texts, embeds misses once, returns `bad-response` if any requested vector remains missing, and labels provenance `cache`, `mixed` or the serving plane. Cache read failure becomes misses; write chunks stop after a failed result.

Drift requires `warmup` observations before a baseline; dimension change yields drift `1`; alerting occurs once on crossing `threshold` and clears below `clearBelow`. Sync advances its cursor only after duplicate checks, embedding, optional preparation and all upserts succeed. Consolidation drops groups below `minMembers`, returns no summary without member IDs or text, and in `enforce` mode stops after `breaker-open`.

Event helpers validate IDs, consumers, payload schemas and ID-list bounds. `EventBuffer` preserves per-session order, bounds parked events and gap flags, spends attempts through backoff, and dead-letters exhausted, refused, chain-blocked, overflow or abandoned events. The event bus drops oversize hints, validates and strips incoming hints, reconnects with capped exponential backoff, and returns `false` rather than throwing from `publish`.

## Connections

Embedding code depends on `packages/mcp-server/src/planes/tei.ts`, `packages/mcp-server/src/cache.ts`, `packages/mcp-server/src/recall-enhance.ts`, `packages/mcp-server/src/planes/qdrant.ts`, `packages/mcp-server/src/memory-quota.ts`, `packages/mcp-server/src/redact.ts` and `packages/mcp-server/src/vector-collections.ts`. Consolidation also uses `packages/mcp-server/src/anda/port.ts`. Event code depends on `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/outbox-file.ts`, `packages/mcp-server/src/docs-ingest.ts`, Zod and Node crypto/filesystem APIs.

## Review notes

Check fall-over reason changes, health TTL and spillover thresholds against latency accounting; cache changes against model-keying, dimension checks and provenance; sync changes against cursor advancement and duplicate detection; and event changes against ordering, bounded retention, redaction, schema-version pinning, dedupe and failure-status mapping.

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

- `packages/mcp-server/src/embed-router.ts`
- `packages/mcp-server/src/embed.ts`
- `packages/mcp-server/src/embedding-drift.ts`
- `packages/mcp-server/src/embedding-sync.ts`
- `packages/mcp-server/src/env-flag.ts`
- `packages/mcp-server/src/episode-consolidation.ts`
- `packages/mcp-server/src/event-ack.ts`
- `packages/mcp-server/src/event-attest.ts`
- `packages/mcp-server/src/event-buffer.ts`
- `packages/mcp-server/src/event-bus.ts`
- `packages/mcp-server/src/event-dead-letter.ts`
- `packages/mcp-server/src/event-gate.ts`
- `packages/mcp-server/src/event-id.ts`
- `packages/mcp-server/src/event-outbox.ts`
- `packages/mcp-server/src/event-schema.ts`
- `packages/mcp-server/src/event-seq.ts`
