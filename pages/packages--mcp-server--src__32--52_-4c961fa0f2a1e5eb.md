<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/52)","sourcesHash":"07390c02f5197aba72b8c6edc9eb398fcd4f7a7e9bd7cab0c6967bc2d8f1b9eb","sourceSha":"2c719a0e3b5724a02e55ea07100f997b9736a6ad","sources":["packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts","packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts"]} -->
# packages/mcp-server/src (32/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure, mostly side-effect-free loop logic for replaying ledger events, reconstructing state at a cut, and checking retention, retry, steering, stuck, standby, trace and release-train rules.

## Interface

- `packages/mcp-server/src/loop-replay.ts`: `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, `scheduledReplayFindings`, plus `ReplayEvent`, `ReplayState`, `ReplayDiff`, `ReplayFinding` types.
- `packages/mcp-server/src/loop-replay-trace.ts`: `replayTrace`, `checkCheckpoint`, `digestOfState`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT`, `REPLAY_PAGE_MAX`, plus `ReplayInput`, `ReplayStep`, `Finding`, `Replay`, `CheckpointCheck`.
- `packages/mcp-server/src/loop-replay-uniform.ts`: `replayGraphUniform` and result types `UniformReplayResult`, `EnvelopeReplay`, `F1StreamReplay`, `FrontierSets`, `FrontierDiff`, `ReplayVerdict`.
- `packages/mcp-server/src/loop-state-as-of.ts`: `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, `assembleAsOf`.
- `packages/mcp-server/src/loop-state-schema.ts`: `CURRENT_STATE_SCHEMA`, `STATE_SCHEMA_V2`, `CURRENT_STATE_SCHEMA_MAJOR`, `SchemaVersionError`, `checkSchemaVersion`, `migrateV1ToV2`.
- `packages/mcp-server/src/loop-retention.ts`: `LEDGER_TTL`, `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, `renderGrowthHealthSection`.
- `packages/mcp-server/src/loop-retry-policy.ts`: `retryDecision` and `DEFAULT_MAX_ATTEMPTS`, `DEFAULT_BASE_MS`, `DEFAULT_CAP_MS`, `DEFAULT_JITTER`.
- `packages/mcp-server/src/loop-steering.ts`: `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, `sweepExpired`, status/refusal constants.
- `packages/mcp-server/src/loop-stuck.ts`: `detectStuckLoops`, `DEFAULT_LOOP_BACK_MAX`, `DEFAULT_STUCK_SLA`.
- `packages/mcp-server/src/loop-swarm-feed.ts`: `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `renderLaneRunStartBrief`, `recordSwarmLoopEvent`, `graphHealthWithHostedTransitions`, stage/digest constants.
- `packages/mcp-server/src/loop-standby-proofs.ts`: `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, `runStandbyProofs`.
- `packages/mcp-server/src/loop-trace.ts`: `TRACE_LAYERS`, `classifyTraceRows`, `graphTrace`, `graphNodeTrace`.
- `packages/mcp-server/src/loop-train.ts`: `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`, `InMemoryTrainDriver`, `PostgresTrainDriver`, `LoopTrain`.

Internal callers shown include `checkCheckpoint` calling `replayTrace`, `graphTrace`/`graphNodeTrace` calling `classifyTraceRows` and `projectWithDrift`, and `runStandbyProofs` calling injected proof and consumer functions.

## Contracts

`replayGraph` sorts a copy by `seq`, keeps the first duplicate, applies only the contiguous prefix from `seq 0`, and reports all gaps in `[0..max]`. `replayTrace` instead applies across gaps, keeps the first duplicate, records `gap`/`duplicate`/`from-mismatch`/`illegal` findings sorted by `seq` then kind, and sets `clean` only when `findings` is empty. Its digest is SHA-256 over sorted `[node, state]` pairs. `checkCheckpoint` caps `differing` at 20 entries.

`replayGraphUniform` keeps envelope and `f1:<​table>` streams separate, counts tee markers without folding them, and maps any diff to `differs`, otherwise gaps/refused rows or markers to `partial`, otherwise `matches`; with no streams the overall verdict is `partial`.

`parseCut` requires exactly one of `as_of`/`as_of_seq`, rejects future timestamps and negative or non-integer seqs. `assembleAsOf` returns `as-of-unavailable` when truncated, or when a timestamp cut is used and any event lacks `ingested_ms`. Timestamp filtering uses `ingested_ms`, never `wall_ts`.

`checkSchemaVersion` throws `SchemaVersionError` for non-string, malformed or different-major versions. `migrateV1ToV2` accepts major 1 or 2 only, validates shape with zod schemas, copies records, and returns v2 input as a fresh equal copy.

`planRetention` proposes `set-ttl` only when archive verification passes and every expiring day is in `verifiedDays`; `restart` is always `owner-window`. `applySweepUnderGuard` builds the apply list from the dry-run classes in order and retains `dryRun.text` verbatim. `projectGrowth` returns null exhaustion for non-positive growth when not already full, and `0`/now when `usedGb >= capacityGb`.

`retryDecision` escalates for non-integer or negative `attempt` and for `attempt >= maxAttempts`; otherwise delay is `min(capMs, baseMs * 2^min(attempt,30))` scaled by clamped jitter and rounded. Steering enforces `issued -> delivered|expired`, `delivered -> acknowledged`, `acknowledged -> applied`, with terminal `applied`/`expired`; `tryDeliver` checks expiry before the phase gate. `detectStuckLoops` escalates only on strict `>` thresholds, preferring `loopback` when both fire.

`swarmAssignmentToNodes` refuses a missing/empty `graphId` with `missing-graph-id` and de-duplicates `dependsOn` edges in order. `recordSwarmLoopEvent` refuses unknown stages with `unknown-origin-value`. Train intake recomputes the closeout hash, refuses mismatched presented hashes and different-hash re-intake, and `buildRun` sorts closeouts by `(project, milestone)`, appends the hourly root last, and always creates `submitted: false`.

## Connections

`packages/mcp-server/src/loop-replay-trace.ts` imports `node:crypto`, `./env-flag.ts` and `./loop-phase-states.ts`. `packages/mcp-server/src/loop-replay-uniform.ts` imports `../../graph/src/frontier.ts`, `./loop-graph-query.ts`, `./loop-replay.ts` and `./loop-event.ts` types. `packages/mcp-server/src/loop-state-as-of.ts` imports `./loop-graph.ts`, `./loop-graph-query.ts`, `./memory-time-travel.ts` and `./repo-scope.ts`. `packages/mcp-server/src/loop-state-schema.ts` imports `zod`. `packages/mcp-server/src/loop-standby-proofs.ts` imports `./loop-recall.ts` and `./loop-firehose.ts`. `packages/mcp-server/src/loop-trace.ts` imports `./loop-event.ts`, `./loop-graph-query.ts` and `./brief-loop-compose.ts`. `packages/mcp-server/src/loop-train.ts` imports `bun` `SQL`, `node:crypto` and `./loop-workbook-registry.ts`.

## Review notes

Check the differing gap semantics between `replayGraph` (stops) and `replayTrace` (continues) when changing either. Check digest inputs, verdict precedence, the 20-entry checkpoint cap, and that refused or marker rows are never folded in uniform replay and trace. Check fail-open catches in `replayFindings`, `scheduledReplayFindings`, `proofFirehosePaused`, `proofRecallDegraded` and `runStandbyProofs`, which log or return verdicts instead of throwing. Check that `LoopTrain` redaction scanning, driver cloning and `ON CONFLICT DO NOTHING` re-reads preserve immutability, and that Postgres SQL errors are wrapped as `TrainError` with rule `io`.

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
