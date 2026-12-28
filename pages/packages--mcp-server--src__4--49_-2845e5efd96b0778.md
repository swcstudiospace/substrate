<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/49)","sourcesHash":"0d3318c65dd5bbce8494e8090e7a4e9abbd5f5ca90efe89d928f037a0299f134","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes the per-session substrate brief, provides a Dragonfly read-through cache with learned TTLs, and runs a golden-set recall canary.

## Interface

`packages/mcp-server/src/brief.ts` exports `BriefRequest`, `BriefSources`, `BriefOptions`, `BRIEF_SOURCES`, `composeBrief` (renders sections via `renderFullBrief`), and `composeBriefSections` (returns `BriefSection[]`). It also exports section helpers `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, and trace helpers `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, and `BRIEF_TRACE_ID_RE` constants.

`packages/mcp-server/src/cache.ts` exports `ReadThroughCache` (`getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `scanKeys`, `unlinkKeys`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `gateAllows`, `health`, `redisClient`), `createReadThroughCache`, `bunRedis`, key builders `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, plus `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, `SHARED_CLAIM_SCRIPT`, and `CACHE_TTL`/`CACHE_CLASSES` and generation keys.

`packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` (`capFor`, `record`), `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, and the Lua scripts `ADAPTIVE_RECORD_SCRIPT`/`ADAPTIVE_READ_SCRIPT`.

`packages/mcp-server/src/canary-golden.ts` exports `runCanary`, `compareCanary`, `parseCanaryGoldenFlag`, `startCanaryTimer`, `RECALL_ALERT_SUBJECT`, and `CANARY_TOP_K`. `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, and `runGoldenCanary`. `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet` and `loadGoldenSet`.

## Contracts

In `packages/mcp-server/src/brief.ts`, the four reads (graph, recent actions, open graphs, memory) start together under `sharedDeadline`; each is wrapped so sync throws, rejections, and deadline misses add to a `failed` set and yield a fallback (`null` or `[]`). After all sections settle, `noteReadFailed` is invoked per failed source in `BRIEF_SOURCES` order and `noteRefreshAt` receives `earliestRefreshAt` over collected lease/reverify/expiry stamps. Optional readers are shape-checked locally: malformed freshness/docs/anda/warehouse/dragonfly/realm/hindsight inputs produce `unknown` lines or omitted sections rather than throwing out of `composeBriefSections`. Recall and warehouse reads are capped separately (`BRIEF_RECALL_CAP_MS` import, `WAREHOUSE_BRIEF_CAP_MS = 3000`) and fall back to `partial()` or omission. Node labels truncate by code points at `MAX_NODE_LABEL_CHARS`; nodes cap at `MAX_BRIEF_NODES = 1000` with an unlisted count. `chainBriefTrace` keeps only `BRIEF_TRACE_ID_RE`-matching ids, deduplicates, and slices to the last `MAX_BRIEF_TRACE_PAST`.

In `packages/mcp-server/src/cache.ts`, `ReadThroughCache` is enabled only when `enabled && redis !== null`. `getOrLoad` bypasses to `load()` when off, gate-blocked (`gateAllows` requires verdict `ok`/`degraded` under `enforce`), or when any generation is in `staleGenerations`. Envelopes are `{v}` JSON validated by `shapeOk` per class; malformed payloads count `error`+`bypass`, adaptive entries with `exp` at/past `now` count as misses. `cacheTtl` returns `null` (no store) when `refreshAt` is under one second away, otherwise `min(cap, seconds-to-refreshAt)`. Concurrent misses coalesce via an `inflight` map capped at `MAX_INFLIGHT`; waiters get `cloneShared` copies and load themselves if the owner's `store` refused. SWR serves a last-good only when age is within the clamped window and `untilMs` is future; refreshes are single-per-key and capped at `MAX_REFRESHES`. `bump` failures add the key to `staleGenerations`; `readForgetMark` throws on failed reads while `snapshotSurvivesForget` returns `false`.

In `packages/mcp-server/src/cache-adaptive.ts`, `adaptiveTtlS` returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS = 20`, then interpolates linearly between `maxS` (no stale) and `minS` (all stale), floor-clamped to bounds. Counts sanitize NaN/negatives to 0 and cap at `MAX_TELEMETRY_COUNT`. `capFor` memoizes for `ADAPTIVE_REFRESH_MS` on success and `ADAPTIVE_FAILED_MEMO_MS` on failed reads; `record` and `readCounts` run under 250 ms deadlines via `settleWithinMs`.

In the canary files, `runCanary` returns `{state: "skipped", reason: "off"}` without calling planes when disabled; a plane whose sweep throws, returns non-string ids, or misses its deadline becomes `unavailable` and contributes no regressions in `compareCanary`. A single alert publishes only when regressions exist. `parseGoldenSet` returns `null` for any shape violation (row/id/query/surface caps, unknown plane or intent, missing surface when anda is expected); `loadGoldenSet` returns `null` on missing, oversized (`GOLDEN_SET_MAX_BYTES`), or unparseable files. `runGoldenCanary` maps off/missing-set to `skipped` and swallows `onParity` failures.

## Connections

`packages/mcp-server/src/brief.ts` depends on `brief-profile.ts` (rendering, `foldLine`, `MAX_ENCODED_CHARS`), `deadline.ts`, `drift-snapshot.ts`, `recall-snapshot.ts`, `memory-contradiction.ts`, `cache.ts` (`earliestRefreshAt`), `index-store.ts`, `greptime.ts`, `event.ts`, `lease.ts`, and `anda/formation.ts`/`anda/port.ts`. `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` (`callPlane`, `BreakerOpenError`), `cache-adaptive.ts`, `config.ts`, `fabric/dragonfly-readiness.ts`, `redact.ts`, and `recall-snapshot.ts`. `packages/mcp-server/src/cache-adaptive.ts` needs only a `CacheScriptPort`, satisfied by `ReadThroughCache.script`. The canary files depend on `anda/reliability.ts` (`PARITY_STORES`), `brief-recall-intent.ts`, `canary-parity.ts`, `docs-freshness.ts` (`withDeadline`), `env-flag.ts`, and `planes/nats.ts`/`planes/hindsight.ts` types.

## Review notes

Check that new brief sections preserve the start-together/await-in-order pattern, register failures in `failed`, and do not bypass the `noteReadFailed`/`noteRefreshAt` calls after settling. Verify any new capped reader clears and unrefs its timer and validates untrusted shape before formatting. In `packages/mcp-server/src/cache.ts`, confirm new classes are added to both `CACHE_TTL` and `CACHE_CLASSES`, have a `shapeOk` branch, and respect gate and stale-generation bypasses on every read path. In `packages/mcp-server/src/cache-adaptive.ts`, keep `ADAPTIVE_TTL_BOUNDS` containing each class default and re-check memo hold times. For canary changes, confirm unavailable planes still yield no regressions, the alert stays singular and deduped by `runId`, and golden-set validation stays reject-on-any-violation.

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
