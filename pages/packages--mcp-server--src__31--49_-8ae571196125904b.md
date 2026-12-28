<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/49)","sourcesHash":"212ff0f00bb2f568b81930e5530d64276bb06c9cb702e1c9b247e989c2d73916","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts","packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts","packages/mcp-server/src/loop-ultrathink-feed.ts","packages/mcp-server/src/loop-wave-plan.ts","packages/mcp-server/src/loop-wave-wire.ts","packages/mcp-server/src/loop-workbook-registry.ts","packages/mcp-server/src/loop-writeback.ts"]} -->
# packages/mcp-server/src (31/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements pure loop policies, graph planning and projections, plus digest-addressed Train and workbook persistence.

## Interface

- `packages/mcp-server/src/loop-steering.ts`: `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, `sweepExpired`; constants `STEERING_DIRECTIVE_ACTION`, `STEERING_DIRECTIVE_STATUSES`, `STEERING_DIRECTIVE_REFUSAL_CODES`.
- `packages/mcp-server/src/loop-stuck.ts`: `detectStuckLoops`, `DEFAULT_LOOP_BACK_MAX`, `DEFAULT_STUCK_SLA`.
- `packages/mcp-server/src/loop-swarm-feed.ts`: `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `renderLaneRunStartBrief`, `recordSwarmLoopEvent`, `graphHealthWithHostedTransitions`.
- `packages/mcp-server/src/loop-trace.ts`: `classifyTraceRows`, `graphTrace`, `graphNodeTrace`, `TRACE_LAYERS`.
- `packages/mcp-server/src/loop-train.ts`: `LoopTrain`, `InMemoryTrainDriver`, `PostgresTrainDriver`, `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`.
- `packages/mcp-server/src/loop-transition-executor.ts`: `createTransitionExecutor`, `createFencedTransitionExecutor`.
- `packages/mcp-server/src/loop-truth.ts`: `resolveFrontier`, `steeringActionGate`, `fallbackChain`.
- `packages/mcp-server/src/loop-ultrathink-feed.ts`: `driftFindingToBrief`, `ultrathinkToLoopTransition`.
- `packages/mcp-server/src/loop-wave-plan.ts`: `planWaves`, `frontierPosition`, `estimateNodeCost`, `estimateErrorMs`, `predictedMakespan`.
- `packages/mcp-server/src/loop-wave-wire.ts`: `isLoopWavesEnabled`, `planWavesGated`; re-exports `WaveEdge`, `WaveNode`.
- `packages/mcp-server/src/loop-workbook-registry.ts`: `WorkbookRegistry`, `InMemoryWorkbookDriver`, `PostgresWorkbookDriver`, `workbookDigest`, `assertWorkbookDigest`, `scanWorkbook`, `WorkbookError`.
- `packages/mcp-server/src/loop-writeback.ts`: `buildWriteback`, `shipChecklist`.
- No callers outside these files are shown in the provided source.

## Contracts

- Steering returns typed refusals for invalid input, duplicate ids, non-finite times, and illegal lifecycle edges; only `issued → delivered|expired`, `delivered → acknowledged`, `acknowledged → applied` are legal. Expiry in `tryDeliver` is checked before phase gating and returns `expired` plus a finding; `sweepExpired` only expires `issued` directives past expiry.
- `detectStuckLoops` escalates only on strict `>` for loop-backs or severity SLA; loop-back takes precedence when both breach, and history defaults to `0` unless `historyCounts[id]` or `historyCount` is supplied.
- Swarm feed refuses empty/missing `graphId`, de-duplicates `dependsOn` in order, and emits no node for unseen dependencies. `resolveWorkbookDigest` maps absent/throwing lookup to `unavailable`, null/empty answer to `none-assigned`.
- Trace classification counts refused envelope transitions and unclassified F1 tables instead of throwing; layers with no entries are `marker-only` or `absent` with a reason.
- Train and workbook operations throw typed errors (`TrainError`, `WorkbookError`) for digest mismatch, immutability conflicts, missing rows, redaction refusal, and I/O failure. Duplicate intake/run/workbook puts return the existing stored value when hashes match.
- `createTransitionExecutor` caches only successful results, propagates `fn` throws uncached, and evicts FIFO beyond capacity; the fenced variant checks the fence before cache lookup on every call.
- `resolveFrontier` uses a cache hint only when present, not stale, and `0 <​= ageMs <​= maxStaleMs`. `steeringActionGate` falls back to truth state for missing/stale hints. `fallbackChain` skips nullish or throwing sources; `0`, `false`, and `""` count as present.
- `planWaves` ignores dangling/duplicate edges and returns `{ok:false, cycle}` instead of throwing. Cost estimates return `costMs: null` and `provisional: true` for missing history, empty plans, or cycles.

## Connections

- `packages/mcp-server/src/loop-swarm-feed.ts` imports from `loop-event.ts`, `loop-wave-plan.ts`, `loop-graph.ts`, `loop-pstack.ts`, and `loop-graph-query.ts`.
- `packages/mcp-server/src/loop-trace.ts` imports `parseLoopTransition` from `loop-event.ts`, `projectWithDrift` from `loop-graph-query.ts`, and `DEFAULT_GRAPH_BRIEF_BUDGET_MS` from `brief-loop-compose.ts`.
- `packages/mcp-server/src/loop-train.ts` uses `bun` SQL, `node:crypto`, and `scanWorkbook` from `loop-workbook-registry.ts`, which in turn uses `redact.ts` and `blob-store.ts`.
- `packages/mcp-server/src/loop-transition-executor.ts` depends on fence types from `loop-admission.ts`; `packages/mcp-server/src/loop-truth.ts` depends on `Frontier` from `../../graph/src/frontier.ts`; `packages/mcp-server/src/loop-wave-wire.ts` uses `env-flag.ts` and `loop-wave-plan.ts`; `packages/mcp-server/src/loop-writeback.ts` and `loop-ultrathink-feed.ts` use `redact.ts` and `loop-event.ts` respectively.

## Review notes

- In `packages/mcp-server/src/loop-steering.ts`, `loopEvent` always sets `wallTs` from `issuedAtMs`, even for delivered/expired events; check this timestamp is intentional before changing lifecycle code.
- `packages/mcp-server/src/loop-ultrathink-feed.ts` stamps inferred transitions with `new Date().toISOString()` inside the constructor; any determinism or replay test must account for that.
- In `packages/mcp-server/src/loop-train.ts`, `citation` selects the latest run by reversing `listRuns()` order and matching leaves by closeout hash; verify driver ordering and hash-only matching when changing storage.
- Changing hash inputs in `canonicalJson`, leaf ordering in `buildRun`, or digest handling in `packages/mcp-server/src/loop-workbook-registry.ts` changes stored identities; check recomputation on both write and read paths.
- `packages/mcp-server/src/loop-wave-plan.ts` sorts waves and cycle output deterministically; preserve sorting, de-duplication, and dangling-edge handling when editing the planner or `frontierPosition`.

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
