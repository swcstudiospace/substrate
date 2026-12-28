<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/49)","sourcesHash":"a3bf66bf20e585956fdcd487123f600e575c41c91300616ef5febff5bebcd63c","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts","packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts"]} -->
# packages/mcp-server/src (28/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides read models, ordering, dependency evaluation, and gated telemetry handling for projected loop graphs and their transition events.

## Interface

`packages/mcp-server/src/loop-corpus.ts` exports `LoopCorpus`, `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `projectOf`, `rollupInputFor`, and `scanRollupInputs`; `scanRollupInputs` calls `LoopCorpus.window` and `rollupInputFor`.

`packages/mcp-server/src/loop-event.ts` exports `LoopTransitionSchema`, `parseLoopTransition`, `LOOP_PHASES`, and related constants/types. It is called by `packages/mcp-server/src/loop-graph-query.ts`, `packages/mcp-server/src/loop-fanout-wire.ts`, and internally via `transitionEventsFromLedger`.

`packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`, all taking injected `LoopGraphDeps`.

`packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`; `packages/mcp-server/src/loop-graph-search-wire.ts` wraps the first two in `searchGraphGated`, and `packages/mcp-server/src/loop-graph-search-handler.ts` exposes `graphSearchHandler` over that wrapper.

`packages/mcp-server/src/loop-event-order.ts` exports `createEventOrderer`; `packages/mcp-server/src/loop-event-order-wire.ts` wraps it in `orderEventsGated`. `packages/mcp-server/src/loop-fanout.ts` exports `fanoutTransition`; `packages/mcp-server/src/loop-fanout-wire.ts` wraps it in `emitWithLoopFanout` with `loopFanoutStubWriters`.

`packages/mcp-server/src/loop-dependencies.ts` exports `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, `targetsOf`, and `dependencyModeFromEnv`. `packages/mcp-server/src/loop-dr.ts` exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.

`packages/mcp-server/src/loop-firehose.ts` exports `firehoseRecords`, `firehoseRefusedCount`, `ingestFirehose`, and `safeFirehoseName`; `packages/mcp-server/src/loop-firehose-ingest.ts` exports `ingestSpanLog` and `loopFirehoseEnabled`. `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`.

## Contracts

`parseLoopTransition` returns `emitted`, `inferred`, or `refused` and does not throw for invalid input shown; unknown major `schema_version` yields `unknown-schema-version`. `createEventOrderer` throws `RangeError` for non-integer or negative `windowSize`, `startSeq`, or event `seq`; duplicate or already-applied seqs are no-ops. `orderEventsGated`, `searchGraphGated`, `graphSearchHandler`, and `emitWithLoopFanout` catch errors and report only the error class name where specified in code.

`levelWaves` ignores `loopback` edges, self-edges, and edges naming unknown nodes, flips `blocks`, and treats other kinds as dependency edges. `widthDistance` returns `null` when wave counts differ; `LoopCorpus.similar` returns `null` for an unknown graph and only includes distance `<​= MAX_TEMPLATE_DISTANCE` (2).

`foldDependencies` skips rows whose action or parsed fields are invalid and deletes keys when `removed` is true. `wouldCycle` returns true for a self-loop or a reachable return to `next.graph_id`. In `evaluateDependencies`, only `met` makes `held` false for that evaluation set.

`fanoutTransition` calls each writer once in order, awaits it, and always resolves with per-writer results. Firehose ingest counts missing-correlation and client-dropped rows in `refused`/`dropped`; metric-only handling in `ingestFirehose` counts span/log records as `unsupported`, while `ingestSpanLog` converts span/log records to metric samples when enabled.

`createIncrementalFrontier` copies input nodes and builds fresh result arrays/objects on `frontier()` calls in the supplied code.

## Connections

`packages/mcp-server/src/loop-corpus.ts` imports `frontier` from `../../graph/src/frontier.ts`, types from `./loop-board.ts`, `./loop-event.ts`, `./loop-graph-query.ts`, and `./types.ts`, and uses a `bun` `SQL` tag in `PostgresCorpusDriver` against `graph_index`, `graph_nodes`, and `graph_edges`.

`packages/mcp-server/src/loop-graph-query.ts` depends on `./loop-event.ts`, `../../graph/src/frontier.ts`, `./loop-hotstate.ts`, `./loop-truth.ts`, and `./loop-graph-search.ts`. `packages/mcp-server/src/loop-frontier-incr.ts` depends on `TERMINAL_STATES` and types from `../../graph/src/frontier.ts` and node types from `./loop-graph.ts`.

`packages/mcp-server/src/loop-event.ts` uses `zod` and `IDEMPOTENCY_KEY_PATTERN` from `./event.ts`. `packages/mcp-server/src/loop-dr.ts` uses `createHash` from `node:crypto`. Firehose files depend on `./loop-firehose.ts`, `./greptime.ts`, and `./metrics-history.ts` types.

## Review notes

Check env-flag parsing changes against each wrapper's exact accepted values, because `loop-firehose-ingest.ts` accepts only `on` while other wrappers accept `1|true|yes|on`. Check any edge-kind change in both `levelWaves` and `toFrontierGraph`/`graphBlockedBy`, since direction handling is duplicated. Check scan-cap changes for `total`, `scanned`, and `cap_reached` consistency in both corpus drivers. Check refusal, dropped, unsupported, refused/skipped counters are still surfaced rather than collapsed.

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
