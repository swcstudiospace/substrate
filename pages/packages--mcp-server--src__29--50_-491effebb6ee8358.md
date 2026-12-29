<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/50)","sourcesHash":"07eee060da3b6ec5b3ae12b114781ac608e619091ce1a57fce15ac31fba339f5","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (29/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase projects loop transition events into a graph and provides frontier, search, health, guard, caching, and telemetry-ingest operations over that projection.

## Interface

`packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, and `deriveLoopNodeType`; `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`, returning `upsertNode`, `removeNode`, `setState`, and `frontier`. `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`; these receive sibling operations through injected `LoopGraphDeps`, and no external caller is shown in the given source. `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`; `packages/mcp-server/src/loop-graph-search-wire.ts` adds `isLoopGraphSearchEnabled` and `searchGraphGated`, called by `graphSearchHandler` in `packages/mcp-server/src/loop-graph-search-handler.ts`. `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition`; `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `assertTransition`, `forbiddenEdges`, and `evaluateGuard`. `packages/mcp-server/src/loop-health.ts` exports `usageSampleOf`, `policyFrom`, `foldLoopHealth`, `judge`, `haltSignature`, `rollupEstate`, and `loopHealthFromEnv`. `packages/mcp-server/src/loop-firehose.ts` exports `firehoseRecords`, `firehoseRefusedCount`, `safeFirehoseName`, and `ingestFirehose`; `packages/mcp-server/src/loop-firehose-ingest.ts` exports `loopFirehoseEnabled` and `ingestSpanLog`. `packages/mcp-server/src/loop-hotstate.ts` exports frontier, gate, presence, and steering cache helpers including `cacheFrontier`, `readFrontierCache`, `onLoopTransition`, and `readSteeringDirectives`.

## Contracts

`projectLoopTransitions` sorts events deterministically, deduplicates history entries by their constructed key, derives loopback counts from history, preserves prior `depends` edges, and returns sorted nodes and edges. Missing or empty correlation IDs produce no firehose records in `firehoseRecords` and cause individual records to be counted as refused by both ingest functions. `ingestFirehose` converts only `metric` records; `ingestSpanLog` converts only `span` and `log` records when enabled, otherwise returns `applied: false` without calling the client. Both sum client `drops` into `dropped` and also add that sum to `refused`. Incremental frontier classification considers only retained `depends` edges and existing nodes; unknown IDs are no-ops for `setState` and `removeNode`. Graph search returns `[]` or `null` for unknown endpoints rather than throwing, uses visited sets, and sorts results. `graphSearchHandler` and `searchGraphGated` catch errors and return failure objects containing an error name rather than the caught message. `evaluateGuard` treats missing evidence, lease times, or anchor confirmation as unsatisfied. Cache reads in `loop-hotstate.ts` treat missing or unparsable entries as misses, while non-positive or non-finite TTL values throw `RangeError` through `ttlSecondsFor`.

## Connections

The projection and query code depends on types and constants from `packages/mcp-server/src/loop-event.ts`, frontier types and `TERMINAL_STATES` from `packages/graph/src/frontier.ts`, and graph-search helpers within the module. Firehose code depends on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/metrics-history.ts`, and the `recordMetricSamples` shape defined in `packages/mcp-server/src/loop-firehose.ts`. `packages/mcp-server/src/loop-gsd-feed.ts` converts records typed by `packages/mcp-server/src/planning/telemetry.ts` through `parseLoopTransition`. `packages/mcp-server/src/loop-health.ts` uses `extractUsage` from `@​substrate/observability` and surface checks from `packages/mcp-server/src/types.ts`. `packages/mcp-server/src/loop-hotstate.ts` depends on an injected `CacheLike` and, for steering, an injected read-only `SteeringDirectiveSource`.

## Review notes

Check deterministic ordering and idempotent reprojection when history, provenance, or loopback logic changes. Verify that missing-node edges, terminal-state transitions, and self-edges keep incremental results aligned with the full frontier classification. Check drift calculations against ordered events, declared watermarks, and projected-state mismatches. Confirm search direction, `blocks`-edge reversal, filter boundary comparisons, and unknown-ID behaviour. For gated or cached paths, verify flag-off behaviour, stale-hint handling, fallback after cache errors, and preservation of the truth result. For ingest, verify label construction, finite-number defaults, TTL arguments, unsupported-kind counting, and that client drops remain visible in returned counts.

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
