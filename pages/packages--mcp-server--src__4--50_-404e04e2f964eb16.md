<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/50)","sourcesHash":"3cd73dd953a484e68f3d125e89c06f3653201e719ce298edc0c01443edcb86b3","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts","packages/mcp-server/src/canary-golden-ports.ts"]} -->
# packages/mcp-server/src (4/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module composes session briefs, provides the Dragonfly read-through cache, and adapts recall planes for golden-set canaries in `packages/mcp-server/src`.

## Interface

`packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, which build the brief text and structured sections from `BriefRequest`, `BriefSources`, and `BriefOptions`; `composeBrief` renders the sections via `renderFullBrief`. It also exports section helpers (`freshnessHeaderLines`, `readDocsSnapshot`, `formatDocsSnapshot`, `readAndaSnapshot`, `formatAndaSnapshot`, `validateWarehouseSnapshot`, `readWarehouseSnapshot`, `formatWarehouseSnapshot`, `dragonflyGateLines`, `realmSocketLines`, `hindsightBankLines`), limits (`MAX_BRIEF_NODES`, `MAX_NODE_LABEL_CHARS`, `MAX_DOCS_SNAPSHOT_LINES`, `MAX_ANDA_SNAPSHOT_LINES`, `WAREHOUSE_BRIEF_CAP_MS`, `DEFAULT_RECENT_WINDOW_DAYS`), `toDate`, `recentActionsSql`, `BRIEF_SOURCES`, and trace helpers (`mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace`, `BRIEF_TRACE_HEADER`, `BRIEF_TRACE_PAST_HEADER`, `MAX_BRIEF_TRACE_PAST`, `BRIEF_TRACE_ID_RE`).

`packages/mcp-server/src/cache.ts` exports `ReadThroughCache` with `getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `scanKeys`, `unlinkKeys`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `health`, `classCounters`, and `gateAllows`, plus `createReadThroughCache`, `bunRedis`, key builders (`cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`), `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, TTL and timeout constants, and generation-key constants.

`packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` (`capFor`, `record`), `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, `CACHE_ADAPTIVE_CLASSES`, `ADAPTIVE_TTL_BOUNDS`, telemetry scripts, and deadline/observation constants. `packages/mcp-server/src/canary-golden-ports.ts` exports `unavailablePlanePort`, `andaPlanePort`, `hindsightPlanePort`, `lightragPlanePort`, `runGoldenCanary`, `CANARY_INTERVAL_MS`, and `CANARY_PLANE_DEADLINE_MS`.

## Contracts

In `packages/mcp-server/src/brief.ts`, the four reads start together, race one `sharedDeadline`, and fail open to fallbacks; failures are collected and reported through `noteReadFailed` after settling, and `noteRefreshAt` receives `earliestRefreshAt` over lease and memory deadlines. Absent optional readers add no section; present readers are shape-checked, capped, or timed out (`boundedRecall`, `capAndaRecall`, `readWarehouseSnapshot`), and malformed values render as `unknown` or omit the section depending on the reader. Node output is bounded by `MAX_BRIEF_NODES` and `MAX_NODE_LABEL_CHARS`; decisions and warnings are sliced to four each.

In `packages/mcp-server/src/cache.ts`, a disabled, gated, stale-generation, malformed, or erroring cache path bypasses to `load()` in `getOrLoad`; identical concurrent misses share one flight, waiters may use their own deadline, and degraded non-storable answers are not persisted. Entries are JSON envelopes validated by `shapeOk` and `parseEnvelope`; adaptive entries carry `exp` and are not served at or past it. Generation bumps mark failed generations stale until a later bump succeeds. `packages/mcp-server/src/cache-adaptive.ts` clamps counts and TTLs to class bounds, keeps the default below `ADAPTIVE_MIN_OBSERVATIONS`, and memoizes learned or failed reads for fixed intervals.

In `packages/mcp-server/src/canary-golden-ports.ts`, plane adapters throw on unconfigured or failed recalls; `runGoldenCanary` returns `skipped` when disabled or when no usable golden set loads, and ignores `onParity` failures.

## Connections

`packages/mcp-server/src/brief.ts` depends on `brief-profile.ts`, `cache.ts` (`earliestRefreshAt`), `deadline.ts`, `drift-snapshot.ts`, `recall-snapshot.ts`, `memory-contradiction.ts`, `anda/formation.ts`, `anda/port.ts`, `event.ts`, `sql-literal.ts`, `index-row-mappers.ts`, `lease.ts`, and the `IndexStore` and `GreptimeClient` interfaces. `packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability`, `cache-adaptive.ts`, `fabric/dragonfly-readiness.ts`, `redact.ts`, `recall-snapshot.ts`, and `docs-notice.ts`; `CacheAdaptive` calls back through `ReadThroughCache.script`. `packages/mcp-server/src/canary-golden-ports.ts` depends on `anda/port.ts`, `canary-golden.ts`, `canary-parity.ts`, `canary-golden-set.ts`, `planes/hindsight.ts`, and `types.ts`.

## Review notes

Check that any new brief reader is optional, shape-checked, deadline-bounded, and omitted or `unknown` on failure rather than throwing into `composeBriefSections`. Check that new cache classes update `CACHE_TTL`, `CACHE_CLASSES`, `shapeOk`, and `parseEnvelope` together, and that generation, forget-mark, gate, and SWR bypasses still reach the durable load. Check adaptive changes against the bounds, minimum observations, and memo intervals in `packages/mcp-server/src/cache-adaptive.ts`. Check canary adapters preserve ordering, deduplication, slicing to `k`, and throw-on-unavailable behaviour expected by `runCanary`.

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
