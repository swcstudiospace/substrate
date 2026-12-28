<!-- openwiki:v1 {"module":"packages/mcp-server/src (28/49)","sourcesHash":"860f7a8e18b5e83085728684de35813077a095e6453c525dc6df4af5eecbbc26","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/loop-corpus.ts","packages/mcp-server/src/loop-dependencies.ts","packages/mcp-server/src/loop-dr.ts","packages/mcp-server/src/loop-event-order-wire.ts","packages/mcp-server/src/loop-event-order.ts","packages/mcp-server/src/loop-event.ts","packages/mcp-server/src/loop-fanout-wire.ts","packages/mcp-server/src/loop-fanout.ts","packages/mcp-server/src/loop-firehose-ingest.ts","packages/mcp-server/src/loop-firehose.ts","packages/mcp-server/src/loop-frontier-incr.ts","packages/mcp-server/src/loop-graph-query.ts","packages/mcp-server/src/loop-graph-search-handler.ts","packages/mcp-server/src/loop-graph-search-wire.ts","packages/mcp-server/src/loop-graph-search.ts"]} -->
# packages/mcp-server/src (28/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the loop graph corpus, transition-event, dependency, ordering, fanout, firehose, frontier, search, and disaster-recovery logic for the MCP server.

## Interface

- `packages/mcp-server/src/loop-corpus.ts` exports `LoopCorpus`, `PostgresCorpusDriver`, `InMemoryCorpusDriver`, `levelWaves`, `waveSignature`, `signatureWidths`, `widthDistance`, `summariseGraph`, `projectOf`, `rollupInputFor`, and `scanRollupInputs`, plus constants `MAX_TEMPLATE_DISTANCE`, `CORPUS_SCAN_CAP`, `CORPUS_ROLLUP_SCAN_CAP`, and `UNATTRIBUTED_PROJECT`.
- `packages/mcp-server/src/loop-dependencies.ts` exports `parseDependency`, `foldDependencies`, `wouldCycle`, `evaluateDependencies`, `targetsOf`, and `dependencyModeFromEnv`.
- `packages/mcp-server/src/loop-dr.ts` exports `DR_REHEARSAL_STEPS`, `drRehearsalPlan`, `computeRto`, `computeRpo`, `restoreVerify`, `knownRowVerify`, `hindsightRebuildCheck`, `canonicalCheckpointText`, `canonicalDigest`, and `ledgerContinuityVerify`.
- `packages/mcp-server/src/loop-event.ts` exports `LoopTransitionSchema` and `parseLoopTransition`; `packages/mcp-server/src/loop-event-order.ts` exports `createEventOrderer`; `packages/mcp-server/src/loop-event-order-wire.ts` exports `orderEventsGated`.
- `packages/mcp-server/src/loop-fanout.ts` exports `fanoutTransition`; `packages/mcp-server/src/loop-fanout-wire.ts` exports `emitWithLoopFanout`, `isLoopFanoutEnabled`, and `loopFanoutStubWriters`.
- `packages/mcp-server/src/loop-firehose.ts` exports `firehoseRecords`, `firehoseRefusedCount`, `ingestFirehose`, and `safeFirehoseName`; `packages/mcp-server/src/loop-firehose-ingest.ts` exports `ingestSpanLog` and `loopFirehoseEnabled`.
- `packages/mcp-server/src/loop-frontier-incr.ts` exports `createIncrementalFrontier`, returning `upsertNode`, `removeNode`, `setState`, and `frontier`.
- `packages/mcp-server/src/loop-graph-query.ts` exports `transitionEventsFromLedger`, `toLoopGraph`, `toFrontierGraph`, `projectWithDrift`, `computeDrift`, `graphFrontier`, `graphHealth`, `graphNodeHistory`, `graphBlockedBy`, and `graphSearch`.
- `packages/mcp-server/src/loop-graph-search.ts` exports `blastRadius`, `shortestPath`, `searchNodes`, and `extractSubgraph`; `packages/mcp-server/src/loop-graph-search-wire.ts` exports `searchGraphGated`; `packages/mcp-server/src/loop-graph-search-handler.ts` exports `graphSearchHandler`.

## Contracts

- `levelWaves` in `packages/mcp-server/src/loop-corpus.ts` ignores `loopback` edges, self-edges, and edges naming unknown nodes; `blocks` reverses waiter/waited direction; other kinds read as `from` waits on `to`; relaxation runs at most node-count passes. `widthDistance` returns `null` for differing wave counts. `LoopCorpus.similar` excludes the target itself and distances above 2, sorts by distance then graph id, and returns `null` for an unknown graph.
- `parseDependency` in `packages/mcp-server/src/loop-dependencies.ts` enforces regexes for graph and node ids, requires `graph_id` and `on_graph`, and validates `remove` and `reason`. `foldDependencies` skips rows with another action or unparsable payloads and deletes entries when `removed` is true. `wouldCycle` returns true for a self-dependency or a reachable path back to `graph_id`.
- `drRehearsalPlan` in `packages/mcp-server/src/loop-dr.ts` throws when `rtoTargetMs` is below the summed step budgets or `rpoTarget` is negative; `computeRto` throws on any failed sample or total above target; `computeRpo` throws on negative distance or distance above target.
- `parseLoopTransition` in `packages/mcp-server/src/loop-event.ts` returns a `refused` result rather than throwing for non-object input, invalid `source`, mismatched `action`, unknown major `schema_version`, or schema failure; absent source declaration yields `inferred: true`.
- `createEventOrderer` in `packages/mcp-server/src/loop-event-order.ts` throws `RangeError` for non-integer or negative `windowSize`, `startSeq`, or event `seq`; already-applied or already-buffered pushes are no-ops; a seq more than `windowSize` ahead is dead-lettered. `orderEventsGated` catches orderer errors and returns the input unchanged with only the error class name.
- `fanoutTransition` in `packages/mcp-server/src/loop-fanout.ts` calls each writer once in order, catches per-writer errors, and records only the error class name. `emitWithLoopFanout` returns the primary emit result regardless of fanout outcome.
- `graphSearchHandler` in `packages/mcp-server/src/loop-graph-search-handler.ts` validates `kind`, `root`, `direction`, `from`, and `to`, and returns `{ ok: false, error }` instead of throwing.

## Connections

- `packages/mcp-server/src/loop-corpus.ts` imports `frontier` from `../../graph/src/frontier.ts`, types from `packages/mcp-server/src/loop-board.ts` and `packages/mcp-server/src/types.ts`, and helpers from `packages/mcp-server/src/loop-graph-query.ts`; `PostgresCorpusDriver` uses the `bun` `SQL` tag against `graph_index`, `graph_nodes`, and `graph_edges`.
- `packages/mcp-server/src/loop-event.ts` imports `zod` and `IDEMPOTENCY_KEY_PATTERN` from `packages/mcp-server/src/event.ts`.
- `packages/mcp-server/src/loop-graph-query.ts` depends on `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-hotstate.ts`, `packages/mcp-server/src/loop-truth.ts`, `packages/mcp-server/src/loop-graph-search.ts`, and `../../graph/src/frontier.ts` types.
- `packages/mcp-server/src/loop-firehose.ts` and `packages/mcp-server/src/loop-firehose-ingest.ts` depend on `GreptimeClientLike.recordMetricSamples`, `packages/mcp-server/src/metrics-history.ts`, and `FIREHOSE_TTL_HINT`; `packages/mcp-server/src/loop-dr.ts` uses `node:crypto`.

## Review notes

- Check scan caps and `cap_reached`/`total` accounting in `LoopCorpus` and both corpus drivers, including the `unattributed` project filter in SQL versus `projectOf` filtering in memory.
- Check edge-direction handling consistently across `levelWaves`, `toFrontierGraph`, and `graphBlockedBy`, especially `blocks` and `loopback`.
- Check that env-flag parsing stays aligned: `packages/mcp-server/src/loop-fanout-wire.ts` uses a local value table while sibling wire modules use `envFlag` from `packages/mcp-server/src/env-flag.ts`.
- Check error surfaces leak only class names where the code does so (`orderEventsGated`, `fanoutTransition`, `emitWithLoopFanout`, `graphSearchHandler`) and that counts (`refused`, `dropped`, `unsupported`, `skipped`) are not silently dropped.
- Check deterministic ordering: graph-id ordering in corpus listing, wave-internal sorting, BFS neighbour sorting in `shortestPath`, and `(seq, wall_ts, node_id:from_state:to_state:actor)` ordering in `packages/mcp-server/src/loop-graph-query.ts`.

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
