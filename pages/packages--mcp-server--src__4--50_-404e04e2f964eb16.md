<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/50)","sourcesHash":"91aaed1c6bac0ae6bb3061addf93370e6cd990c7c7ba598c65250408b3cf7fc8","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts"]} -->
# packages/mcp-server/src (4/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part composes the per-session substrate brief from index, ledger, and injected snapshot readers, and provides the Dragonfly read-through cache, its adaptive TTL learner, and the golden-canary plane adapters.

## Interface

- `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, plus `BriefRequest`, `BriefSources`, `BriefOptions`, and `BRIEF_SOURCES`. `composeBrief` renders the sections returned by `composeBriefSections` through `renderFullBrief`. It also exports snapshot helpers `freshnessHeaderLines`, `readDocsSnapshot`, `formatDocsSnapshot`, `readAndaSnapshot`, `formatAndaSnapshot`, `validateWarehouseSnapshot`, `readWarehouseSnapshot`, `formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, and `hindsightBankLines`; `toDate`; `recentActionsSql`; and trace helpers `mintBriefTraceId`, `isBriefTraceId`, and `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, and `BRIEF_TRACE_ID_RE`.
- `packages/mcp-server/src/cache.ts` exports `ReadThroughCache` with `getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `scanKeys`, `unlinkKeys`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `health`, `gateAllows`, and `redisClient`; factories `bunRedis` and `createReadThroughCache`; key helpers `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `classOf`, and `canonical`; `earliestRefreshAt`; `decodeEmbeddingBytes`; generation-key constants; and `CACHE_TTL`, `CACHE_CLASSES`, and timeout and inflight limits.
- `packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` with `capFor` and `record`, pure helpers `adaptiveTtlS`, `countOf`, `settleWithinMs`, and `isAdaptiveClass`, plus `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, telemetry scripts, and deadline and count constants.
- `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, and `CANARY_PLANE_DEADLINE_MS`.

## Contracts

- In `packages/mcp-server/src/brief.ts`, the four reads start together, race one `sharedDeadline`, and settle in section order. Synchronous throws and rejected reads are converted by `start` and `failOpen` into fallbacks (`null` or empty collections), add the source to `failed`, write to stderr via `swallow`, and are reported through `noteReadFailed` after all reads settle. `noteRefreshAt` receives `earliestRefreshAt` over collected lease, reverify, and expiry stamps, skipping non-future and unparseable stamps. Node output is bounded by `MAX_BRIEF_NODES`; labels are truncated on code-point boundaries at `MAX_NODE_LABEL_CHARS`, derived from `MAX_ENCODED_CHARS`. Optional sections are shape-checked: faulty freshness, docs, Anda, gate, realm, hindsight, and warehouse inputs produce `unknown` lines or no section, and recall and warehouse reads are capped separately from the brief budget.
- In `packages/mcp-server/src/cache.ts`, `getOrLoad` bypasses to `load` when disabled, gate-blocked, or when a listed generation is in `staleGenerations`. Cache-command failures call `fail`, mark the cache degraded, and fall back to `load`. Values failing `shapeOk` or `parseEnvelope` are not served; adaptive envelopes with `exp` are rejected at or past expiry. A `store` callback returning `false` returns the value without persisting it. Concurrent misses share one flight per key, subject to `MAX_INFLIGHT` and `FLIGHT_MAX_AGE_MS`; waiters receive `structuredClone` copies when possible. Background refresh is limited by `MAX_REFRESHES`, one refresh per key, and a timed-out refresh cannot persist its late result.
- In `packages/mcp-server/src/cache-adaptive.ts`, `adaptiveTtlS` clamps counts with `sanitizeCount`, returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS`, otherwise interpolates linearly between class bounds by stale fraction, and always floors and clamps into `ADAPTIVE_TTL_BOUNDS`. `capFor` memoizes successful reads for `ADAPTIVE_REFRESH_MS` and failed reads for `ADAPTIVE_FAILED_MEMO_MS`. `settleWithinMs` resolves late or rejected work as `{ ok: false }`.
- In `packages/mcp-server/src/canary-golden-ports.ts`, each port throws on missing configuration, failed recall, or unusable answers. `runGoldenCanary` returns `skipped` when disabled, when no golden file is set, or when `load` returns `null`; after a `ran` outcome it awaits each `onParity` feed with failures caught per feed.

## Connections

- `packages/mcp-server/src/brief.ts` depends on `brief-profile.ts` for section types and rendering, `deadline.ts`, `cache.ts` for `earliestRefreshAt`, `drift-snapshot.ts`, `recall-snapshot.ts`, `memory-contradiction.ts`, `lease.ts` and `index-row-mappers.ts` for lease state, `event.ts` and `sql-literal.ts` for the recent-actions query, `anda/formation.ts` and `anda/port.ts` for the cognitive section, and types from `index-store.ts`, `greptime.ts`, and `types.ts`.
- `packages/mcp-server/src/cache.ts` uses Bun's `RedisClient`, `@​substrate/observability` for `callPlane`, `cache-adaptive.ts` when adaptive TTL is enabled, `fabric/dragonfly-readiness.ts` for the gate verdict, `redact.ts`, `recall-snapshot.ts`, `docs-notice.ts`, and `config.ts` in `createReadThroughCache`.
- `packages/mcp-server/src/cache-adaptive.ts` depends only on its injected `CacheScriptPort`; in `packages/mcp-server/src/cache.ts`, `ReadThroughCache` passes itself as that port.
- `packages/mcp-server/src/canary-golden-ports.ts` depends on `anda/port.ts`, `canary-golden.ts`, `canary-golden-set.ts`, `canary-parity.ts`, `planes/hindsight.ts`, and `types.ts`.

## Review notes

- Brief changes: check section insertion order, the shared deadline, caps for recall, Anda recall, and warehouse reads, `failed` reporting, `noteSubjects` and `noteWarehouse` callbacks, freshness and trace values staying out of cached text, and the `MAX_BRIEF_NODES` and `MAX_NODE_LABEL_CHARS` encoding arithmetic.
- Cache changes: check `shapeOk` and `parseEnvelope` together for every class, generation-key handling on bump and forget paths, gate checks on every read path, flight registration cleanup on settle, waiter deadline handling, and refresh abort behaviour.
- Adaptive changes: check bound clamping, count sanitisation, memo hold times, and that telemetry failures leave defaults in place.
- Canary changes: check id extraction order, deduplication in `hindsightPlanePort`, empty-id filtering in `lightragPlanePort`, and the skipped-versus-ran outcome split.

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

- `packages/mcp-server/src/brief.ts`
- `packages/mcp-server/src/cache-adaptive.ts`
- `packages/mcp-server/src/cache.ts`
- `packages/mcp-server/src/canary-golden-ports.ts`
