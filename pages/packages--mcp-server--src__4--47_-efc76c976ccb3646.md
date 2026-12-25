<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/47)","sourcesHash":"7e2eeba974402ee8ab9e7da676f542c63853d49cc0e9612c42f8a21e0b6654ed","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice composes the session brief, provides the Dragonfly read-through cache with adaptive TTLs, and runs the golden-set recall canary.

## Interface

- `packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, plus `BriefRequest`, `BriefSources`, `BriefOptions`, and `BRIEF_SOURCES`. `composeBrief` calls `composeBriefSections` and renders the result with `renderFullBrief`; helpers such as `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`, `toDate`, `recentActionsSql`, `mintBriefTraceId`, `isBriefTraceId`, and `chainBriefTrace` are also exported.
- `packages/mcp-server/src/cache.ts` exports `ReadThroughCache`, `createReadThroughCache`, `bunRedis`, `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, and `decodeEmbeddingBytes`, with key/TTL constants including `CACHE_PREFIX`, `CACHE_TTL`, and generation keys. `ReadThroughCache` exposes `getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `bump`, `markForget`, `readForgetMark`, `snapshotSurvivesForget`, `scanKeys`, `unlinkKeys`, `health`, `gateAllows`, and `redisClient`.
- `packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, and the Lua script strings `ADAPTIVE_RECORD_SCRIPT` and `ADAPTIVE_READ_SCRIPT`. `ReadThroughCache` uses `CacheAdaptive.capFor` when persisting adaptive classes and `record` on hits and stale serves.
- `packages/mcp-server/src/canary-golden.ts` exports `runCanary`, `compareCanary`, `parseCanaryGoldenFlag`, and `startCanaryTimer`; `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet` and `loadGoldenSet`; `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, and `runGoldenCanary`, which calls `runCanary`.

## Contracts

- In `packages/mcp-server/src/brief.ts`, the four reads start together and race one `sharedDeadline`; each failure is recorded in the `failed` set and replaced by a fallback (`null` or `[]`). Optional freshness, drift, docs, anda, realm, hindsight, warehouse, dragonfly-gate, recall, and anda-recall inputs are shape-checked; throwing or misshapen readers yield `unknown` lines, `null`, or omitted sections depending on the helper. Output is bounded: nodes slice to `MAX_BRIEF_NODES`, other graphs to 4, decisions and warnings to 4 each, recent actions query uses `LIMIT 5`, drift/docs snapshots slice to 5 lines and anda to 3. `chainBriefTrace` keeps only ids matching `BRIEF_TRACE_ID_RE`, de-duplicates, and slices the past chain to `MAX_BRIEF_TRACE_PAST`.
- In `packages/mcp-server/src/cache.ts`, values are stored as JSON envelopes `{ v }` (adaptive entries add `exp`) and served only after `parseEnvelope` and `shapeOk` pass for the class; adaptive entries at or past `exp` count as expired. `getOrLoad` embeds generations in the key, bypasses when disabled, gate-blocked, or when a generation is in `staleGenerations`, coalesces concurrent loads per key through the inflight map, and does not persist values whose `store` callback returns `false`. `cacheTtl` returns `null` (no store) when `refreshAt` is under one second away.
- In `packages/mcp-server/src/cache-adaptive.ts`, `adaptiveTtlS` returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS` (20) and otherwise interpolates between the class `minS` and `maxS` by stale fraction, clamped to `ADAPTIVE_TTL_BOUNDS`. Counts are sanitized to `[0, MAX_TELEMETRY_COUNT]`; `capFor` memoizes for `ADAPTIVE_REFRESH_MS` on success and `ADAPTIVE_FAILED_MEMO_MS` when the read fails.
- In `packages/mcp-server/src/canary-golden-set.ts`, `parseGoldenSet` rejects non-objects, empty or oversized row sets, queries over 500 chars, id lists that are empty, non-string, blank, or over limits, unknown planes, and invalid intents; `loadGoldenSet` returns `null` for missing, non-file, oversized, or unparseable files. In `packages/mcp-server/src/canary-golden.ts`, a plane that throws, returns non-string ids, or misses its deadline becomes `unavailable` and contributes no regressions in `compareCanary`; an alert is published only when regressions exist.

## Connections

- `packages/mcp-server/src/brief.ts` depends on `index-store.ts`, `greptime.ts`, `brief-profile.ts`, `deadline.ts`, `drift-snapshot.ts`, `recall-snapshot.ts`, `memory-contradiction.ts`, `anda/formation.ts`, `event.ts`, `lease.ts`, and `cache.ts` (`earliestRefreshAt`).
- `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` (`callPlane`, `BreakerOpenError`), `config.ts`, `cache-adaptive.ts`, `fabric/dragonfly-readiness.ts`, `redact.ts`, and `recall-snapshot.ts`. `packages/mcp-server/src/cache-adaptive.ts` depends only on the `CacheScriptPort` interface, which `ReadThroughCache.script` satisfies.
- The canary files depend on `anda/port.ts`, `anda/reliability.ts` (`PARITY_STORES`), `brief-recall-intent.ts`, `canary-parity.ts`, `docs-freshness.ts` (`withDeadline`), `planes/hindsight.ts`, and `planes/nats.ts`.

## Review notes

- When changing `packages/mcp-server/src/brief.ts`, check that new reads join the shared deadline or carry an explicit cap, that failures still reach `noteReadFailed` via the `failed` set, that `noteRefreshAt` deadlines still collect lease, reverify, and expiry stamps, and that section ids and item shapes stay compatible with `brief-profile.ts`.
- When changing `packages/mcp-server/src/cache.ts`, check `shapeOk`/`parseEnvelope` symmetry per class, generation-key handling in `getOrLoad` keys, the `staleGenerations` bypass after failed `bump`/`markForget`, inflight cleanup on settle, and that timeouts discard the Bun client inside the plane gate.
- When changing `packages/mcp-server/src/cache-adaptive.ts`, check that every `CACHE_TTL` default for an adaptive class stays inside its `ADAPTIVE_TTL_BOUNDS`, that telemetry field names (`<​class>:h`/`<​class>:s`) match between `record` and `readCounts`, and that memo hold times differ for failed versus successful reads as coded.
- When changing the canary files, check that plane ports throw on unusable answers (so the plane is marked unavailable rather than regressed), that `compareCanary` still slices answers to `k`, and that `parseGoldenSet` limits and the anda surface requirement are not loosened.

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
