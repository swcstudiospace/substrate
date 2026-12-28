<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/49)","sourcesHash":"d944a1be6700020bcbc84da973520f097ce93a2c8ed5e36d2a85efde00bffc0a","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts","packages/mcp-server/src/canary-golden-set.ts","packages/mcp-server/src/canary-golden.ts"]} -->
# packages/mcp-server/src (4/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` composes session briefs, provides a Dragonfly read-through cache with adaptive TTLs, and runs golden-set canary checks across recall planes.

## Interface

`packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, which build `BriefSection[]` from a `BriefRequest`, `BriefSources`, and `BriefOptions`; `composeBrief` renders the sections via `renderFullBrief`. It also exports bounded snapshot helpers — `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `freshnessHeaderLines`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines` — plus `toDate`, `recentActionsSql`, and trace helpers `mintBriefTraceId`, `isBriefTraceId`, and `chainBriefTrace` with `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, and `BRIEF_TRACE_ID_RE`.

`packages/mcp-server/src/cache.ts` exports `ReadThroughCache` with `getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `scanKeys`, `unlinkKeys`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `health`, `gateAllows`, and `redisClient`; plus `createReadThroughCache`, `bunRedis`, key builders `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `classOf`, `canonical`, `earliestRefreshAt`, `decodeEmbeddingBytes`, `forgetMarkTtlS`, and constants including `CACHE_PREFIX`, `CACHE_TTL`, `CACHE_CLASSES`, and generation keys.

`packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` (`capFor`, `record`), `adaptiveTtlS`, `settleWithinMs`, `countOf`, `isAdaptiveClass`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, and deadline/count constants. `ReadThroughCache` constructs it only when `adaptiveTtl === true` and the cache is enabled.

`packages/mcp-server/src/canary-golden.ts` exports `runCanary`, `compareCanary`, `parseCanaryGoldenFlag`, `startCanaryTimer`, `RECALL_ALERT_SUBJECT`, and `CANARY_TOP_K`. `packages/mcp-server/src/canary-golden-set.ts` exports `parseGoldenSet` and `loadGoldenSet`. `packages/mcp-server/src/canary-golden-ports.ts` exports `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `unavailablePlanePort`, and `runGoldenCanary`, which calls `runCanary` after loading the set.

## Contracts

In `brief.ts`, the four reads start together, race one `sharedDeadline`, and each failure is recorded in `failed` and replaced by a fallback (`null` or `[]`); `noteReadFailed` runs per failed source in `BRIEF_SOURCES` order and `noteRefreshAt` receives `earliestRefreshAt(deadlines)`. Node listing is capped at `MAX_BRIEF_NODES` with an unlisted count, labels are truncated to `MAX_NODE_LABEL_CHARS` on code-point boundaries, and decisions/warnings are each limited to four entries. Optional readers are shape-checked: non-object, missing, or wrongly typed fields yield `null` or `[]`, unknown values render as `unknown`, and capped reads (`boundedRecall`, `capAndaRecall`, `readWarehouseSnapshot`) resolve to `null` on timeout or rejection. `chainBriefTrace` keeps only ids matching `BRIEF_TRACE_ID_RE`, de-duplicates, and trims to `MAX_BRIEF_TRACE_PAST`.

In `cache.ts`, `getOrLoad` bypasses to `load()` when disabled, gate-blocked, or when a generation is in `staleGenerations`; malformed envelopes count `error` plus `bypass` and are replaced by the load. Values are stored as JSON `{v}` envelopes (with `exp` for adaptive classes) only when `shapeOk` passes and `cacheTtl` is non-null. Identical concurrent misses share one flight via `loadShared`; a non-storable owner result makes waiters load independently. A failed `bump` adds the key to `staleGenerations`; `snapshotSurvivesForget` returns `false` for unparseable timestamps, a stale forget mark, or a failed read.

In `cache-adaptive.ts`, `adaptiveTtlS` returns the clamped default below `ADAPTIVE_MIN_OBSERVATIONS` and otherwise interpolates between bounds, always clamped to `ADAPTIVE_TTL_BOUNDS`; counts are sanitized to `[0, MAX_TELEMETRY_COUNT]`. `capFor` memoizes for `ADAPTIVE_REFRESH_MS`, or `ADAPTIVE_FAILED_MEMO_MS` after a failed read, and `settleWithinMs` resolves `{ok: false}` on rejection or timeout.

In the canary files, a plane that throws, returns non-string ids, or misses its deadline becomes `unavailable` and produces no regressions in `compareCanary`; an alert is published only when regressions exist. `parseGoldenSet` rejects oversized row/id counts, empty queries, unknown planes or intents, and anda expectations without a surface; `loadGoldenSet` returns `null` for missing, non-file, oversized, or unparseable files. `runGoldenCanary` returns `skipped` when disabled or when no set loads, and swallows `onParity` failures.

## Connections

`brief.ts` depends on `./anda/formation.ts`, `./anda/port.ts`, `./brief-profile.ts`, `./cache.ts`, `./deadline.ts`, `./drift-snapshot.ts`, `./event.ts`, `./greptime.ts`, `./index-store.ts`, `./lease.ts`, `./memory-contradiction.ts`, `./recall-snapshot.ts`, and `./types.ts`, calling `IndexStore.getGraph`/`getGraphForBrief`/`openGraphs`/`memoryForBrief` and `GreptimeClient.sql`. `cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` (`callPlane`, `BreakerOpenError`), `./cache-adaptive.ts`, `./config.ts`, `./fabric/dragonfly-readiness.ts`, `./redact.ts`, and `./recall-snapshot.ts`. `canary-golden.ts` depends on `./docs-freshness.ts`, `./env-flag.ts`, `./anda/reliability.ts`, `./brief-recall-intent.ts`, `./canary-parity.ts`, and `./planes/nats.ts`; the ports and set files depend on the anda, hindsight, and lightrag type surfaces.

## Review notes

Check that new brief sections preserve the fail-open fallbacks, shared-deadline accounting, `failed`/`noteReadFailed` ordering, and caps, and that any new `BriefSectionId` is handled by `brief-profile.ts` rendering. In `cache.ts`, keep `shapeOk` and `parseEnvelope` in agreement per class, keep generation keys consistent between writers and `getOrLoad` callers, and preserve single-flight, stale-while-revalidate, and refresh-per-key limits. In `cache-adaptive.ts`, verify bound clamping and memo hold times. In the canary files, verify plane-unavailable handling stays regression-free, golden-set limits are enforced before use, and alert dedupe uses the run id.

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
