<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/52)","sourcesHash":"0a9f13a8c67f25da1896a1c09b9abc4a06b8d6f8108e2b98ccbb3bf84d2b6a2b","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (30/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into a graph and provides graph queries, search, frontier maintenance, health folding, guard evaluation, firehose ingest, and hotstate caching over that projection.

## Interface

- `packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, the projected node/edge/delta/store types, and `__loopProjectionWork`/`__resetLoopProjectionWork`. `applyLoopGraphDelta` calls the injected store's `registerGraph` and optional `insertGraphEdge`.
- `packages/mcp-server/src/loop-event.ts` consumers in this set use `parseLoopTransition`, `LOOP_PHASES`, and `LOOP_TRANSITION_SCHEMA_VERSION`; `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition` and `GSD_FEED_ACTOR`, delegating validation to `parseLoopTransition`.
- `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`. All take an injected `LoopGraphDeps` (`projectLoopTransitions`, `frontier`, `graphHealth`, optional `frontierCache`) plus a graph, events, and `nowMs`.
- `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`, returning `upsertNode`, `removeNode`, `setState`, and `frontier(nowMs?)`.
- `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`. `packages/mcp-server/src/loop-graph-search-wire.ts` exports `isLoopGraphSearchEnabled` and `searchGraphGated`; `packages/mcp-server/src/loop-graph-search-handler.ts` exports `graphSearchHandler`, which validates flat input and calls `searchGraphGated`.
- `packages/mcp-server/src/loop-firehose.ts` exports `FIREHOSE_TTL_HINT`, `LOOP_FIREHOSE_KINDS`, `safeFirehoseName`, `firehoseRecords`, `firehoseRefusedCount`, and `ingestFirehose`. `packages/mcp-server/src/loop-firehose-ingest.ts` exports `loopFirehoseEnabled` and `ingestSpanLog`. Both ingest functions call the injected client's `recordMetricSamples(rows, FIREHOSE_TTL_HINT)`.
- `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `InvalidTransitionError`, `assertTransition`, `forbiddenEdges`, `GUARD_NAMES`, `GUARD_REGISTRY_VERSION`, and `evaluateGuard`.
- `packages/mcp-server/src/loop-health.ts` exports `LOOP_HEALTH_DEFAULTS`, `HALT_ADVISED_ACTION`, `usageSampleOf`, `policyFrom`, `foldLoopHealth`, `judge`, `haltSignature`, `rollupEstate`, and `loopHealthFromEnv`.
- `packages/mcp-server/src/loop-hotstate.ts` exports the cache-key builders, `cacheFrontier`, `frontierInvalidator`, `onLoopTransition`, `readFrontierCache`, gate/presence hint accessors, `invalidateSteeringDirectives`, and `readSteeringDirectives` over the injected `CacheLike` and `SteeringDirectiveSource`.

## Contracts

- Projection is deterministic and sorted; re-projecting the same transition over a returned delta does not append a duplicate history entry, keyed by seq, wall time, states, correlation id, inferred flag, and idempotency key in `packages/mcp-server/src/loop-graph.ts`. `depends` edges come only from `prior`; `loopback` self-edges are recomputed from history.
- `firehoseRecords` returns `[]` when the transition has no non-empty `correlation_id`. Ingest functions refuse records with a missing/empty `correlationId`, count non-metric or non-span/log records as `unsupported` respectively, skip the client call when no rows remain, and add summed client `drops` into both `dropped` and `refused`.
- `ingestSpanLog` returns `{applied: false, ...zeros}` without calling the client when disabled. Span value is the finite `duration_ms` label or `1`; log value is `1`.
- In `packages/mcp-server/src/loop-frontier-incr.ts`, missing dependency targets do not block, adjacency is retained across `removeNode`, `setState` on an unknown id or with an unchanged state is a no-op with `ops: 0`, and `frontier()` builds fresh sorted arrays on each call. Inputs are copied via `copyNode`.
- Search in `packages/mcp-server/src/loop-graph-search.ts` only traverses ids present in `nodes`; unknown roots return `[]`, unknown path endpoints return `null`, and `searchNodes` echoes non-finite numeric filters as `null` (not applied). `graphSearchHandler` and `searchGraphGated` catch errors and return only the error class name.
- `evaluateGuard` requires a non-empty evidence ref, a lease expiring strictly after `nowMs`, or `anchorVerified === true`; missing inputs yield `satisfied: false`. `assertTransition` throws `InvalidTransitionError` with a copied allowed list.
- `foldLoopHealth` sorts by `seq`; `judge` checks exhausted, then churning, then converged, then stalled, else progressing. Policy values below `1` or non-finite fall back to `LOOP_HEALTH_DEFAULTS`.
- Hotstate writers throw `RangeError` on non-positive/non-finite `ttlMs`; `readFrontierCache` throws on invalid `maxStaleMs` and returns a stale miss for absent or malformed entries. `readSteeringDirectives` falls back to `source.loadDirectives` on cache or generation-probe failure, but a `loadDirectives` failure propagates.

## Connections

- Imports shown: `packages/mcp-server/src/env-flag.ts` (`envFlag`), `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/metrics-history.ts` and `packages/mcp-server/src/greptime.ts` (types only), `packages/graph/src/frontier.ts` (`TERMINAL_STATES`, `Frontier`, `FrontierGraph`), `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/loop-truth.ts`, `packages/mcp-server/src/loop-graph-search.ts`, `packages/mcp-server/src/loop-phase-states.ts`, `packages/mcp-server/src/planning/telemetry.ts` (type), `packages/mcp-server/src/corpus/validate.ts` (`isRecord`), `packages/mcp-server/src/types.ts` (`isGuestSurface`), and `@​substrate/observability` (`extractUsage`).

## Review notes

- Check any change to correlation-id refusal, `drops` accounting, or the `applied: false` early return in the two ingest files against all record kinds, including empty input.
- Check projection changes against the WeakMap prior cache in `packages/mcp-server/src/loop-graph.ts`: cached drafts must not be mutated, and loopback counts for untouched nodes must stay valid.
- Check frontier changes against terminal-flip propagation to direct dependents only, self-edge handling in `upsertNode`, and retained adjacency after `removeNode`.
- Check drift changes in `packages/mcp-server/src/loop-graph-query.ts` for the clamped declared watermark and the prefix fallback when projected states disagree.
- Check flag-gated paths (`SUBSTRATE_LOOP_FIREHOSE`, `SUBSTRATE_LOOP_GRAPHSEARCH`, `SUBSTRATE_LOOP_CACHE`) for behaviour when the flag is off or `frontierCache` is absent, and steering reads for the cache-off and probe-failure fallbacks.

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

- `packages/mcp-server/src/loop-firehose-ingest.ts`
- `packages/mcp-server/src/loop-firehose.ts`
- `packages/mcp-server/src/loop-frontier-incr.ts`
- `packages/mcp-server/src/loop-graph-query.ts`
- `packages/mcp-server/src/loop-graph-search-handler.ts`
- `packages/mcp-server/src/loop-graph-search-wire.ts`
- `packages/mcp-server/src/loop-graph-search.ts`
- `packages/mcp-server/src/loop-graph.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/loop-guard-registry.ts`
- `packages/mcp-server/src/loop-health.ts`
- `packages/mcp-server/src/loop-hotstate.ts`
