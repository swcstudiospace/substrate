<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/52)","sourcesHash":"17accb3d44265cd3e9d2a7a0ce563f88d17079918bf9dc629eb3baabfbca1f63","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts","packages/mcp-server/src/loop-transition-executor.ts","packages/mcp-server/src/loop-truth.ts"]} -->
# packages/mcp-server/src (32/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides pure loop utilities for replaying ledger transitions, comparing replayed and recorded state, and applying retention, retry, stuck-loop, schema, standby, trace, train, executor, and truth policies.

## Interface

- `packages/mcp-server/src/loop-replay.ts` exports `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, and `scheduledReplayFindings`; `packages/mcp-server/src/loop-replay-trace.ts` exports `digestOfState`, `replayTrace`, `checkCheckpoint`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT`, and `REPLAY_PAGE_MAX`.
- `packages/mcp-server/src/loop-replay-uniform.ts` exports `replayGraphUniform`; `packages/mcp-server/src/loop-trace.ts` exports `TRACE_LAYERS`, `classifyTraceRows`, `graphTrace`, and `graphNodeTrace`.
- `packages/mcp-server/src/loop-state-as-of.ts` exports `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, and `assembleAsOf`; `packages/mcp-server/src/loop-state-schema.ts` exports `CURRENT_STATE_SCHEMA`, `STATE_SCHEMA_V2`, `CURRENT_STATE_SCHEMA_MAJOR`, `SchemaVersionError`, `checkSchemaVersion`, and `migrateV1ToV2`.
- `packages/mcp-server/src/loop-retention.ts` exports `LEDGER_TTL`, `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, and `renderGrowthHealthSection`; `packages/mcp-server/src/loop-retry-policy.ts` exports `retryDecision` and its default constants; `packages/mcp-server/src/loop-stuck.ts` exports `detectStuckLoops`, `DEFAULT_LOOP_BACK_MAX`, and `DEFAULT_STUCK_SLA`.
- `packages/mcp-server/src/loop-swarm-feed.ts` exports `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `renderLaneRunStartBrief`, `recordSwarmLoopEvent`, and `graphHealthWithHostedTransitions`; `packages/mcp-server/src/loop-standby-proofs.ts` exports `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, and `runStandbyProofs`.
- `packages/mcp-server/src/loop-train.ts` exports `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`, `InMemoryTrainDriver`, `PostgresTrainDriver`, and `LoopTrain`; `packages/mcp-server/src/loop-transition-executor.ts` exports `createTransitionExecutor` and `createFencedTransitionExecutor`; `packages/mcp-server/src/loop-truth.ts` exports `resolveFrontier`, `steeringActionGate`, and `fallbackChain`.
- No callers outside the supplied files are shown; internal callers include `checkCheckpoint` calling `replayTrace`, `scheduledReplayFindings` calling `replayGraph` through `replayFindings`, and `replayGraphUniform` calling `replayGraph`, `diffReplay`, `projectWithDrift`, `toFrontierGraph`, and `frontier`.

## Contracts

- `replayGraph` sorts by `seq`, keeps the first duplicate, computes gaps over `0..max`, and applies only the contiguous prefix beginning at seq 0; `replayTrace` also keeps the first duplicate but applies steps across gaps, records gap, duplicate, `from-mismatch`, and illegal-transition findings, and sets `clean` only when findings are empty. `digestOfState` hashes SHA-256 over JSON of node-sorted `[node, state]` pairs; `checkCheckpoint` returns at most 20 differing nodes.
- `replayGraphUniform` keeps envelope and `f1:<​table>` sequence spaces separate, counts tee markers without folding them, compares F1 streams against ledger-latest state, and downgrades non-divergent streams with gaps or refused rows to `partial`; no replayable stream also yields `partial`.
- `parseCut` requires exactly one of `as_of` or `as_of_seq`, rejects future timestamp cuts, and `assembleAsOf` returns `as-of-unavailable` when truncated or when a timestamp cut uses events with `ingested_ms === null`; timestamp filtering excludes unstamped events rather than using `wall_ts`.
- `checkSchemaVersion` throws `SchemaVersionError` for non-strict versions or majors other than the current major; `migrateV1ToV2` converts major 1, copies major 2 after validation, and throws for other or malformed input. `retryDecision` returns escalation for invalid attempts or exhausted budgets and otherwise returns capped exponential delay with jitter.
- `detectStuckLoops` uses strict `>` comparisons, prioritises `loopback` over `sla`, and defaults missing history counts to 0. `swarmAssignmentToNodes` returns a typed `missing-graph-id` refusal when `graphId` is absent or empty; `recordSwarmLoopEvent` returns `unknown-origin-value` for stages outside its map.
- `LoopTrain.intake` recomputes closeout hashes, rejects mismatched presented hashes and same-key different-hash rows, and `buildRun` rejects empty closeout lists, duplicate closeouts, missing closeouts, non-hash hourly roots, and reused run ids with different joint roots. `createTransitionExecutor` caches only successful `fn` results and evicts oldest-first; `createFencedTransitionExecutor` evaluates the fence before deduplication on every call.
- `resolveFrontier` uses a cache hint only when present, not stale, and aged `0..maxStaleMs`; `steeringActionGate` uses the hint only when state and age are present and age is within range; `fallbackChain` skips throwing or nullish sources and returns the first other value, including falsy values.

## Connections

- `packages/mcp-server/src/loop-replay-trace.ts` depends on `node:crypto`, `./env-flag.ts`, and `./loop-phase-states.ts`; `packages/mcp-server/src/loop-replay-uniform.ts` depends on `../../graph/src/frontier.ts`, `./loop-event.ts`, `./loop-graph-query.ts`, and `./loop-replay.ts`.
- `packages/mcp-server/src/loop-state-as-of.ts` depends on `./loop-graph.ts`, `./loop-graph-query.ts`, `./memory-time-travel.ts`, and `./repo-scope.ts`; `packages/mcp-server/src/loop-state-schema.ts` depends on `zod`.
- `packages/mcp-server/src/loop-standby-proofs.ts` depends on `./loop-recall.ts` and `./loop-firehose.ts`; `packages/mcp-server/src/loop-trace.ts` depends on `./loop-event.ts`, `./loop-graph-query.ts`, and `./brief-loop-compose.ts`; `packages/mcp-server/src/loop-train.ts` depends on `bun` SQL, `node:crypto`, and `./loop-workbook-registry.ts`.
- `packages/mcp-server/src/loop-swarm-feed.ts` depends on `./loop-event.ts`, `./loop-wave-plan.ts`, `./loop-graph.ts`, `./loop-pstack.ts`, and `./loop-graph-query.ts`; `packages/mcp-server/src/loop-transition-executor.ts` type-imports fence types from `./loop-admission.ts`; `packages/mcp-server/src/loop-truth.ts` type-imports `Frontier` from `../../graph/src/frontier.ts`.

## Review notes

- Check changes to duplicate, gap, and first-sequence handling separately in `replayGraph` and `replayTrace`, because their post-gap behaviour differs; also check digest canonicalisation and the 20-node checkpoint cap.
- Check verdict changes in `replayGraphUniform` for stream separation, marker counting, refused rows, stored-frame seeding, and `partial` versus `matches`; in `loop-trace.ts`, check table-prefix classification, the `swarm.workbook` exception, pstack prefix detection, and tee-marker handling.
- Check train field names and canonical JSON ordering before changing hashes, and check that `anchor_record.submitted` remains literally `false` in constructed runs; check executor fence-before-cache ordering and failure non-caching.
- Check schema version constants against migration behaviour, retention blocking when verification fails or expiring days are unverified, growth projection use of 30-day months, and truth-policy treatment of stale, missing, negative-age, and falsy values.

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

- `packages/mcp-server/src/loop-replay-trace.ts`
- `packages/mcp-server/src/loop-replay-uniform.ts`
- `packages/mcp-server/src/loop-replay.ts`
- `packages/mcp-server/src/loop-retention.ts`
- `packages/mcp-server/src/loop-retry-policy.ts`
- `packages/mcp-server/src/loop-standby-proofs.ts`
- `packages/mcp-server/src/loop-state-as-of.ts`
- `packages/mcp-server/src/loop-state-schema.ts`
- `packages/mcp-server/src/loop-stuck.ts`
- `packages/mcp-server/src/loop-swarm-feed.ts`
- `packages/mcp-server/src/loop-trace.ts`
- `packages/mcp-server/src/loop-train.ts`
- `packages/mcp-server/src/loop-transition-executor.ts`
- `packages/mcp-server/src/loop-truth.ts`
