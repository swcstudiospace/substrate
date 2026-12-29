<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/51)","sourcesHash":"3cd73dd953a484e68f3d125e89c06f3653201e719ce298edc0c01443edcb86b3","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts"]} -->
# packages/mcp-server/src (4/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part composes the per-session substrate brief and provides its Dragonfly read-through cache, adaptive TTL learning, and golden-set recall canary ports.

## Interface

`packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, plus `BriefRequest`, `BriefSources`, `BriefOptions`, `BRIEF_SOURCES`, section helpers (`freshnessHeaderLines`, `readDocsSnapshot`, `formatDocsSnapshot`, `readAndaSnapshot`, `formatAndaSnapshot`, `validateWarehouseSnapshot`, `readWarehouseSnapshot`, `formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`), `toDate`, `recentActionsSql`, limits (`MAX_BRIEF_NODES`, `MAX_NODE_LABEL_CHARS`, `DEFAULT_RECENT_WINDOW_DAYS`, `MAX_DOCS_SNAPSHOT_LINES`, `MAX_ANDA_SNAPSHOT_LINES`, `ANDA_BRIEF_TOKEN_BUDGET`, `WAREHOUSE_BRIEF_CAP_MS`), and trace helpers (`BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, `BRIEF_TRACE_ID_RE`, `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace`).

`packages/mcp-server/src/cache.ts` exports `ReadThroughCache`, `createReadThroughCache`, `bunRedis`, key builders (`cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`), `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, TTL/timeout constants and generation keys, and the `CacheRedis`, `ReadThroughOptions`, `CacheHealth`, `LastGood`, and `StaleServing` types. Within the shown source, `composeBriefSections` calls `earliestRefreshAt`.

`packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` (`capFor`, `record`), `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, class bounds and telemetry constants, and Lua scripts. `ReadThroughCache` constructs it and calls `capFor` and `record`.

`packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, and `CANARY_PLANE_DEADLINE_MS`.

## Contracts

`composeBriefSections` starts the graph, recent-actions, open-graphs and memory reads together, races them against one `sharedDeadline`, and records failures per source before invoking `noteReadFailed` in `BRIEF_SOURCES` order; failed reads substitute `null` or empty arrays. It bounds nodes to `MAX_BRIEF_NODES`, truncates labels on code-point boundaries, caps decisions and warnings at four, recent actions by SQL `LIMIT 5`, and other graphs at four. Optional freshness, drift, docs, Anda, realm, hindsight, warehouse, recall and Anda-recall sections are read or formatted through shape checks and timeouts; absent, faulty or misshapen inputs omit or degrade those sections. `noteRefreshAt` receives `earliestRefreshAt` over lease, reverify and expiry stamps. Trace ids are `tr_` plus 26 characters from a 36-character alphabet; `chainBriefTrace` keeps only well-formed, deduplicated ids, capped at five.

`ReadThroughCache.getOrLoad` bypasses to `load` when disabled, gate-blocked, generation-stale, or on command error. It coalesces concurrent loads per key subject to `MAX_INFLIGHT` and `FLIGHT_MAX_AGE_MS`, honours per-caller deadlines, optionally serves stale last-good values under SWR, and does not persist values whose `store` predicate returns false. `parseEnvelope` and `shapeOk` reject malformed values by class, with extensive `docs-search` field validation and rehydration; expired adaptive envelopes are treated as misses. Generation bumps that fail add to `staleGenerations`; forget-mark checks fail closed for unreadable marks.

`CacheAdaptive.capFor` returns the class default below 20 observations, otherwise interpolates linearly between class bounds by stale fraction, clamped to those bounds and memoised for 60 seconds, or 5 seconds after a failed read; telemetry operations settle within 250 ms.

Canary ports throw on unconfigured or failed planes; `runGoldenCanary` returns `skipped` when disabled, file-less, or unloadable, and otherwise delegates to `runCanary`.

## Connections

`packages/mcp-server/src/brief.ts` depends on `./anda/formation.ts`, `./anda/port.ts`, `./brief-profile.ts`, `./cache.ts`, `./deadline.ts`, `./drift-snapshot.ts`, `./event.ts`, `./greptime.ts`, `./sql-literal.ts`, `./index-row-mappers.ts`, `./index-store.ts`, `./lease.ts`, `./memory-contradiction.ts`, `./recall-snapshot.ts`, and `./types.ts`.

`packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability`, `./cache-adaptive.ts`, `./config.ts`, `./fabric/dragonfly-readiness.ts`, `./redact.ts`, `./recall-snapshot.ts`, and `./docs-notice.ts`.

`packages/mcp-server/src/canary-golden-ports.ts` depends on `./anda/port.ts`, `./canary-golden.ts`, `./canary-parity.ts`, `./canary-golden-set.ts`, `./planes/hindsight.ts`, and `./types.ts`.

## Review notes

Check timer cleanup and `unref` handling in every capped read, that failed brief reads still set `noteReadFailed` and suppress caching upstream, that warehouse absence is reported through `noteWarehouse`, and that new brief sections preserve ordering before the empty-brief check. In the cache, check generation-key changes against `cacheKey`, `staleGenerations`, forget-mark TTL, single-flight cloning, SWR age and `untilMs` bounds, and any new class against `shapeOk`, `parseEnvelope` and `CACHE_CLASSES`. For adaptive TTLs, check bounds contain defaults and counts are sanitised before interpolation. For canary ports, check ordering, deduplication, slicing to `k`, and that failures throw rather than returning empty ids.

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
