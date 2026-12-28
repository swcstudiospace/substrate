<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/48)","sourcesHash":"9c76728851b588222b7e5ef349ad838d76c432066b8518967f4015ddb6b81f3c","sourceSha":"01b24dcecb195ca3d5d85743b2ff76a7c23f634d","sources":["packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts","packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts"]} -->
# packages/mcp-server/src (31/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides loop steering, stuck detection, swarm/ultrathink feeds, graph tracing, wave planning, release-train proofs, workbook storage, and write-back helpers.

## Interface

- `packages/mcp-server/src/loop-steering.ts` exports `STEERING_DIRECTIVE_ACTION`, `STEERING_DIRECTIVE_STATUSES`, `STEERING_DIRECTIVE_REFUSAL_CODES`, directive/note/event/finding types, `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, and `sweepExpired`; `acknowledgeDirective` and `applyDirective` delegate to `transitionDirective`.
- `packages/mcp-server/src/loop-stuck.ts` exports `DEFAULT_LOOP_BACK_MAX`, `DEFAULT_STUCK_SLA`, threshold/node/escalation types, and `detectStuckLoops`.
- `packages/mcp-server/src/loop-swarm-feed.ts` exports `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `renderLaneRunStartBrief`, `laneRunStartBrief`, `SWARM_WORKFLOW_STAGES`, `recordSwarmLoopEvent`, and `graphHealthWithHostedTransitions`, plus feed, delegation, workbook-digest, brief, and health types.
- `packages/mcp-server/src/loop-trace.ts` exports `TRACE_LAYERS`, entry/marker/status/answer types, `classifyTraceRows`, `graphTrace`, and `graphNodeTrace`.
- `packages/mcp-server/src/loop-train.ts` exports `TRAIN_INTAKE_ACTION`, `TRAIN_RUN_ACTION`, `TRAIN_VERIFICATION_ENTRY_POINT`, `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`, `InMemoryTrainDriver`, `PostgresTrainDriver`, and `LoopTrain` with intake, run-building, listing, and citation methods.
- `packages/mcp-server/src/loop-transition-executor.ts` exports `createTransitionExecutor` and `createFencedTransitionExecutor`.
- `packages/mcp-server/src/loop-truth.ts` exports `resolveFrontier`, `steeringActionGate`, and `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` exports `driftFindingToBrief` and `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts` exports `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, and `predictedMakespan`; `packages/mcp-server/src/loop-wave-wire.ts` exports `isLoopWavesEnabled` and `planWavesGated`.
- `packages/mcp-server/src/loop-workbook-registry.ts` exports `WORKBOOK_DIGEST_RE`, `WorkbookError`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, and `WorkbookRegistry`.
- `packages/mcp-server/src/loop-writeback.ts` exports `buildWriteback` and `shipChecklist`.
- No external callers are shown in these sources; internal use includes `laneRunStartBrief` calling `frontierPosition` and `resolveWorkbookDigest`, and `graphTrace`/`graphNodeTrace` calling `classifyTraceRows` and `projectWithDrift`.

## Contracts

- Steering directives move only through `issued → delivered/expired`, `delivered → acknowledged`, and `acknowledged → applied`; other transitions return typed refusals. `issueDirective` rejects non-object input, empty `id`/`text`/`target.graphId`, non-finite times, and duplicate ids. `tryDeliver` checks finite `nowMs`, `issued` status, and expiry before the phase gate, returning `not-yet`, `expired`, `delivered`, or `refused`. `sweepExpired` expires only `issued` directives past expiry when `nowMs` is finite.
- `detectStuckLoops` escalates only on strict `>` comparisons, prefers `loopback` when both signals breach, preserves input order, and attaches per-node history before batch history before `0`.
- `swarmAssignmentToNodes` refuses empty/missing `graphId`, copies `plan`, deduplicates `dependsOn` while preserving order, and emits edges for unseen dependency ids without creating nodes. `delegationFromFrontier` maps only `frontier.ready`. `resolveWorkbookDigest` returns `unavailable` for absent/throwing lookups, `none-assigned` for null/undefined/empty answers, otherwise the answer verbatim. `recordSwarmLoopEvent` refuses stages absent from its map; `graphHealthWithHostedTransitions` sorts nodes by id and orders events by `seq`, then `wall_ts`.
- `classifyTraceRows` classifies F1 events by table, with `swarm.workbook` mapped to `workbook`, counts unknown tables, counts refused envelope parses, and records `swarm_type === "loop.transition"` rows as swarm markers. Layer status is `present`, `marker-only`, or `absent` from entry/marker counts.
- Train and workbook operations throw typed errors rather than returning refusals. `LoopTrain.intake` trims fields, checks the CI hash format, recomputes the closeout hash, compares any presented hash, scans canonical JSON, and returns an existing row only when its hash matches. `buildRun` sorts closeouts by project/milestone, appends the hourly root last, and returns an existing run only for the same joint root. `citation` searches runs newest-first and re-verifies before returning. `WorkbookRegistry.putWorkbook` verifies digest format, digest-to-bytes equality, and the redaction scan before storing, then re-reads and re-verifies; `getWorkbook` refuses missing or mismatched stored bytes.
- `createTransitionExecutor` caches only successful results, propagates `fn` exceptions without caching, and evicts oldest entries beyond capacity. `executeFenced` evaluates the fence before deduplication and returns the refusal without running or caching `fn` on refusal.
- `resolveFrontier` uses a cache hint only when present, not stale, and `0 <​= ageMs <​= maxStaleMs`. `steeringActionGate` uses truth for missing/stale hints; string gate states are blocked when their trimmed lowercase value is in its blocked set. `fallbackChain` skips throwing or nullish sources and returns the first other value, including falsy values.
- `driftFindingToBrief` renders unknown for absent/malformed findings and an explicit no-drift line only for an array whose counts total zero. `planWaves` ignores dangling/duplicate edges and duplicate node ids, sorts waves by id, and returns a cycle instead of throwing. Cost estimates return `null`/`provisional` when history is unusable, cyclic, or empty. `planWavesGated` does nothing when disabled and does not call `execute` for cycles. `buildWriteback` redacts the assembled lesson and counts only newly introduced markers; `shipChecklist` requires both write-back and recall pack.

## Connections

- `packages/mcp-server/src/loop-steering.ts` imports only the `LoopPhase` type from `packages/mcp-server/src/loop-event.ts`.
- `packages/mcp-server/src/loop-swarm-feed.ts` imports from `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-wave-plan.ts`, `packages/mcp-server/src/loop-graph.ts`, `packages/mcp-server/src/loop-pstack.ts`, and `packages/mcp-server/src/loop-graph-query.ts`.
- `packages/mcp-server/src/loop-trace.ts` imports from `packages/mcp-server/src/loop-event.ts`, `packages/mcp-server/src/loop-graph-query.ts`, and `packages/mcp-server/src/brief-loop-compose.ts`.
- `packages/mcp-server/src/loop-train.ts` imports Bun `SQL`, Node `createHash`, and `scanWorkbook` from `packages/mcp-server/src/loop-workbook-registry.ts`; its Postgres driver issues SQL against `train_closeouts` and `train_runs`.
- `packages/mcp-server/src/loop-transition-executor.ts` imports fence types from `packages/mcp-server/src/loop-admission.ts`.
- `packages/mcp-server/src/loop-truth.ts` imports the `Frontier` type from `packages/graph/src/frontier.ts`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` imports loop-event types; `packages/mcp-server/src/loop-wave-wire.ts` imports `planWaves` and wave types from `packages/mcp-server/src/loop-wave-plan.ts`.
- `packages/mcp-server/src/loop-workbook-registry.ts` imports Bun `SQL`, redaction helpers from `packages/mcp-server/src/redact.ts`, and `sha256Digest` from `packages/mcp-server/src/blob-store.ts`; its Postgres driver uses the `workbooks` table.
- `packages/mcp-server/src/loop-writeback.ts` imports `redact` from `packages/mcp-server/src/redact.ts`.
- `packages/mcp-server/src/loop-stuck.ts` has no imports in the shown source.

## Review notes

- Check steering changes against every lifecycle edge, terminal state, expiry-before-phase ordering, duplicate detection, and timestamp stamping.
- Check stuck and truth changes for strict versus inclusive boundaries, negative ages, history precedence, and blocked gate spellings.
- Check feed changes for graph scoping, edge direction/deduplication, marker rendering, unknown-origin handling, and fail-open digest behaviour.
- Check trace changes for ledger ordering, `seq_space` separation, table-prefix mapping, unclassified counting, and drift/latency fields on both answers.
- Check train/workbook changes for field-name preservation, hash recomputation, immutability conflicts, concurrent-insert handling, redaction scanning before storage, and read-back verification.
- Check executor and wave changes for exception non-caching, FIFO eviction, fence-before-cache ordering, deterministic sorting, cycle output, and provisional rather than zero estimates.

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

- `packages/mcp-server/src/loop-steering.ts`
- `packages/mcp-server/src/loop-stuck.ts`
- `packages/mcp-server/src/loop-swarm-feed.ts`
- `packages/mcp-server/src/loop-trace.ts`
- `packages/mcp-server/src/loop-train.ts`
- `packages/mcp-server/src/loop-transition-executor.ts`
- `packages/mcp-server/src/loop-truth.ts`
- `packages/mcp-server/src/loop-ultrathink-feed.ts`
- `packages/mcp-server/src/loop-wave-plan.ts`
- `packages/mcp-server/src/loop-wave-wire.ts`
- `packages/mcp-server/src/loop-workbook-registry.ts`
- `packages/mcp-server/src/loop-writeback.ts`
