<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/48)","sourcesHash":"a3bf66bf20e585956fdcd487123f600e575c41c91300616ef5febff5bebcd63c","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts","packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts"]} -->
# packages/mcp-server/src (28/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read models, validation, ordering, and gated wiring for GSPL loop graphs, transitions, cross-loop dependencies, telemetry, and rehearsal checks.

## Interface

- `packages/mcp-server/src/loop-event.ts` exports `LoopTransitionSchema`, `parseLoopTransition`, `LOOP_PHASES`, `LOOP_TRANSITION_ACTION`, and refusal codes. It is called by `packages/mcp-server/src/loop-graph-query.ts`, `packages/mcp-server/src/loop-fanout-wire.ts`, and typed consumers of `LoopTransitionEvent`.
- `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`. Its `LoopGraphDeps` are injected by a caller not shown in the provided source.
- `packages/mcp-server/src/loop-corpus.ts` exports `LoopCorpus`, `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `rollupInputFor`, and `scanRollupInputs`.
- `packages/mcp-server/src/loop-dependencies.ts` exports `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, `targetsOf`, and `dependencyModeFromEnv`.
- `packages/mcp-server/src/loop-event-order.ts` exports `createEventOrderer`; `packages/mcp-server/src/loop-event-order-wire.ts` exports `orderEventsGated`. `packages/mcp-server/src/loop-fanout.ts` exports `fanoutTransition`; `packages/mcp-server/src/loop-fanout-wire.ts` exports `emitWithLoopFanout` and `loopFanoutStubWriters`.
- `packages/mcp-server/src/loop-firehose.ts` exports `firehoseRecords`, `firehoseRefusedCount`, `ingestFirehose`, and `safeFirehoseName`; `packages/mcp-server/src/loop-firehose-ingest.ts` exports `ingestSpanLog`; `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`.
- `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`; `packages/mcp-server/src/loop-graph-search-wire.ts` exports `searchGraphGated`; `packages/mcp-server/src/loop-graph-search-handler.ts` exports `graphSearchHandler`.
- `packages/mcp-server/src/loop-dr.ts` exports `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.

## Contracts

- `parseLoopTransition` returns `emitted`, `inferred`, or `refused` results instead of throwing for malformed input shown in its code; undeclared source defaults to `inferred`, an explicit source wins over `raw.source`, and a string `schema_version` with a different major part is refused before schema parsing.
- `levelWaves` ignores `loopback` edges, self-edges, and edges with unknown endpoints; `blocks` makes `to_node` wait on `from_node`, every other kind makes `from_node` wait on `to_node`, and levels rise through at most node-count relaxation passes. `widthDistance` returns `null` when wave counts differ; `similar` admits distance at most `MAX_TEMPLATE_DISTANCE` (2), sorts by distance then `graph_id`, and returns `null` for an unknown graph.
- Corpus list, similar, and history reads are bounded by `scanCap` default `CORPUS_SCAN_CAP` (500) and return `scanned`, `total` where applicable, and `cap_reached`. History records always use `nodeKinds: {}` and `node_kinds_recorded: false`; durations are only added when last recorded transition time exceeds first for a node, skipping unparseable `wall_ts`.
- `foldDependencies` skips non-`loop.dependency.declare` rows and malformed rows; a `removed: true` payload deletes the key, otherwise the first standing entry for a key is retained. `wouldCycle` reasons at graph level, including direct self-dependency. `evaluateDependencies` sets `held` when any evaluated dependency is not `met`.
- `createEventOrderer` throws `RangeError` for non-integer or negative window, start sequence, or event `seq`; already applied or buffered sequences are no-ops, sequences beyond `next + windowSize` are dead-lettered, and `flush` dead-letters remaining buffered sequences without advancing `next`.
- Gated wrappers in `loop-event-order-wire.ts`, `loop-fanout-wire.ts`, `loop-firehose-ingest.ts`, and `loop-graph-search-wire.ts` return passthrough, no-op, or refusal-shaped results when disabled, and report caught errors by error name only. `fanoutTransition` calls each writer once in order and resolves with per-writer results.
- `loop-dr.ts` throws when the RTO target is below the fixed slice total, when RPO target is negative, when any RTO sample failed or total exceeds target, and when restored head is ahead of backup head or RPO exceeds target.

## Connections

- `packages/mcp-server/src/loop-corpus.ts` imports `SQL` from `bun`, `frontier` from `../../graph/src/frontier.ts`, and types/functions from `loop-board.ts`, `loop-event.ts`, `loop-graph-query.ts`, and `types.ts`.
- `packages/mcp-server/src/loop-graph-query.ts` depends on `loop-event.ts`, `../../graph/src/frontier.ts`, `loop-hotstate.ts`, `loop-truth.ts`, and `loop-graph-search.ts`.
- `packages/mcp-server/src/loop-event.ts` depends on `zod` and `IDEMPOTENCY_KEY_PATTERN` from `event.ts`; `packages/mcp-server/src/loop-dr.ts` depends only on `node:crypto` in the shown source.
- The firehose files depend on `LoopTransitionEvent`, `MetricSampleRow`, `MetricWriteResult`, and a `GreptimeClientLike` exposing only `recordMetricSamples`.

## Review notes

- Check edge-direction changes consistently in `levelWaves`, `toFrontierGraph`, and `graphBlockedBy`, especially `blocks`, non-`blocks`, and `loopback` handling.
- Check flag parsing per file: some accept `1|true|yes|on`, `loopFirehoseEnabled` accepts only `on`, and `isLoopFanoutEnabled` uses an explicit value set.
- Check scan caps, `cap_reached`, `refused`, and `skipped` accounting in corpus reads and rollup scans; Postgres and in-memory drivers must keep the same project filtering, including `unattributed`.
- Check that outputs remain limited to the fields constructed in code, errors remain name-only where coded that way, and unknown ids, empty graphs, and missing endpoints keep their current empty, `null`, or `unknown` results.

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

- `packages/mcp-server/src/loop-corpus.ts`
- `packages/mcp-server/src/loop-dependencies.ts`
- `packages/mcp-server/src/loop-dr.ts`
- `packages/mcp-server/src/loop-event-order-wire.ts`
- `packages/mcp-server/src/loop-event-order.ts`
- `packages/mcp-server/src/loop-event.ts`
- `packages/mcp-server/src/loop-fanout-wire.ts`
- `packages/mcp-server/src/loop-fanout.ts`
- `packages/mcp-server/src/loop-firehose-ingest.ts`
- `packages/mcp-server/src/loop-firehose.ts`
- `packages/mcp-server/src/loop-frontier-incr.ts`
- `packages/mcp-server/src/loop-graph-query.ts`
- `packages/mcp-server/src/loop-graph-search-handler.ts`
- `packages/mcp-server/src/loop-graph-search-wire.ts`
- `packages/mcp-server/src/loop-graph-search.ts`
