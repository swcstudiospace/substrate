<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/50)","sourcesHash":"0c883639fafc21b2d8c630f95235ec5113781dda115c841aeffab32d3065e824","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (29/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into graph, health, search, frontier, and telemetry views, with gated cache and Greptime ingest adapters.

## Interface

- `packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, projection work counters, and types including `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphDelta`, `LoopGraphPrior`, and `LoopGraphStore`. `applyLoopGraphDelta` calls `store.registerGraph` and optionally `store.insertGraphEdge`.
- `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`. All take injected `LoopGraphDeps`; no caller binding is shown in the given source.
- `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`, returning `upsertNode`, `removeNode`, `setState`, and `frontier`.
- `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`. `packages/mcp-server/src/loop-graph-search-wire.ts` exports `searchGraphGated` and `isLoopGraphSearchEnabled`; `packages/mcp-server/src/loop-graph-search-handler.ts` exports `graphSearchHandler`, which delegates to `searchGraphGated`.
- `packages/mcp-server/src/loop-firehose.ts` exports `firehoseRecords`, `firehoseRefusedCount`, `ingestFirehose`, `safeFirehoseName`, `FIREHOSE_TTL_HINT`, and `GreptimeClientLike`. `packages/mcp-server/src/loop-firehose-ingest.ts` exports `ingestSpanLog` and `loopFirehoseEnabled`; both ingest functions call `client.recordMetricSamples`.
- `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition`; `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `assertTransition`, `forbiddenEdges`, and `evaluateGuard`; `packages/mcp-server/src/loop-health.ts` exports `foldLoopHealth`, `rollupEstate`, `policyFrom`, `usageSampleOf`, `haltSignature`, and `loopHealthFromEnv`.
- `packages/mcp-server/src/loop-hotstate.ts` exports frontier, gate, presence, and steering cache helpers including `cacheFrontier`, `readFrontierCache`, `onLoopTransition`, and `readSteeringDirectives`.

## Contracts

- Missing or empty correlation IDs are refused and counted in `packages/mcp-server/src/loop-firehose.ts` and `packages/mcp-server/src/loop-firehose-ingest.ts`; client `drops` are summed into both `dropped` and `refused`. `ingestFirehose` counts span/log records as unsupported; `ingestSpanLog` counts metric records as unsupported and, when disabled, returns `applied: false` without calling the client.
- `firehoseRecords` returns no records without a correlation ID; `safeFirehoseName` accepts only its slug pattern without listed secret markers, otherwise using the fallback. Log levels outside `debug|info|warn|error` become `info`.
- `packages/mcp-server/src/loop-graph.ts` deduplicates history by seq, timestamp, states, correlation ID, inferred flag, and idempotency key; outputs are sorted, prior `depends` edges are preserved and normalized, and loopback counts are recomputed or retained under its stated legacy-history rule. Inputs cached by prior-object identity in a `WeakMap` are cloned before mutation.
- `packages/mcp-server/src/loop-frontier-incr.ts` copies nodes on entry, builds results fresh, retains adjacency for missing nodes, and reports `ops` only for the latest mutation; `setState` on unknown IDs is a no-op.
- `packages/mcp-server/src/loop-graph-search.ts` returns `[]` for unknown blast-radius roots, `null` for unknown or unreachable shortest paths, and labelled empty results from `searchNodes`/`extractSubgraph`. Unknown ages or loop counts do not satisfy corresponding filters.
- `packages/mcp-server/src/loop-graph-search-handler.ts` and `packages/mcp-server/src/loop-graph-search-wire.ts` convert validation, flag-off, and thrown-search cases into result objects carrying error text or error class names.
- `packages/mcp-server/src/loop-gsd-feed.ts` returns typed refusals for missing graph keys, unknown provenance, unmappable phases, invalid `seq`, and emitted records without a step ID; other validation is delegated to `parseLoopTransition`.
- `assertTransition` in `packages/mcp-server/src/loop-guard-registry.ts` throws `InvalidTransitionError`; `evaluateGuard` returns unsatisfied when required inputs are absent or invalid. `GUARD_REGISTRY` is assigned directly from `PHASE_TRANSITIONS`.
- `packages/mcp-server/src/loop-health.ts` orders verdicts as empty, exhausted, churning, converged, stalled, then progressing, and advises halt for exhausted, churning, and stalled.
- `packages/mcp-server/src/loop-hotstate.ts` throws `RangeError` for invalid TTL or `maxStaleMs`, treats unparseable or malformed frontier entries as misses, and lets ordinary cache errors propagate except in steering reads/invalidation and the cached-frontier path in `packages/mcp-server/src/loop-graph-query.ts`.

## Connections

These files depend on `./env-flag.ts`, `./loop-event.ts`, `./loop-graph.ts`, `./metrics-history.ts`, `./greptime.ts`, `./loop-hotstate.ts`, `./loop-truth.ts`, `./loop-graph-search.ts`, `./loop-phase-states.ts`, `./planning/telemetry.ts`, `./corpus/validate.ts`, `./types.ts`, `../../graph/src/frontier.ts`, and `@​substrate/observability`, as imported in each file.

## Review notes

Check correlation-ID, drop, unsupported, and `ops` counting; drift watermark clamping and prefix calculation; edge-direction flips in `toFrontierGraph` and `graphBlockedBy`; projector cache identity and loopback retention; shared-reference mutation of `GUARD_REGISTRY`; flag-gating in firehose, graph search, frontier cache, and health; and any change to TTL validation or error propagation in cache and ingest paths.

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
