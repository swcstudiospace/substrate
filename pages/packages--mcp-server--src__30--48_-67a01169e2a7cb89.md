<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/48)","sourcesHash":"1a3f1bbd7c7dabf43fe6de2dd59e265f01a1e0963690533961cb15aca77a4730","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts","packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts"]} -->
# packages/mcp-server/src (30/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure, mostly side-effect-free loop logic for replaying ledger transitions, tracing and classifying ledger rows, checking state at a cut, and governing steering, retry, retention, stuck detection, swarm delegation, and release-train proofs.

## Interface

`packages/mcp-server/src/loop-replay.ts` exports `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, and `scheduledReplayFindings`. `packages/mcp-server/src/loop-replay-trace.ts` exports `digestOfState`, `replayTrace`, `checkCheckpoint`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT`, and `REPLAY_PAGE_MAX`; `checkCheckpoint` calls `replayTrace` with `throughSeq`. `packages/mcp-server/src/loop-replay-uniform.ts` exports `replayGraphUniform`, which calls `replayGraph` and `diffReplay`. `packages/mcp-server/src/loop-trace.ts` exports `TRACE_LAYERS`, `classifyTraceRows`, `graphTrace`, and `graphNodeTrace`. `packages/mcp-server/src/loop-state-as-of.ts` exports `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, and `assembleAsOf`. `packages/mcp-server/src/loop-steering.ts` exports `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, and `sweepExpired`. `packages/mcp-server/src/loop-retry-policy.ts` exports `retryDecision` and its defaults. `packages/mcp-server/src/loop-stuck.ts` exports `detectStuckLoops`. `packages/mcp-server/src/loop-state-schema.ts` exports `checkSchemaVersion`, `migrateV1ToV2`, and `SchemaVersionError`. `packages/mcp-server/src/loop-retention.ts` exports `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, and `renderGrowthHealthSection`. `packages/mcp-server/src/loop-standby-proofs.ts` exports `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, and `runStandbyProofs`. `packages/mcp-server/src/loop-swarm-feed.ts` exports `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `recordSwarmLoopEvent`, and `graphHealthWithHostedTransitions`. `packages/mcp-server/src/loop-train.ts` exports `LoopTrain`, `InMemoryTrainDriver`, `PostgresTrainDriver`, `TrainError`, and joint-tree helpers including `jointRootOf`, `inclusionProofOf`, and `verifyTrainCitation`.

## Contracts

`replayGraph` sorts by `seq`, keeps the first event for a duplicate `seq`, computes gaps over `[0..max]`, and stops applying at the first missing `seq`. `replayTrace` also keeps the first duplicate but applies steps across gaps, records `gap`, `duplicate`, `from-mismatch`, and `illegal` findings, and sets `clean` only when `findings` is empty. Its `legal` is `null` when either state is outside `isLoopPhaseState`. `digestOfState` hashes sorted node keys with SHA-256. `replayGraphUniform` keeps envelope and `f1:<​table>` streams separate, never folds tee markers, and returns `differs` before `partial` before `matches`. `parseCut` requires exactly one of `as_of` or `as_of_seq`; `eventsInCut` filters timestamp cuts by `ingested_ms`, excluding `null`. `assembleAsOf` returns `as-of-unavailable` when truncated or when a timestamp cut has unstamped events. `retryDecision` escalates for non-integer or negative attempts and for `attempt >= maxAttempts`. Steering allows only `issued→delivered|expired`, `delivered→acknowledged`, and `acknowledged→applied`; other edges return typed refusals. `checkSchemaVersion` and `migrateV1ToV2` throw `SchemaVersionError` for unreadable, malformed, or non-1/non-2 majors. `planRetention` blocks `set-ttl` when archive verification fails or an expiring day is unverified, and always marks restart `owner-window`. `LoopTrain.intake` and `buildRun` throw `TrainError` with `immutable` when an existing key has different content.

## Connections

`loop-replay-trace.ts` depends on `node:crypto` and `loop-phase-states.ts`. `loop-replay-uniform.ts` depends on `../../graph/src/frontier.ts`, `loop-event.ts`, `loop-graph-query.ts`, and `loop-replay.ts`. `loop-trace.ts` depends on `loop-event.ts`, `loop-graph-query.ts`, and `brief-loop-compose.ts`. `loop-state-as-of.ts` depends on `loop-graph.ts`, `loop-graph-query.ts`, `memory-time-travel.ts`, and `repo-scope.ts`. `loop-standby-proofs.ts` depends on `loop-recall.ts` and `loop-firehose.ts`. `loop-swarm-feed.ts` depends on `loop-event.ts`, `loop-wave-plan.ts`, `loop-graph.ts`, `loop-pstack.ts`, and `loop-graph-query.ts`. `loop-train.ts` depends on `bun` SQL, `node:crypto`, and `loop-workbook-registry.ts`. `loop-state-schema.ts` depends on `zod`.

## Review notes

Check that duplicate, gap, and prefix-stop semantics remain distinct between `loop-replay.ts` and `loop-replay-trace.ts`. Check that uniform replay never merges sequence spaces and never folds refused rows or markers. Check that timestamp cuts still use ingest time rather than `wall_ts`, and that truncated or unstamped cases still return `as-of-unavailable`. Check steering timestamps, expiry ordering in `tryDeliver`, and terminal-state refusals. Check train field names, canonical JSON, leaf ordering, and proof generation together, since changing any one changes hashes or citations.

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
- `packages/mcp-server/src/loop-steering.ts`
- `packages/mcp-server/src/loop-stuck.ts`
- `packages/mcp-server/src/loop-swarm-feed.ts`
- `packages/mcp-server/src/loop-trace.ts`
- `packages/mcp-server/src/loop-train.ts`
