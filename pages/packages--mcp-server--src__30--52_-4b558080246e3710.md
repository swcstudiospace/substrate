<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/52)","sourcesHash":"07eee060da3b6ec5b3ae12b114781ac608e619091ce1a57fce15ac31fba339f5","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts","packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts"]} -->
# packages/mcp-server/src (30/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into a graph and provides frontier, search, health, guard, caching, and telemetry-ingest operations over that projection.

## Interface

- `packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, and projection types including `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphDelta`, and `LoopGraphStore`; `applyLoopGraphDelta` writes through `registerGraph` and optional `insertGraphEdge`.
- `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`, all taking injected `LoopGraphDeps`.
- `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`, returning `upsertNode`, `removeNode`, `setState`, and `frontier`.
- `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`; `packages/mcp-server/src/loop-graph-search-wire.ts` adds `isLoopGraphSearchEnabled` and `searchGraphGated`; `packages/mcp-server/src/loop-graph-search-handler.ts` adds `graphSearchHandler`.
- `packages/mcp-server/src/loop-firehose.ts` exports `FIREHOSE_TTL_HINT`, `LOOP_FIREHOSE_KINDS`, `safeFirehoseName`, `firehoseRecords`, `firehoseRefusedCount`, and `ingestFirehose`; `packages/mcp-server/src/loop-firehose-ingest.ts` exports `loopFirehoseEnabled` and `ingestSpanLog`; both ingest functions call `GreptimeClientLike.recordMetricSamples`.
- `packages/mcp-server/src/loop-gsd-feed.ts` exports `GSD_FEED_ACTOR` and `gsdToLoopTransition`; `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `InvalidTransitionError`, `assertTransition`, `forbiddenEdges`, `GUARD_NAMES`, and `evaluateGuard`; `packages/mcp-server/src/loop-health.ts` exports `policyFrom`, `usageSampleOf`, `foldLoopHealth`, `judge`, `haltSignature`, `rollupEstate`, and `loopHealthFromEnv`; `packages/mcp-server/src/loop-hotstate.ts` exports frontier, gate, presence, and steering cache helpers including `cacheFrontier`, `readFrontierCache`, `onLoopTransition`, and `readSteeringDirectives`.

## Contracts

- `firehoseRecords` returns no records without a non-empty `correlation_id`; `ingestFirehose` and `ingestSpanLog` also count records without a correlation id as refused. `ingestFirehose` converts only `metric` records to samples, counting spans and logs as unsupported; `ingestSpanLog` converts spans and logs, counting metrics as unsupported. Both add client `drops` into `refused` and `dropped`.
- `ingestSpanLog` is a no-op with `applied: false` when disabled; `loopFirehoseEnabled` and `isLoopGraphSearchEnabled` delegate to `envFlag`. `searchGraphGated` returns `{ searched: false }` when disabled and converts thrown search errors to `{ searched: false, error }` using the error name.
- `graphSearchHandler` never throws in the shown code; invalid kind, root, direction, or path endpoints return `{ ok: false, error }`.
- `projectLoopTransitions` deduplicates history entries by a key including `seq`, `wall_ts`, states, correlation id, inferred flag, and `idempotency_key`; outputs are sorted deterministically. `depends` edges come from prior material, while `loopback` edges are self-edges derived from phase regressions.
- `createIncrementalFrontier` copies input nodes and returned snapshots are newly built; missing dependency targets do not block until the node exists. `setState` on an unknown id or unchanged state sets `ops` to 0.
- In `packages/mcp-server/src/loop-graph-search.ts`, unknown roots return `[]` for `blastRadius`, unknown path endpoints return `null`, traversals use visited sets, and non-finite numeric filters are not applied.
- `assertTransition` throws `InvalidTransitionError` for edges failing `isValidTransition`; `evaluateGuard` returns `satisfied: false` when required inputs are absent or do not meet its comparisons.
- `readFrontierCache` treats missing, malformed, or shape-invalid entries as `{ frontier: null, ageMs: Infinity, stale: true }`; `ttlSecondsFor` and `readFrontierCache` throw `RangeError` for invalid TTL or `maxStaleMs` values.

## Connections

- Firehose code depends on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/loop-firehose.ts`, `packages/mcp-server/src/metrics-history.ts`, and types from `packages/mcp-server/src/greptime.ts` and `packages/mcp-server/src/loop-event.ts`.
- Graph query and frontier code depend on `../../graph/src/frontier.ts`, `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/loop-truth.ts`, and `packages/mcp-server/src/loop-graph-search.ts`.
- `packages/mcp-server/src/loop-gsd-feed.ts` depends on `packages/mcp-server/src/loop-event.ts` and `packages/mcp-server/src/planning/telemetry.ts`; guard code depends on `packages/mcp-server/src/loop-phase-states.ts`; health code depends on `@​substrate/observability`, `packages/mcp-server/src/env-flag.ts`, and `packages/mcp-server/src/types.ts`; hotstate code depends on `../../graph/src/frontier.ts` and `packages/mcp-server/src/corpus/validate.ts`.

## Review notes

- Check correlation-id, kind, and label handling when changing firehose ingest, especially `duration_ms`, `value`, `kind`, `level`, `FIREHOSE_TTL_HINT`, and drop accounting.
- Check `blocks` direction reversal in `toFrontierGraph` and `graphBlockedBy`, plus deterministic ordering in projection, drift, frontier, and search results.
- Check provenance and idempotency when changing `loop-graph.ts` or `loop-gsd-feed.ts`, including prior-shape normalization, phase-derived node types, loopback counts, and emitted versus inferred handling.
- Check flag defaults, cache-error paths, TTL conversion, and steering generation checks when changing gated search, frontier caching, or hotstate code.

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
