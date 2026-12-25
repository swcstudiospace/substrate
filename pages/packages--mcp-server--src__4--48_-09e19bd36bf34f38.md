<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/48)","sourcesHash":"7e2eeba974402ee8ab9e7da676f542c63853d49cc0e9612c42f8a21e0b6654ed","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes the per-session substrate brief, provides the Dragonfly read-through cache with adaptive TTLs, and runs the nightly golden-set recall canary across recall planes.

## Interface

- `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, plus `BRIEF_SOURCES`, `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, `mintBriefTraceId`/`isBriefTraceId`/`chainBriefTrace`, and limits such as `MAX_BRIEF_NODES` and `MAX_BRIEF_TRACE_PAST`. `composeBrief` calls `composeBriefSections` then `renderFullBrief`.
- `packages/mcp-server/src/cache-adaptive.ts` exports `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, and `CacheAdaptive` with `capFor` and `record`. `packages/mcp-server/src/cache.ts` constructs `CacheAdaptive` when `adaptiveTtl` is enabled.
- `packages/mcp-server/src/cache.ts` exports `ReadThroughCache` (`getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `bump`, `markForget`, `readForgetMark`, `snapshotSurvivesForget`, `script`, `scanKeys`, `unlinkKeys`, `health`, `gateAllows`), `createReadThroughCache`, `bunRedis`, `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `earliestRefreshAt`, `canonical`, `decodeEmbeddingBytes`, and TTL/generation constants.
- `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, and `runGoldenCanary`, which calls `runCanary` in `packages/mcp-server/src/canary-golden.ts`.
- `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet` and `loadGoldenSet`; `packages/mcp-server/src/canary-golden.ts` exports `compareCanary`, `runCanary`, `startCanaryTimer`, and `parseCanaryGoldenFlag`.

## Contracts

- In `packages/mcp-server/src/brief.ts`, the four reads are started together, raced against `sharedDeadline`, and each rejection or synchronous throw is converted by `failOpen` to a fallback (`null` or `[]`) while recording the source in `failed`; `noteReadFailed` is then invoked per failed source in `BRIEF_SOURCES` order and `noteRefreshAt` receives `earliestRefreshAt(deadlines)`. Output is capped in code: nodes sliced to `MAX_BRIEF_NODES`, decisions and warnings sliced to 4, other graphs to 4, and recent actions limited by `RECENT_ACTION_LIMIT` in `recentActionsSql`. Optional sections are added only when the corresponding option is present and its reader passes shape checks; misshapen reader output yields `null` or `[]` from the `read*Snapshot` and `*Lines` helpers. `chainBriefTrace` keeps only ids matching `BRIEF_TRACE_ID_RE`, de-duplicates, and slices to the last `MAX_BRIEF_TRACE_PAST`.
- In `packages/mcp-server/src/cache.ts`, `getOrLoad` returns `load()` directly when disabled or gate-blocked, embeds generation values read via `readAll` into `cacheKey`, validates cached payloads with `parseEnvelope` and per-class `shapeOk`, coalesces concurrent loads per key through `inflight` capped by `maxInflight`, and does not persist values whose `store` callback returns `false`. A failed `bump` adds the key to `staleGenerations`, which forces later reads of that generation to bypass. TTLs are computed by `cacheTtl` as the class cap or the `refreshAt` deadline, whichever is sooner, with `null` meaning no write.
- In `packages/mcp-server/src/cache-adaptive.ts`, `adaptiveTtlS` clamps counts with `sanitizeCount`, returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS`, otherwise interpolates between bounds by stale fraction and clamps to `ADAPTIVE_TTL_BOUNDS`. `CacheAdaptive.capFor` memoizes for `ADAPTIVE_REFRESH_MS`, or `ADAPTIVE_FAILED_MEMO_MS` after a failed read.
- In `packages/mcp-server/src/canary-golden-set.ts`, `parseGoldenSet` rejects non-object input, empty or oversized row sets, blank or overlong queries, unknown planes, empty id lists, and unknown intents, returning `null`. In `packages/mcp-server/src/canary-golden.ts`, a plane whose sweep throws, returns non-string ids, or misses `withDeadline` becomes `unavailable` and contributes no regressions in `compareCanary`; an alert is published only when regressions exist.

## Connections

- `packages/mcp-server/src/brief.ts` imports from `./anda/formation.ts`, `./brief-profile.ts`, `./cache.ts`, `./deadline.ts`, `./drift-snapshot.ts`, `./event.ts`, `./greptime.ts`, `./index-store.ts`, `./lease.ts`, `./memory-contradiction.ts`, and `./recall-snapshot.ts`, and uses `node:crypto` for trace ids.
- `packages/mcp-server/src/cache.ts` imports `RedisClient` from `bun`, `callPlane` from `@​substrate/observability`, `./cache-adaptive.ts`, `./config.ts`, `./fabric/dragonfly-readiness.ts`, `./redact.ts`, and `./recall-snapshot.ts`.
- `packages/mcp-server/src/canary-golden.ts` depends on `./docs-freshness.ts`, `./anda/reliability.ts`, `./brief-recall-intent.ts`, `./canary-parity.ts`, and `./planes/nats.ts`; `packages/mcp-server/src/canary-golden-ports.ts` depends on `./anda/port.ts`, `./canary-golden.ts`, `./planes/hindsight.ts`, and `./types.ts`; `packages/mcp-server/src/canary-golden-set.ts` reads files via `node:fs`.

## Review notes

- Check that any new brief read is started before the first `await`, routed through `start` or an explicit capped helper, added to `failed` handling if it is one of `BRIEF_SOURCES`, and that optional readers still shape-check untrusted input before formatting.
- Check cache key changes against `canonical`, generation keys, `shapeOk`, and `parseEnvelope` together, since a value that writes but fails `shapeOk` will be treated as malformed on read.
- Check timer code paths clear their timers and handle late settlement, as in `boundedRecall`, `capAndaRecall`, `readWarehouseSnapshot`, `settleWithinMs`, and `ReadThroughCache.withDeadline`.
- Check canary changes preserve the distinction between `unavailable` and regression, the top-`k` slicing in `compareCanary`, and the golden-set size and id limits in `packages/mcp-server/src/canary-golden-set.ts`.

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
