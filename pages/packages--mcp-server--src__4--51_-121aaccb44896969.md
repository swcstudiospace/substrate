<!-- openwiki:v1 {"module":"packages/mcp-server/src (4/51)","sourcesHash":"6fa027bf2ab15d216178903cf9121b4f8dfce1b1290ac258eb4e420ac5be74ee","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/brief.ts","packages/mcp-server/src/cache-adaptive.ts","packages/mcp-server/src/cache.ts"]} -->
# packages/mcp-server/src (4/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase composes the per-session substrate brief from index, ledger, and memory sources, and provides the Dragonfly read-through cache and adaptive TTL learning that serve it.

## Interface

`packages/mcp-server/src/brief.ts` exports `composeBrief` and `composeBriefSections`, which build `BriefSection[]` from a `BriefRequest`, `BriefSources`, and optional `BriefOptions` callbacks; `composeBrief` renders them via `renderFullBrief`. It also exports snapshot helpers `freshnessHeaderLines`, `readDocsSnapshot`/`formatDocsSnapshot`, `readAndaSnapshot`/`formatAndaSnapshot`, `validateWarehouseSnapshot`/`readWarehouseSnapshot`/`formatWarehouseSnapshot`, `dragonflyGateLines`, `dataPlaneLines`, `realmSocketLines`, `hindsightBankLines`, plus `toDate`, `recentActionsSql`, and trace-chain helpers `mintBriefTraceId`, `isBriefTraceId`, `chainBriefTrace` with `BRIEF_SOURCES`, `MAX_BRIEF_NODES`, `MAX_NODE_LABEL_CHARS`, `DEFAULT_RECENT_WINDOW_DAYS`, `WAREHOUSE_BRIEF_CAP_MS`, and related types and constants.

`packages/mcp-server/src/cache.ts` exports `ReadThroughCache` with `getOrLoad`, `peek`, `peekQuiet`, `peekMany`, `put`, `putEntry`, `getShared`, `putShared`, `claimShared`, `script`, `scanKeys`, `unlinkKeys`, `bump`, `readForgetMark`, `markForget`, `snapshotSurvivesForget`, `health`, `classCounters`, `gateAllows`, and `epoch`, plus `bunRedis`, `createReadThroughCache`, key builders `cacheKey`, `snapshotKey`, `digestKey`, `warehouseCacheKey`, `graphGenerationKey`, `canonical`, `classOf`, `earliestRefreshAt`, `forgetMarkTtlS`, `decodeEmbeddingBytes`, and TTL, timeout, generation-key, and class constants.

`packages/mcp-server/src/cache-adaptive.ts` exports `CacheAdaptive` with `capFor` and `record`, `adaptiveTtlS`, `countOf`, `settleWithinMs`, `isAdaptiveClass`, telemetry scripts, bounds in `ADAPTIVE_TTL_BOUNDS`, and `CACHE_ADAPTIVE_CLASSES`. `ReadThroughCache` constructs it and calls `capFor` on writes and `record` on hits and stale serves.

## Contracts

In `packages/mcp-server/src/brief.ts`, the four reads in `BRIEF_SOURCES` start together, race one `sharedDeadline`, and each failure is recorded in a `failed` set and reported through `noteReadFailed` in `BRIEF_SOURCES` order after settling; failed reads substitute fallbacks such as `null` or `[]`. Optional section readers are shape-checked: throwing or malformed freshness, docs, Anda, warehouse, dragonfly-gate, realm, and hindsight inputs produce `unknown` lines, empty line lists, or omitted sections as coded per helper. Caps are enforced in code, including `MAX_BRIEF_NODES` slicing with an unlisted count, `MAX_NODE_LABEL_CHARS` truncation on code-point boundaries, four decisions, four warnings, four other graphs, and `RECENT_ACTION_LIMIT` in `recentActionsSql`. Recall, Anda recall, and warehouse reads use separate caps (`BRIEF_RECALL_CAP_MS`, `WAREHOUSE_BRIEF_CAP_MS`) and are replaced by partial or null results at the cap. Trace inputs are filtered by `BRIEF_TRACE_ID_RE`, de-duplicated, and truncated to `MAX_BRIEF_TRACE_PAST`.

In `packages/mcp-server/src/cache.ts`, values are stored as JSON envelopes `{ v }`, optionally with `exp`; `parseEnvelope` rejects missing `v`, expired adaptive entries, and values failing `shapeOk` for their class. Generation strings are read before key construction and embedded in `cacheKey`; a generation present in `staleGenerations` bypasses to `load`. Concurrent misses for one key coalesce through `inflight`, bounded by `MAX_INFLIGHT` and `FLIGHT_MAX_AGE_MS`; non-storable values are returned but not persisted. Commands race `commandTimeoutMs` in `attempt`, and `bunRedis` additionally enforces connect and command deadlines inside the plane gate, discards the client on command failure, and applies `CACHE_CONNECT_COOLDOWN_MS` after failed connects.

In `packages/mcp-server/src/cache-adaptive.ts`, counts are sanitized to `[0, MAX_TELEMETRY_COUNT]`; below `ADAPTIVE_MIN_OBSERVATIONS` the default TTL is used, otherwise `adaptiveTtlS` interpolates linearly between class bounds and clamps the result. Telemetry reads and writes race 250 ms deadlines, successful caps are memoized for `ADAPTIVE_REFRESH_MS`, and failed reads for `ADAPTIVE_FAILED_MEMO_MS`.

## Connections

`packages/mcp-server/src/brief.ts` depends on `brief-profile.ts` for rendering and encoding caps, `deadline.ts`, `cache.ts` for `earliestRefreshAt`, `index-store.ts`, `greptime.ts`, `lease.ts` and `index-row-mappers.ts` for lease state, `memory-contradiction.ts`, `recall-snapshot.ts`, `drift-snapshot.ts`, `anda/formation.ts` and `anda/port.ts`, `event.ts`, and `sql-literal.ts`.

`packages/mcp-server/src/cache.ts` depends on Bun's `RedisClient`, `@​substrate/observability` plane gating, `config.ts`, `cache-adaptive.ts`, `fabric/dragonfly-readiness.ts`, `redact.ts`, `recall-snapshot.ts`, and `docs-notice.ts`. `packages/mcp-server/src/cache-adaptive.ts` depends only on the `CacheScriptPort` interface, which `ReadThroughCache.script` satisfies.

## Review notes

Check that new brief sections preserve fallback behaviour, section ordering, `noteReadFailed` and `noteRefreshAt` semantics, and size caps derived from `MAX_ENCODED_CHARS`. Check that any new cache class updates `CACHE_TTL`, `CACHE_CLASSES`, `shapeOk`, and `parseEnvelope` together, including legacy rehydration for `docs-search`. Check generation-key changes against all readers and writers of that key, and verify timeout, cooldown, breaker, single-flight, stale-while-revalidate, and adaptive-expiry paths still return the loader's value when Redis fails, times out, or returns malformed data.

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
