<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/48)","sourcesHash":"cee5ce6db5d9860c52d29ab4816e3995c712f093447f972acd3e157d233b15ca","sourceSha":"5260f11751b6eb2dab481250f922d9b8a822b261","sources":["packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts","packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts"]} -->
# packages/mcp-server/src (29/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` projects, validates, caches, measures, and reports GSPL loop transitions, guards, health, questions, learning, and metrics.

## Interface

`packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions(events, prior)`, `deriveLoopNodeType(id, phase)`, `applyLoopGraphDelta(store, delta)`, plus `LoopGraphDelta`, `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphPrior`, `LoopGraphStore`, `__loopProjectionWork`, and `__resetLoopProjectionWork`. `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition(record, seq)`, `GsdTransitionRecord`, `GsdToLoopTransitionResult`, and `GSD_FEED_ACTOR`. `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `assertTransition`, `forbiddenEdges`, `evaluateGuard`, `GUARD_NAMES`, `GUARD_REGISTRY_VERSION`, and `InvalidTransitionError`. `packages/mcp-server/src/loop-health.ts` exports `foldLoopHealth`, `rollupEstate`, `policyFrom`, `usageSampleOf`, `haltSignature`, and `loopHealthFromEnv`. `packages/mcp-server/src/loop-hotstate.ts` exports frontier, gate, presence, and steering cache helpers including `cacheFrontier`, `readFrontierCache`, `onLoopTransition`, and `readSteeringDirectives`. `packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus`, `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `htilShapeFingerprint`, `normaliseShapeText`, `htilEventInput`, and `HtilBusError`. `packages/mcp-server/src/loop-learning.ts` exports `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, and `renderEffectReport`. `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`. `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `emitLoopCounters`, `LOOP_COUNTER_NAMES`, and `LOOP_COUNTER_SERIES`. Callers outside the given sources are not shown.

## Contracts

`projectLoopTransitions` sorts nodes, edges, and histories deterministically, deduplicates history entries by sequence, timestamp, states, correlation, inferred flag, and idempotency key, and recomputes or preserves loop-back counts under its unknown-phase rule. `deriveLoopNodeType` falls back from prior type to ID prefix to phase, defaulting to `workunit`. `applyLoopGraphDelta` omits `edges` when no `depends` edges exist, maps `depends` to `requires`, and uses `insertGraphEdge` only when present. `gsdToLoopTransition` returns typed `refused` results for missing graph keys, unknown provenance or phases, invalid `seq`, and emitted records without step IDs. `assertTransition` throws `InvalidTransitionError`; `evaluateGuard` treats missing inputs as unsatisfied. `foldLoopHealth` judges `exhausted`, then `churning`, then `converged`, then `stalled`, otherwise `progressing`; invalid policy values fall back to defaults. Hotstate writers throw `RangeError` for invalid TTL or staleness bounds, while corrupt cache entries read as misses. `HtilBus` throws `HtilBusError` with rules including `bad_request`, `not_found`, `not_open`, `redaction_refused`, `io`, and `forbidden`; repeat open asks attach askers. `checkPromotionLineage` returns or throws `unbroken-lineage-required` naming the first missing link; `detectSupersession` only returns `suggest: "review"` items. `validateToolInput` checks required, conditional, type, enum, and minimum-length rules. `BatchingMetricWriter` rejects invalid construction and drops detached rows after a failed `send`; `emitLoopCounters` catches writer errors and returns `{ emitted: false }`.

## Connections

The graph and feed depend on `packages/mcp-server/src/loop-event.ts` for phases, events, schema version, and parsing; the feed also uses `packages/mcp-server/src/planning/telemetry.ts`. Guards use `packages/mcp-server/src/loop-phase-states.ts`. Health uses `@​substrate/observability` and `packages/mcp-server/src/types.ts`. Hotstate uses `packages/graph/src/frontier.ts` and `packages/mcp-server/src/corpus/validate.ts`. The HTIL bus uses Bun `SQL`, `packages/mcp-server/src/loop-clock.ts`, `packages/mcp-server/src/loop-contract-registry.ts`, and `packages/mcp-server/src/loop-workbook-registry.ts`. Metrics modules use `packages/mcp-server/src/metrics-history.ts`.

## Review notes

Check aliasing and mutation of `GUARD_REGISTRY`, cached `ProjectorCache` drafts in `loop-graph.ts`, fingerprint inputs excluded from HTIL deduplication, severity and due-date changes during escalation, and HTIL answer authorization. Recheck cache-generation handling and exception paths in steering reads, policy threshold ordering in health, lineage link order, conditional schema requirements, and batching behavior when a chunk fails.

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
