<!-- openwiki:v1 {"module":"packages/mcp-server/src (29/49)","sourcesHash":"cee5ce6db5d9860c52d29ab4816e3995c712f093447f972acd3e157d233b15ca","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/loop-graph.ts","packages/mcp-server/src/loop-gsd-feed.ts","packages/mcp-server/src/loop-guard-registry.ts","packages/mcp-server/src/loop-health.ts","packages/mcp-server/src/loop-hotstate.ts","packages/mcp-server/src/loop-htil-bus.ts","packages/mcp-server/src/loop-learning.ts","packages/mcp-server/src/loop-mcp-schema.ts","packages/mcp-server/src/loop-metrics-batch.ts","packages/mcp-server/src/loop-metrics-emit.ts"]} -->
# packages/mcp-server/src (29/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase projects loop transitions into graphs, health, caches, questions, and metrics for MCP consumers.

## Interface

- `packages/mcp-server/src/loop-graph.ts` exports `projectLoopTransitions`, `applyLoopGraphDelta`, `deriveLoopNodeType`, and the `LoopGraphDelta`, `LoopGraphNode`, `LoopGraphEdge`, `LoopGraphPrior`, and `LoopGraphStore` types, plus `__loopProjectionWork` and `__resetLoopProjectionWork` counters; `applyLoopGraphDelta` calls the injected store's `registerGraph` and optional `insertGraphEdge`.
- `packages/mcp-server/src/loop-gsd-feed.ts` exports `gsdToLoopTransition` and `GSD_FEED_ACTOR`, converting `GsdTransitionRecord` values into loop events or a typed refusal.
- `packages/mcp-server/src/loop-guard-registry.ts` exports `GUARD_REGISTRY`, `assertTransition`, `forbiddenEdges`, `evaluateGuard`, `GUARD_NAMES`, `GUARD_REGISTRY_VERSION`, and `InvalidTransitionError`.
- `packages/mcp-server/src/loop-health.ts` exports `foldLoopHealth`, `rollupEstate`, `usageSampleOf`, `policyFrom`, `loopHealthFromEnv`, `haltSignature`, `LOOP_HEALTH_DEFAULTS`, and `HALT_ADVISED_ACTION`.
- `packages/mcp-server/src/loop-hotstate.ts` exports frontier, gate, presence, and steering cache helpers including `cacheFrontier`, `readFrontierCache`, `onLoopTransition`, `frontierInvalidator`, `readSteeringDirectives`, and `invalidateSteeringDirectives`, over injected `CacheLike` and `SteeringDirectiveSource` interfaces.
- `packages/mcp-server/src/loop-htil-bus.ts` exports `HtilBus`, `InMemoryHtilBusDriver`, `PostgresHtilBusDriver`, `htilShapeFingerprint`, `normaliseShapeText`, `htilEventInput`, `routeMembers`, `nextSeverity`, action constants, and `HtilBusError`.
- `packages/mcp-server/src/loop-learning.ts` exports `traceLessonLineage`, `checkPromotionLineage`, `requirePromotionLineage`, `detectSupersession`, `lessonEffect`, and `renderEffectReport`.
- `packages/mcp-server/src/loop-mcp-schema.ts` exports `GRAPH_SEARCH_SCHEMA`, `GRAPH_FRONTIER_SCHEMA`, and `validateToolInput`.
- `packages/mcp-server/src/loop-metrics-batch.ts` exports `BatchingMetricWriter`; `packages/mcp-server/src/loop-metrics-emit.ts` exports `emitLoopCounters`, `LOOP_COUNTER_NAMES`, and `LOOP_COUNTER_SERIES`.

## Contracts

`projectLoopTransitions` sorts events and history deterministically, deduplicates history by seq, timestamp, states, correlation id, inferred flag, and idempotency key, preserves prior `depends` edges, and derives self-loop `loopback` edges from phase regression; its `WeakMap` cache makes re-projection over a returned delta reuse normalised prior state. `applyLoopGraphDelta` omits `edges` when no `depends` edges exist, maps `depends` to `requires`, and sends loopbacks only through `insertGraphEdge` when present. `gsdToLoopTransition` returns `{type:"refused"}` for missing graph key, unknown provenance, unmappable phase, invalid seq, or an emitted record without a step id, and passes other validation to `parseLoopTransition`. `assertTransition` throws `InvalidTransitionError`; `evaluateGuard` returns unsatisfied when required inputs are missing or not strictly valid. `foldLoopHealth` judges `empty`, then `exhausted`, `churning`, `converged`, `stalled`, and `progressing` in that order. Hotstate helpers throw `RangeError` for invalid TTL or staleness bounds, treat corrupt JSON as a miss, and let durable steering-load failures propagate while cache and generation-probe failures fall back to the durable source. `HtilBus` throws `HtilBusError` with a `rule`, rejects text altered by the redaction scan, deduplicates open questions by fingerprint, and makes expiry and escalation sweeps idempotent. `BatchingMetricWriter` validates its constructor arguments, clears its buffer before sending, and does not requeue rows after a throwing send; `emitLoopCounters` catches writer errors and returns `{emitted:false}`.

## Connections

`packages/mcp-server/src/loop-graph.ts` and `packages/mcp-server/src/loop-gsd-feed.ts` depend on `./loop-event.ts`; the latter also depends on `./planning/telemetry.ts`. `packages/mcp-server/src/loop-guard-registry.ts` depends on `./loop-phase-states.ts`. `packages/mcp-server/src/loop-health.ts` depends on `@​substrate/observability` and `./types.ts`. `packages/mcp-server/src/loop-hotstate.ts` depends on `../../graph/src/frontier.ts` and `./corpus/validate.ts`. `packages/mcp-server/src/loop-htil-bus.ts` depends on Bun `SQL`, `./loop-clock.ts`, `./loop-contract-registry.ts`, `./loop-workbook-registry.ts`, and `./types.ts`. Both metrics modules depend on `./metrics-history.ts`.

## Review notes

Check determinism and idempotency when changing projection ordering, history keys, loopback counting, or the prior cache; check that no `depends` edges are fabricated from events. Check refusal parity between the GSD feed and `parseLoopTransition`, provenance mapping, and verdict aliases. Check guard threshold comparisons and health verdict precedence. Check hotstate TTL conversion, staleness, and steering generation handling. Check HTIL fingerprint inputs, asker routing stored on the first asker, redaction coverage for new text fields, and emitter payload contents. Check schema `conditionalRequired` against handler requirements, and metric batch drop and fail-open behaviour.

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
