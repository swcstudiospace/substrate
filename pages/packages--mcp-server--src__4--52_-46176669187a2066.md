<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/52)","sourcesHash":"6fa027bf2ab15d216178903cf9121b4f8dfce1b1290ac258eb4e420ac5be74ee","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts"]} -->
# packages/mcp-server/src (4/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part composes the per-session brief text and provides the Dragonfly read-through cache, including its adaptive TTL learning.

## Interface

* `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`; `composeBrief` calls `composeBriefSections` and passes the result to `renderFullBrief`. It also exports `BriefRequest`, `BriefSources`, `BriefOptions`, `BRIEF_SOURCES`, section helpers `readDocsSnapshot`, `formatDocsSnapshot`, `readAndaSnapshot`, `formatAndaSnapshot`, `validateWarehouseSnapshot`, `readWarehouseSnapshot`, `formatWarehouseSnapshot`, `freshnessHeaderLines`, `dragonflyGateLines`, `dataPlaneLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, and trace helpers `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, `BRIEF_TRACE_ID_RE`.
* `packages/mcp-server/src/cache.ts` exports `ReadThroughCache`, `createReadThroughCache`, `bunRedis`, key builders `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `classOf`, `canonical`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, plus `CACHE_TTL`, `CACHE_CLASSES`, generation-key constants, and types `CacheRedis`, `ReadThroughOptions`, `CacheHealth`, `ScriptOutcome`, `StaleServing`, `LastGood`.
* `packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` with `capFor` and `record`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, and telemetry constants and scripts. Within the shown code, `ReadThroughCache` constructs `CacheAdaptive` passing itself as the `CacheScriptPort`, and calls `capFor` in `persist` and `record` on hits and stale serves.

No callers outside these three files are shown.

## Contracts

* `composeBriefSections` starts the graph, recent-actions, open-graphs, and memory reads together, races each against one `sharedDeadline`, and converts synchronous throws, rejections, and deadline misses into per-source fallbacks (`null` or empty arrays) recorded in a `failed` set. After all reads settle it calls `noteReadFailed` once per failed source in `BRIEF_SOURCES` order and `noteRefreshAt` with `earliestRefreshAt` over collected lease, reverify, and expiry stamps.
* Optional sections are shape-checked before rendering: malformed freshness, docs, Anda, warehouse, realm, dragonfly-gate, and hindsight inputs produce `unknown` lines, an omitted section, or empty lines as coded; recall and Anda-recall reads are capped by timers and late or rejecting reads produce no section. Node listings are truncated to `MAX_BRIEF_NODES` with an unlisted count, labels to `MAX_NODE_LABEL_CHARS` code points, and decisions and warnings to four entries each.
* `chainBriefTrace` keeps only strings matching `BRIEF_TRACE_ID_RE`, deduplicates preserving order, appends a valid `last_trace_id`, and slices to the last `MAX_BRIEF_TRACE_PAST`.
* `ReadThroughCache.getOrLoad` bypasses to `load()` when disabled, gate-blocked, or when any generation key is in `staleGenerations`. It counts malformed envelopes as errors, does not store values whose `store` predicate returns `false`, shares one in-flight load per key, clones shared values for waiters, and serves stale last-good values only under `enforce` within the configured window and before their `untilMs`.
* Cache writes use `cacheTtl`, which returns `null` (no store) when `refreshAt` is under one second away; adaptive entries embed `exp` and `parseEnvelope` rejects them at or past expiry. `shapeOk` enforces per-class payload shapes, with extensive field validation for `docs-search`, `emb`, `brief-snapshot`, and `recall-snapshot`. Generation `bump` failures add the key to `staleGenerations` until a later bump succeeds; forget-mark checks return `false` on unreadable timestamps or failed reads.
* `adaptiveTtlS` clamps counts via `sanitizeCount`, returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS`, otherwise interpolates linearly between class `minS` and `maxS`, always clamped to bounds. `CacheAdaptive.capFor` memoizes learned values for `ADAPTIVE_REFRESH_MS` and defaults for `ADAPTIVE_FAILED_MEMO_MS` after failed or late telemetry reads; `record` and reads settle within 250 ms deadlines, dropping late results.

## Connections

* `packages/mcp-server/src/brief.ts` depends on `./anda/formation.ts`, `./anda/port.ts`, `./brief-profile.ts`, `./cache.ts` (`earliestRefreshAt`), `./deadline.ts`, `./drift-snapshot.ts`, `./event.ts`, `./greptime.ts`, `./sql-literal.ts`, `./index-row-mappers.ts`, `./index-store.ts`, `./lease.ts`, `./memory-contradiction.ts`, `./recall-snapshot.ts`, `./types.ts`, and `node:crypto`.
* `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` (`callPlane`, `BreakerOpenError`, `PlaneGate`), `./cache-adaptive.ts`, `./config.ts`, `./fabric/dragonfly-readiness.ts`, `./redact.ts`, `./recall-snapshot.ts`, `./docs-notice.ts`, and `node:crypto`.
* `packages/mcp-server/src/cache-adaptive.ts` has no imports shown; it receives its store access through the injected `CacheScriptPort`.

## Review notes

* Check any change to section ordering, the `failed` set, or deadline handling against `noteReadFailed` ordering and the empty-brief check (`sections.length === 1`), and verify capped reads clear or unref their timers.
* Check `MAX_BRIEF_NODES`, `MAX_NODE_LABEL_CHARS`, and `MAX_ENCODED_CHARS` together when changing node rendering, and re-check code-point slicing.
* When changing envelope shape, keep `shapeOk`, `parseEnvelope` rehydration for `docs-search`, and `persist` round-trip validation in sync; test malformed, legacy-missing-field, and expired-adaptive entries.
* When changing generation, forget-mark, or gate logic, exercise bypass, stale-generation recovery, and snapshot survival paths; when changing adaptive bounds or scripts, verify clamping at minimum observations and count caps.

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
