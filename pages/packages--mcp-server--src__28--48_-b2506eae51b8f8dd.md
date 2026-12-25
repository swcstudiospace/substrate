<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/48)","sourcesHash":"4543fa6252afa7b2f3103eae8c05d557ba06e418e521d92fa3c58cc833a45eba","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (28/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into a graph and provides frontier, search, health, guard, cache, and telemetry-ingest operations over that projection.

## Interface

- `packages/mcp-server/src/loop-graph.ts`: `projectLoopTransitions`, `deriveLoopNodeType`, and `applyLoopGraphDelta` produce and persist `LoopGraphDelta` values; `__loopProjectionWork` and `__resetLoopProjectionWork` expose projection counters.
- `packages/mcp-server/src/loop-graph-query.ts`: `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, and `computeDrift`, plus query handlers `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`. Its `LoopGraphDeps` are injected by the caller.
- `packages/mcp-server/src/loop-frontier-incr.ts`: `createIncrementalFrontier` returns `upsertNode`, `removeNode`, `setState`, and `frontier`.
- `packages/mcp-server/src/loop-graph-search.ts`: `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`. `packages/mcp-server/src/loop-graph-search-wire.ts` adds `isLoopGraphSearchEnabled` and `searchGraphGated`; `packages/mcp-server/src/loop-graph-search-handler.ts` adds `graphSearchHandler`.
- `packages/mcp-server/src/loop-firehose.ts`: `FIREHOSE_TTL_HINT`, `LOOP_FIREHOSE_KINDS`, `safeFirehoseName`, `firehoseRecords`, `firehoseRefusedCount`, and `ingestFirehose`. `packages/mcp-server/src/loop-firehose-ingest.ts` adds `loopFirehoseEnabled` and `ingestSpanLog`.
- `packages/mcp-server/src/loop-gsd-feed.ts`: `GSD_FEED_ACTOR` and `gsdToLoopTransition`.
- `packages/mcp-server/src/loop-guard-registry.ts`: `GUARD_REGISTRY`, `InvalidTransitionError`, `assertTransition`, `forbiddenEdges`, `GUARD_REGISTRY_VERSION`, `GUARD_NAMES`, and `evaluateGuard`.
- `packages/mcp-server/src/loop-health.ts`: `LOOP_HEALTH_DEFAULTS`, `HALT_ADVISED_ACTION`, `usageSampleOf`, `policyFrom`, `foldLoopHealth`, `haltSignature`, `rollupEstate`, and `loopHealthFromEnv`.
- `packages/mcp-server/src/loop-hotstate.ts`: key builders, `cacheFrontier`, `frontierInvalidator`, `onLoopTransition`, `readFrontierCache`, gate and presence hint helpers, `invalidateSteeringDirectives`, and `readSteeringDirectives`.

## Contracts

- `projectLoopTransitions` deduplicates history entries, preserves prior `depends` edges, derives self-loop `loopback` edges, sorts outputs, and uses latest history for node state and phase. `applyLoopGraphDelta` omits `edges` from the store plan when a graph has no `depends` edges.
- Missing or empty correlation IDs produce no records in `firehoseRecords` and increment `refused` in both ingest functions. `ingestFirehose` counts span and log records as `unsupported`; `ingestSpanLog` counts metric records as `unsupported`. Client `drops` are summed into both `dropped` and `refused`.
- `loopFirehoseEnabled` accepts only trimmed, case-insensitive `on`. When disabled, `ingestSpanLog` returns `applied: false` without calling the client. `isLoopGraphSearchEnabled` accepts `1`, `true`, `yes`, or `on`, case-insensitively.
- Incremental frontier classification uses terminal state and direct non-terminal dependencies. Missing dependency targets do not block until upserted; `setState` on an unknown ID is a no-op; each `frontier()` result reports `ops` from the most recent mutation.
- `blastRadius` returns `[]` for an unknown root; `shortestPath` returns `null` for unknown endpoints or no path. `graphSearchHandler` and `searchGraphGated` catch errors and return the error class name rather than rethrowing.
- `computeDrift` clamps a declared watermark to the FSM sequence, recomputes a prefix watermark on state disagreement, and sets `stale` when the watermark trails or states disagree.
- `assertTransition` throws `InvalidTransitionError` for edges absent from `GUARD_REGISTRY`. `evaluateGuard` requires non-empty evidence, a lease expiry strictly after `nowMs`, or `anchorVerified === true`, according to guard name.
- `foldLoopHealth` applies verdict precedence `exhausted`, `churning`, `converged`, `stalled`, then `progressing`; empty input yields `empty`.
- Hotstate JSON parse failures read as misses. Non-positive or non-finite TTLs throw `RangeError` through `ttlSecondsFor`; steering cache and generation failures fall back to `loadDirectives`, while a durable load failure propagates.

## Connections

- Graph and frontier code depends on `packages/graph/src/frontier.ts`, `packages/mcp-server/src/loop-event.ts`, and projected types from `packages/mcp-server/src/loop-graph.ts`.
- Query code depends on `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/loop-truth.ts`, and `packages/mcp-server/src/loop-graph-search.ts`.
- Firehose ingest depends on `GreptimeClientLike.recordMetricSamples`, `MetricSampleRow` from `packages/mcp-server/src/metrics-history.ts`, and `MetricWriteResult` from `packages/mcp-server/src/greptime.ts`.
- The GSD feed depends on `parseLoopTransition` and planning `TransitionRecord` types. Health depends on `extractUsage` from `@​substrate/observability` and `isGuestSurface` from `packages/mcp-server/src/types.ts`. Hotstate depends on an injected `CacheLike` and `SteeringDirectiveSource`.

## Review notes

- Check flag parsing separately for each feature; the accepted values differ.
- Check correlation-ID, unknown-node, empty-input, and client-drop counting in both ingest paths.
- Check projection idempotency, prior-edge preservation, loopback counts, and ordering after changes to history keys or phase ordering.
- Compare incremental frontier output against the full frontier for terminal flips, node removal and re-addition, missing dependencies, and self-edges.
- Check drift when declared watermarks exceed observed agreement, and check cache freshness, TTL conversion, corrupt entries, and steering generation changes.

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
