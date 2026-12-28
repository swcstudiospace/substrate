<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/49)","sourcesHash":"fe1e6a65e3a4f13cd2fd23db5df91263b33f81dc11405298cf02ace495887bf3","sourceSha":"ce04ef39de129ea524fffe4e66d2511cd31bbb80","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts"]} -->
# packages/mcp-server/src (4/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes the session brief, provides the Dragonfly read-through cache with adaptive TTLs, and adapts recall planes for the golden-set canary.

## Interface

- `packages/mcp-server/src/brief.ts`: `composeBrief` renders `composeBriefSections` via `renderFullBrief`; exports `BriefRequest`, `BriefSources`, `BriefOptions`, `BRIEF_SOURCES`, section helpers `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, and trace helpers `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, `BRIEF_TRACE_ID_RE`.
- `packages/mcp-server/src/cache-adaptive.ts`: `CacheAdaptive` (`capFor`, `record`), `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, plus bounds and deadline constants `ADAPTIVE_TTL_BOUNDS`, `ADAPTIVE_MIN_OBSERVATIONS`, `ADAPTIVE_REFRESH_MS`, `ADAPTIVE_FAILED_MEMO_MS`, `ADAPTIVE_READ_DEADLINE_MS`, `ADAPTIVE_WRITE_DEADLINE_MS`.
- `packages/mcp-server/src/cache.ts`: `ReadThroughCache` (`getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `scanKeys`, `unlinkKeys`, `health`, `gateAllows`, `redisClient`, `epoch`), `createReadThroughCache`, `bunRedis`, key builders `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, and `CACHE_TTL`, `CACHE_CLASSES`, generation-key constants.
- `packages/mcp-server/src/canary-golden-ports.ts`: `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, `CANARY_PLANE_DEADLINE_MS`.

## Contracts

- In `brief.ts`, the four reads start together, race `sharedDeadline(budgetMs)`, and failures are collected in `failed` and reported via `noteReadFailed` after settling; optional readers are shape-checked, with freshness and drift rendering `unknown` lines while docs, anda, warehouse, realm, hindsight-banks, recall, and anda-recall sections are omitted on absent, faulty, late, or empty results.
- Brief output is bounded in code: nodes slice to `MAX_BRIEF_NODES` with an unlisted count, labels truncate to `MAX_NODE_LABEL_CHARS`, recent actions use `RECENT_ACTION_LIMIT` in `recentActionsSql`, other graphs slice to 4, and decisions and warnings slice to 4 each.
- In `cache.ts`, `getOrLoad` bypasses to `load()` when disabled, gate-blocked, or holding a stale generation; malformed envelopes count `error` plus `bypass` and are replaced by the load; `store: () => false` returns the value uncached; waiters on a non-storable flight reload for themselves.
- Cached values must pass `shapeOk` per class in `parseEnvelope`; adaptive entries also carry `exp` and are rejected at or past it. `put`/`putEntry`/`putShared` write nothing for non-positive TTLs. `scanKeys` and `unlinkKeys` throw when the client lacks `scan`/`unlink`, unlike the fail-to-null read paths.
- In `cache-adaptive.ts`, `adaptiveTtlS` clamps counts, keeps the default below `ADAPTIVE_MIN_OBSERVATIONS`, and always floors the result inside `ADAPTIVE_TTL_BOUNDS`; `capFor` memoizes successful reads for `ADAPTIVE_REFRESH_MS` and failures for `ADAPTIVE_FAILED_MEMO_MS`.
- In `canary-golden-ports.ts`, each port throws on unconfigured or failed recall; `runGoldenCanary` returns `{state: "skipped"}` when disabled or when the golden set cannot be loaded, and swallows `onParity` failures.

## Connections

- `brief.ts` depends on `anda/formation.ts`, `anda/port.ts`, `brief-profile.ts`, `cache.ts`, `deadline.ts`, `drift-snapshot.ts`, `event.ts`, `greptime.ts`, `index-store.ts`, `lease.ts`, `memory-contradiction.ts`, `recall-snapshot.ts`, and `types.ts`.
- `cache.ts` depends on `bun` `RedisClient`, `@​substrate/observability`, `cache-adaptive.ts`, `config.ts`, `fabric/dragonfly-readiness.ts`, `redact.ts`, `recall-snapshot.ts`, and `docs-notice.ts`; `cache-adaptive.ts` depends only on the injected `CacheScriptPort`, satisfied by `ReadThroughCache.script`.
- `canary-golden-ports.ts` depends on `anda/port.ts`, `canary-golden.ts`, `canary-parity.ts`, `canary-golden-set.ts`, `planes/hindsight.ts`, and `types.ts`.

## Review notes

- Check that any new brief option preserves the distinction between rendering `unknown` and omitting a section, and that new reads respect their cap timers being cleared and unref'd.
- Check `shapeOk` and `parseEnvelope` together for `docs-search`: present-but-malformed fields must be rejected, while tolerated legacy fields are rehydrated consistently on hits, peeks, and the persist round-trip.
- Check key construction for generation, surface, and sanitized segments, and that any new cache class is added to `CACHE_TTL`, `CACHE_CLASSES`, adaptive eligibility, and `shapeOk` as applicable.
- Check that trace IDs from `chainBriefTrace` stay out of brief text, and that canary port changes preserve throw-on-unavailable so `runCanary` counts the plane unavailable rather than regressed.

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
