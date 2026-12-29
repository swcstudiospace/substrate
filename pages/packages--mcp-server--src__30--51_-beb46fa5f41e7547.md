<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/51)","sourcesHash":"07eee060da3b6ec5b3ae12b114781ac608e619091ce1a57fce15ac31fba339f5","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (30/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into graph, health, search, and telemetry views, with gated ingest and cache hints around them.

## Interface

- `packages/mcp-server/src/loop-graph.ts`: `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, `__loopProjectionWork`, `__resetLoopProjectionWork`, and types `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphDelta`, `LoopGraphPrior`, `LoopGraphStore`. `projectLoopTransitions` is called through injected `deps.projectLoopTransitions` in `packages/mcp-server/src/loop-graph-query.ts`.
- `packages/mcp-server/src/loop-graph-query.ts`: `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, `graphSearch`, plus `LoopGraphDeps`, `DriftSection`, and related reply types. No caller is shown except via that injected `deps` object.
- `packages/mcp-server/src/loop-frontier-incr.ts`: `createIncrementalFrontier` returning `IncrementalFrontier` (`upsertNode`, `removeNode`, `setState`, `frontier`), with `IncrementalFrontierResult` and `IncrementalFrontierOptions`.
- `packages/mcp-server/src/loop-graph-search.ts`: `blastRadius`, `shortestPath`, `searchNodes`, `extractSubgraph`, and types `GraphSearchNode`, `GraphSearchEdge`, `BlastRadiusDirection`, `GraphSearchFilters`, `SearchNodesResult`, `SubgraphResult`.
- `packages/mcp-server/src/loop-graph-search-wire.ts`: `isLoopGraphSearchEnabled`, `searchGraphGated`, and its own `GraphSearchQuery`; `packages/mcp-server/src/loop-graph-search-handler.ts`: `graphSearchHandler`, which validates input then calls `searchGraphGated`.
- `packages/mcp-server/src/loop-firehose.ts`: `FIREHOSE_TTL_HINT`, `LOOP_FIREHOSE_KINDS`, `safeFirehoseName`, `firehoseRecords`, `firehoseRefusedCount`, `ingestFirehose`, `GreptimeClientLike`, `LoopFirehoseRecord`; `packages/mcp-server/src/loop-firehose-ingest.ts`: `loopFirehoseEnabled`, `ingestSpanLog`, `SpanLogIngestResult`, which also calls `client.recordMetricSamples`.
- `packages/mcp-server/src/loop-gsd-feed.ts`: `gsdToLoopTransition`, `GSD_FEED_ACTOR`, `GsdTransitionRecord`, `GsdToLoopTransitionResult`; `packages/mcp-server/src/loop-guard-registry.ts`: `GUARD_REGISTRY`, `assertTransition`, `forbiddenEdges`, `evaluateGuard`, `InvalidTransitionError`, `GUARD_NAMES`, `GUARD_REGISTRY_VERSION`; `packages/mcp-server/src/loop-health.ts`: `usageSampleOf`, `policyFrom`, `foldLoopHealth`, `judge`, `haltSignature`, `rollupEstate`, `loopHealthFromEnv`, `LOOP_HEALTH_DEFAULTS`, `HALT_ADVISED_ACTION`; `packages/mcp-server/src/loop-hotstate.ts`: `cacheFrontier`, `readFrontierCache`, `frontierInvalidator`, `onLoopTransition`, `setGatePending`/`readGatePending`, `setPresence`/`readPresence`/`refreshPresence`, `readSteeringDirectives`, `invalidateSteeringDirectives`, and key builders `frontierCacheKey`, `gatePendingKey`, `presenceKey`, `steeringCacheKey`.

## Contracts

- Firehose: records with missing or empty `correlationId` are counted `refused` and skipped in both ingest functions; `ingestFirehose` counts non-`metric` records as `unsupported`, while `ingestSpanLog` counts non-span/log records as `unsupported`. Client `drops` are summed into both `dropped` and `refused`. With the firehose flag off, `ingestSpanLog` returns `applied: false` without calling the client; with no rows it still returns `applied: true` without calling it.
- `firehoseRecords` returns `[]` when `correlation_id` is absent or empty, and `firehoseRefusedCount` returns 2 or 3 in that case. Span value defaults to 1 when `duration_ms` is not finite; metric value defaults to 1 likewise. `safeFirehoseName` returns the fallback unless the name matches `/^[a-z0-9][a-z0-9._-]{0,63}$/` and contains none of the listed credential markers.
- Projection: `projectLoopTransitions` sorts events, dedupes history entries by a composite key, recomputes loopback counts rather than incrementing a prior count, preserves only prior `depends` edges, and derives node type from prior type, then id prefix, then phase. `applyLoopGraphDelta` omits `edges` when a graph has no `depends` edges and calls `insertGraphEdge` only if that hook exists.
- Drift: `computeDrift` clamps a declared watermark to `[0, fsmSeq]`, and when projected states disagree with the folded FSM states it replaces the watermark with the longest matching prefix; `stale` is true on disagreement or a trailing watermark.
- Search: `blastRadius` returns `[]` for an unknown root, `shortestPath` returns `null` for unknown endpoints or no path and `[fromId]` when `fromId === toId`; both ignore edges touching unknown nodes. `searchGraphGated` returns `{ searched: false }` when its flag is off and converts a thrown search into `{ searched: false, error }` using only the error name. `graphSearchHandler` never throws; invalid kind, root, direction, or `from`/`to` yields `{ ok: false, error }`.
- Guards and health: `assertTransition` throws `InvalidTransitionError` with copied `expected` when `isValidTransition` is false; `evaluateGuard` returns `satisfied: false` when its required input is missing. `judge` orders verdicts `exhausted`, then `churning`, then `converged`, then `stalled`, else `progressing`; `empty` only when there are no nodes.
- Hotstate: `ttlSecondsFor` throws `RangeError` on non-positive or non-finite `ttlMs`, and `readFrontierCache` throws `RangeError` on negative or non-finite `maxStaleMs`. Unparseable or shape-invalid cache entries read as misses. `readSteeringDirectives` falls back to `source.loadDirectives` on cache or generation-probe failure, but a failure of `loadDirectives` itself propagates; `graphFrontier`'s cached path similarly falls back to the truth frontier on cache read/write errors.

## Connections

- `packages/mcp-server/src/loop-graph-query.ts` depends on `envFlag`, `parseLoopTransition`/`LOOP_PHASES`, `cacheFrontier`/`readFrontierCache`, `resolveFrontier`, and `blastRadius`/`extractSubgraph`/`searchNodes`; it receives `projectLoopTransitions`, `frontier`, and `graphHealth` through `LoopGraphDeps` rather than importing them.
- `packages/mcp-server/src/loop-frontier-incr.ts` imports `TERMINAL_STATES`, `FrontierGraph`, `BlockedNode`, and `NodeId` from `packages/graph/src/frontier.ts` and node types from `packages/mcp-server/src/loop-graph.ts`.
- `packages/mcp-server/src/loop-firehose-ingest.ts` and `packages/mcp-server/src/loop-firehose.ts` both write through `GreptimeClientLike.recordMetricSamples` with `FIREHOSE_TTL_HINT`, and both read the flag via `envFlag`.
- `packages/mcp-server/src/loop-gsd-feed.ts` builds a raw event and validates it through `parseLoopTransition`; `packages/mcp-server/src/loop-guard-registry.ts` re-exports `PHASE_TRANSITIONS` as `GUARD_REGISTRY` by reference; `packages/mcp-server/src/loop-health.ts` uses `extractUsage` and `isGuestSurface` and excludes guest surfaces in `usageSampleOf`.

## Review notes

- Check both `GraphSearchQuery` types and both `LoopGraphDelta` types when changing shapes: the names collide across `packages/mcp-server/src/loop-graph-search-wire.ts`, `packages/mcp-server/src/loop-graph-query.ts`, and `packages/mcp-server/src/loop-graph.ts` with different fields.
- Check flag parsing stays through `envFlag` for `SUBSTRATE_LOOP_FIREHOSE`, `SUBSTRATE_LOOP_CACHE`, `SUBSTRATE_LOOP_GRAPHSEARCH`, and `SUBSTRATE_LOOP_HEALTH`, since each wrapper defaults off on any other value.
- Check any change to record routing keeps span, log, and metric handling split exactly as the two ingest functions split it, and keeps `drops` added into `refused`.
- Check `projectLoopTransitions` caching: prior objects and returned deltas are registered in a `WeakMap`, and drafts are cloned before mutation, so a change must preserve that the cached prior and previously returned deltas are not mutated.
- Check `toFrontierGraph` edge flipping for `blocks` and its mapping of other kinds to `depends`, since frontier classification depends on that direction.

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
