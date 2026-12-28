<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/49)","sourcesHash":"94d81671834c564fb172ad0685afa8bdcdcf65af48dc0f53b537c1bc025099e5","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts","packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts"]} -->
# packages/mcp-server/src (29/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects GSPL loop transitions into graphs and provides feeds, guards, health, caching, human-in-the-loop questions, learning lineage, MCP schemas, and metric batching around those transitions.

## Interface

- `packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, `__loopProjectionWork`, `__resetLoopProjectionWork`, and types including `LoopGraphDelta`, `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphPrior`, and `LoopGraphStore`; no caller of the projector is shown in this source.
- `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition` and `GSD_FEED_ACTOR`; it calls `parseLoopTransition` from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `GUARD_REGISTRY_VERSION`, `GUARD_NAMES`, `InvalidTransitionError`, `assertTransition`, `forbiddenEdges`, and `evaluateGuard`.
- `packages/mcp-server/src/loop-health.ts` exports `LOOP_HEALTH_DEFAULTS`, `HALT_ADVISED_ACTION`, `usageSampleOf`, `policyFrom`, `foldLoopHealth`, `haltSignature`, `rollupEstate`, and `loopHealthFromEnv`.
- `packages/mcp-server/src/loop-hotstate.ts` exports key builders, `cacheFrontier`, `frontierInvalidator`, `onLoopTransition`, `readFrontierCache`, `setGatePending`, `readGatePending`, `setPresence`, `readPresence`, `refreshPresence`, `invalidateSteeringDirectives`, `readSteeringDirectives`, and the `CacheLike` and `SteeringDirectiveSource` interfaces.
- `packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus`, `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `HtilBusError`, `htilEventInput`, `htilShapeFingerprint`, `normaliseShapeText`, `askersFromJsonb`, `routeMembers`, and `nextSeverity`, plus action and status constants.
- `packages/mcp-server/src/loop-learning.ts` exports `LINEAGE_STEPS`, `PROMOTION_REFUSAL_CODE`, `LineagePromotionError`, `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, and `renderEffectReport`.
- `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`.
- `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `LOOP_COUNTER_NAMES`, `LOOP_COUNTER_SERIES`, and `emitLoopCounters`, which calls only the injected writer's `enqueue`.

## Contracts

- `projectLoopTransitions` sorts events by `seq`, `wall_ts`, `from`, `to`, then `correlation_id`, deduplicates history entries by their computed key, sorts nodes and edges deterministically, and recomputes loop-back counts except for untouched nodes when a cached prior is reused. Prior `depends` edges are preserved after kind normalisation; prior provenance objects are reconstructed, while unheaded prior material gets `provenance: "legacy"`.
- `applyLoopGraphDelta` calls `registerGraph` once per graph, omits `edges` when no `depends` edge exists, maps `depends` to `requires`, and calls `insertGraphEdge` for `loopback` edges only when that optional method exists.
- `gsdToLoopTransition` returns `{type: "refused", reason}` for a missing graph key, unknown provenance marker, unmapped phase, or non-integer/negative `seq`; emitted records without a step id are also refused. Verdict spellings force phase `verify` and override `to_state` to `ship` or `execute`.
- `assertTransition` throws `InvalidTransitionError` when `isValidTransition` is false; `evaluateGuard` returns `satisfied: false` when its required inputs are absent or do not meet its comparisons.
- `foldLoopHealth` folds transitions in `seq` order; `judge` prioritises `exhausted`, then `churning`, then `converged`, then `stalled`, else `progressing`. `policyFrom` replaces non-finite or sub-1 values with defaults.
- Hotstate readers treat null or unparseable stored values as misses; `readFrontierCache` also rejects malformed frontier shapes. Invalid TTL or staleness arguments throw `RangeError`. `readSteeringDirectives` bypasses cache when disabled or null, and falls back to `loadDirectives` after generation-probe or cache failures, while a `loadDirectives` failure propagates.
- `HtilBus` throws `HtilBusError` with a `rule` field for validation, lookup, state, routing, and redaction failures. `ask` attaches repeat askers to an open item with the same fingerprint; `expireOverdue` only flips open rows past `due_at`.
- `BatchingMetricWriter` throws `TypeError` without a send function and `RangeError` for an invalid batch size; `flush` splices the whole buffer before sending chunks sequentially, so a throwing `send` leaves the buffer empty. `emitLoopCounters` catches writer/counter errors and returns `{emitted: false}`.

## Connections

These files depend on `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-phase-states.ts`, `packages/mcp-server/src/planning/telemetry.ts`, `packages/mcp-server/src/loop-clock.ts`, `packages/mcp-server/src/loop-contract-registry.ts`, `packages/mcp-server/src/loop-workbook-registry.ts`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/types.ts`, `packages/mcp-server/src/corpus/validate.ts`, and `packages/mcp-server/src/metrics-history.ts`. External imports shown are `@​substrate/observability`, `../../graph/src/frontier.ts`, and `bun`'s `SQL`. `PostgresHtilBusDriver` issues SQL against `htil_questions`; `InMemoryHtilBusDriver` stores cloned rows in a `Map`.

## Review notes

Check changes to node-type prefix rules, phase ordering, loop-back counting with unknown phases, and the `WeakMap` prior cache in `packages/mcp-server/src/loop-graph.ts`, especially draft copying before mutation. Check whether `graph` in a multi-graph delta still reflects only the first sorted graph. Review GSD alias tables and verdict precedence, guard input snapshots, health threshold comparisons (`>` versus `>=`), hotstate shape validation, HTIL fingerprint inputs and dedup identity, lineage link lookup by `ref`/`prev`, schema conditional requirements, and metric chunking after send failures.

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

- `packages/mcp-server/src/loop-graph.ts`
- `packages/mcp-server/src/loop-gsd-feed.ts`
- `packages/mcp-server/src/loop-guard-registry.ts`
- `packages/mcp-server/src/loop-health.ts`
- `packages/mcp-server/src/loop-hotstate.ts`
- `packages/mcp-server/src/loop-htil-bus.ts`
- `packages/mcp-server/src/loop-learning.ts`
- `packages/mcp-server/src/loop-mcp-schema.ts`
- `packages/mcp-server/src/loop-metrics-batch.ts`
- `packages/mcp-server/src/loop-metrics-emit.ts`
