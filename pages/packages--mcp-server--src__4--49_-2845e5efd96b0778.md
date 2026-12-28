<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/49)","sourcesHash":"a912eb94252aafae804935a2bb55b4afbbea3fbd0528d6caee415d79a88152cb","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes per-prompt session briefs, provides a Dragonfly read-through cache with learned TTLs, and runs a nightly golden-set recall canary.

## Interface

- `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, plus `BriefRequest`, `BriefSources`, `BriefOptions`, `BRIEF_SOURCES`, section helpers `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, and trace helpers `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, `BRIEF_TRACE_ID_RE`. Limits include `MAX_BRIEF_NODES`, `MAX_NODE_LABEL_CHARS`, `DEFAULT_RECENT_WINDOW_DAYS`, `WAREHOUSE_BRIEF_CAP_MS`, `MAX_DOCS_SNAPSHOT_LINES`, `MAX_ANDA_SNAPSHOT_LINES`.
- `packages/mcp-server/src/cache.ts` exports `ReadThroughCache`, `createReadThroughCache`, `bunRedis`, `CACHE_PREFIX`, `CACHE_TTL`, `CACHE_CLASSES`, `classOf`, `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `canonical`, `earliestRefreshAt`, `forgetMarkTtlS`, generation-key constants and `graphGenerationKey`, `decodeEmbeddingBytes`, timeout and SWR constants, and types including `CacheRedis`, `CacheHealth`, `ScriptOutcome`, `LastGood`, `StaleServing`.
- `packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, telemetry scripts and deadline/count constants.
- `packages/mcp-server/src/canary-golden.ts` exports `runCanary`, `compareCanary`, `parseCanaryGoldenFlag`, `startCanaryTimer`, `RECALL_ALERT_SUBJECT`, `CANARY_TOP_K` and port/row/outcome types; `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, `CANARY_PLANE_DEADLINE_MS`; `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet`, `loadGoldenSet` and size/row/id limits.

## Contracts

- In `packages/mcp-server/src/brief.ts`, the four reads start together under one `sharedDeadline`; each synchronous or asynchronous failure is caught per source, replaced by `null`/`[]`, recorded in a `failed` set, and reported through `noteReadFailed` in `BRIEF_SOURCES` order after settling. `noteRefreshAt` receives `earliestRefreshAt` over collected lease, reverify and expiry stamps. Optional readers are shape-checked: faulty freshness becomes an unknown reading, docs/anda/warehouse/dragonfly/realm/hindsight faults omit or render `unknown` rather than propagating, and capped recall/warehouse/anda-recall reads resolve to `null` or `partial()` at the cap. Output is bounded by slicing: 5 recent actions in SQL, 4 other graphs, 4 decisions, 4 warnings, `MAX_BRIEF_NODES` nodes with an unlisted count. `chainBriefTrace` keeps only `BRIEF_TRACE_ID_RE` matches, de-duplicates, appends a valid `last_trace_id`, and trims to the last 5.
- In `packages/mcp-server/src/cache.ts`, `getOrLoad` bypasses to `load()` when disabled, gate-blocked, or when a listed generation is in `staleGenerations`; generation values are read first and embedded via `cacheKey`. Envelopes must pass `parseEnvelope` and per-class `shapeOk`; adaptive envelopes also fail at or past `exp`. `cacheTtl` returns `null` when `refreshAt` is under 1s away, so nothing is stored. Concurrent misses share one flight keyed by cache key, capped by `maxInflight` and `flightMaxAgeMs`; non-storable owner results make waiters load themselves. Failed `bump`/`markForget` add to `staleGenerations`; `snapshotSurvivesForget` returns `false` for unreadable times, a stale forget mark, or a failed read. Writes with TTL ≤ 0 store nothing.
- In `packages/mcp-server/src/cache-adaptive.ts`, `adaptiveTtlS` clamps counts to `MAX_TELEMETRY_COUNT`, returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS`, otherwise interpolates linearly between class bounds by stale fraction and clamps to those bounds. `capFor` memoises for `ADAPTIVE_REFRESH_MS`, or `ADAPTIVE_FAILED_MEMO_MS` after a failed read; telemetry reads/writes settle within 250 ms or are dropped.
- In the canary files, `parseGoldenSet` rejects non-objects, empty/oversized row sets, blank or oversized queries, unknown planes or intents, empty expected lists, and an anda expectation without `surface`; `loadGoldenSet` returns `null` for missing, non-file, oversized or unparseable files. `compareCanary` judges only the first `k` ids and skips unavailable planes; `sweepPlane` marks a plane unavailable on throw, malformed ids, or deadline expiry. `runCanary` publishes one alert only when regressions exist; `startCanaryTimer` returns `null` when disabled and skips ticks while a run is in flight.

## Connections

- `packages/mcp-server/src/brief.ts` depends on `./brief-profile.ts` for rendering and encoding caps, `./cache.ts` for `earliestRefreshAt`, `./deadline.ts`, `./drift-snapshot.ts`, `./recall-snapshot.ts`, `./memory-contradiction.ts`, `./anda/formation.ts` and `./anda/port.ts`, `./greptime.ts`, `./index-store.ts`, `./lease.ts`, `./event.ts` and `./types.ts`.
- `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` plane gating, `./cache-adaptive.ts`, `./fabric/dragonfly-readiness.ts`, `./config.ts`, `./redact.ts` and `./recall-snapshot.ts`; `CacheAdaptive` consumes the cache only through the `CacheScriptPort`/`script` seam.
- The canary files depend on `./anda/reliability.ts` for `PARITY_STORES`, `./brief-recall-intent.ts`, `./canary-parity.ts`, `./docs-freshness.ts` for `withDeadline`, `./planes/nats.ts`, `./planes/hindsight.ts`, `./anda/port.ts` and `./types.ts`.

## Review notes

- Check section order and IDs in `composeBriefSections` against `brief-profile.ts`, and that any new optional reader fails to omission/`unknown` without adding a throw path or a section when absent.
- Check `MAX_NODE_LABEL_CHARS` still derives from `MAX_ENCODED_CHARS` and `MAX_BRIEF_NODES`, and that node slicing, `unlisted`, and deadline collection cover all nodes, not only shown ones.
- Check cache changes across all three paths — `getOrLoad`, `peek`/`peekQuiet`/`peekMany`, and shared-lane methods — for consistent gate, generation, counting and `shapeOk` behaviour; verify a failed generation bump cannot leave stale entries servable.
- Check adaptive changes keep field names (`<​class>:h`/`<​class>:s`), memo windows and bounds in step with `CACHE_TTL`.
- Check canary changes keep id domains per plane (`concept`, memory `id`, `sourceUrl` else `title`), first-`k` comparison, unavailable-plane handling, and single-alert dedupe behaviour.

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
- `packages/mcp-server/src/canary-golden-set.ts`
- `packages/mcp-server/src/canary-golden.ts`
