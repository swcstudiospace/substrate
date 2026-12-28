<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/48)","sourcesHash":"a912eb94252aafae804935a2bb55b4afbbea3fbd0528d6caee415d79a88152cb","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes the session brief, provides the Dragonfly read-through cache with adaptive TTLs, and runs the nightly golden-set recall canary.

## Interface

- `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`; the former renders the latter via `renderFullBrief`. Also exported: `BRIEF_SOURCES`, `BriefRequest`, `BriefSources`, `BriefOptions`, `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `recentActionsSql`, `toDate`, `mintBriefTraceId`/`isBriefTraceId`/`chainBriefTrace`, and line/count constants.
- `packages/mcp-server/src/cache.ts` exports `ReadThroughCache`, `createReadThroughCache`, `bunRedis`, `cacheKey`/`snapshotKey`/`digestKey`/`warehouseCacheKey`, `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, TTL/generation keys, and the `CacheRedis`/`CacheHealth` types. Within the given source, `composeBriefSections` calls only `earliestRefreshAt`.
- `packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, bounds/count constants, and the telemetry scripts. `ReadThroughCache` constructs `CacheAdaptive` when `adaptiveTtl === true` and the cache is enabled.
- `packages/mcp-server/src/canary-golden.ts` exports `runCanary`, `compareCanary`, `parseCanaryGoldenFlag`, `startCanaryTimer`, `RECALL_ALERT_SUBJECT`, and `CANARY_TOP_K`.
- `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, and `runGoldenCanary`, which calls `runCanary`.
- `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet` and `loadGoldenSet` with size/row/id limits. No external callers are shown in the given source beyond these internal calls.

## Contracts

- `composeBriefSections` starts the graph, recent-actions, open-graphs, and memory reads before awaiting them in section order; each races one `sharedDeadline`. A throwing, synchronously throwing, or late read adds its source to `failed`, substitutes a fallback (`null` or `[]`), and after settling, `noteReadFailed` is invoked once per failed source in `BRIEF_SOURCES` order. `noteRefreshAt` receives `earliestRefreshAt` over node lease expiries and memory reverify/expiry stamps.
- Optional brief readers are shape-checked and bounded: freshness, docs, Anda, drift, warehouse, realm, hindsight, dragonfly-gate, recall, and Anda-recall faults or timeouts omit or degrade their sections rather than rejecting. Warehouse reads cap at `WAREHOUSE_BRIEF_CAP_MS` and report via `noteWarehouse`; the docs/Anda sections cap at 5/3 lines, nodes at `MAX_BRIEF_NODES` with an unlisted count.
- `ReadThroughCache.getOrLoad` bypasses to `load()` when disabled, gate-blocked, or when a listed generation is in `staleGenerations`. Keys embed surface, joined generations, and canonicalised args. Malformed envelopes count `error`+`bypass`; adaptive envelopes carry `exp` and are treated as expired at/past it. Non-storable (`store() === false`) values are returned but not persisted or shared as storable. Single-flight is capped by `MAX_INFLIGHT`/`FLIGHT_MAX_AGE_MS`; waiters clone shared values and may load independently if the owner's answer was non-storable or their own deadline expires. SWR serves a last-good value only inside the window and before its `untilMs`.
- `CacheAdaptive.capFor` memoises for `ADAPTIVE_REFRESH_MS`, or `ADAPTIVE_FAILED_MEMO_MS` after a failed read; `adaptiveTtlS` clamps into per-class bounds and returns the default below `ADAPTIVE_MIN_OBSERVATIONS`.
- The canary treats a failing, malformed, or deadline-expired plane as `unavailable`, producing no regressions for it; `compareCanary` counts only the first `k` ids and golden-order missing ids. `runCanary` publishes one alert only when regressions exist. `parseGoldenSet` rejects oversized, empty, or misshapen sets and any row with an unknown plane or intent.

## Connections

- `packages/mcp-server/src/brief.ts` depends on `./anda/formation.ts`, `./anda/port.ts`, `./brief-profile.ts`, `./cache.ts`, `./deadline.ts`, `./drift-snapshot.ts`, `./event.ts`, `./greptime.ts`, `./index-store.ts`, `./lease.ts`, `./memory-contradiction.ts`, `./recall-snapshot.ts`, and `./types.ts`.
- `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability`, `./cache-adaptive.ts`, `./config.ts`, `./fabric/dragonfly-readiness.ts`, `./redact.ts`, and `./recall-snapshot.ts`.
- `packages/mcp-server/src/canary-golden.ts` depends on `./docs-freshness.ts`, `./anda/reliability.ts`, `./brief-recall-intent.ts`, `./canary-parity.ts`, and `./planes/nats.ts`; the ports and set files depend on the Anda, Hindsight, and LightRAG-shaped types named in their imports.

## Review notes

- Check that any new brief read is started before the first `await`, races the shared deadline or its stated cap, records failure in the correct `BriefSource`, and does not change section order or the `sections.length === 1` empty case.
- Check cache changes against generation embedding, `shapeOk`/`parseEnvelope` symmetry for every class, and that bypass, stale-generation, and forget-mark paths never serve a stored value.
- Check adaptive changes for bound clamping, count sanitisation, and memo hold times; check canary changes for unavailable-vs-regression separation, deadline abandonment, and golden-set validation limits.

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
