<!-- openwiki:v1 {"module":"packages/mcp-server/src (31/50)","sourcesHash":"07390c02f5197aba72b8c6edc9eb398fcd4f7a7e9bd7cab0c6967bc2d8f1b9eb","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts","packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts"]} -->
# packages/mcp-server/src (31/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure replay, trace, time-travel, retention, retry, health-proof, and lifecycle helpers for recorded loop graphs, plus the release-train closeout store.

Interface

- `packages/mcp-server/src/loop-replay.ts`: `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, `scheduledReplayFindings`, and types `ReplayEvent`, `ReplayState`, `ReplayDiff`, `ReplayFinding`.
- `packages/mcp-server/src/loop-replay-trace.ts`: `replayTrace`, `checkCheckpoint`, `digestOfState`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT`, `REPLAY_PAGE_MAX`, and types `ReplayInput`, `ReplayStep`, `Finding`, `Replay`, `CheckpointCheck`.
- `packages/mcp-server/src/loop-replay-uniform.ts`: `replayGraphUniform` and types `ReplayVerdict`, `EnvelopeReplay`, `F1StreamReplay`, `UniformReplayResult`, `FrontierSets`, `FrontierDiff`.
- `packages/mcp-server/src/loop-trace.ts`: `TRACE_LAYERS`, `classifyTraceRows`, `graphTrace`, `graphNodeTrace`, and trace/answer types.
- `packages/mcp-server/src/loop-state-as-of.ts`: `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, `assembleAsOf`, and cut/state/reply types.
- `packages/mcp-server/src/loop-retention.ts`: `LEDGER_TTL`, `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, `renderGrowthHealthSection`, and associated types.
- `packages/mcp-server/src/loop-retry-policy.ts`: `retryDecision`, default constants, and `RetryDecision`/option types.
- `packages/mcp-server/src/loop-standby-proofs.ts`: `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, `runStandbyProofs`, and verdict/run types.
- `packages/mcp-server/src/loop-state-schema.ts`: `CURRENT_STATE_SCHEMA`, `STATE_SCHEMA_V2`, `CURRENT_STATE_SCHEMA_MAJOR`, `SchemaVersionError`, `checkSchemaVersion`, `migrateV1ToV2`, `LoopStateV1`, `LoopStateV2`.
- `packages/mcp-server/src/loop-steering.ts`: `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, `sweepExpired`, status/refusal constants, and directive/result types.
- `packages/mcp-server/src/loop-stuck.ts`: `detectStuckLoops`, `DEFAULT_LOOP_BACK_MAX`, `DEFAULT_STUCK_SLA`, and stuck input/escalation types.
- `packages/mcp-server/src/loop-swarm-feed.ts`: `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `renderLaneRunStartBrief`, `recordSwarmLoopEvent`, `graphHealthWithHostedTransitions`, stage/digest constants, and related types.
- `packages/mcp-server/src/loop-train.ts`: `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`, `InMemoryTrainDriver`, `PostgresTrainDriver`, `LoopTrain`, action/entry-point constants, and closeout/run/citation/driver types. Within the shown code, callers of these exports outside the files are not visible; internal calls include `checkCheckpoint` calling `replayTrace`, `replayGraphUniform` calling `replayGraph`/`diffReplay`, and `assembleAsOf` calling `parseCut`/`stateAsOf`/`diffStates`.

Contracts

`replayGraph` in `packages/mcp-server/src/loop-replay.ts` sorts a copy by `seq`, keeps the first duplicate, reports every missing `seq` in `[0..max]`, and applies only the contiguous prefix from `seq 0`; `replayTrace` instead applies steps across gaps, keeps the first duplicate, emits sorted `gap`/`duplicate`/`from-mismatch`/`illegal` findings, sets `clean` only when findings are empty, and computes SHA-256 digests over node-sorted state. `legal` is `null` when either state is outside `isLoopPhaseState`. `checkCheckpoint` caps `differing` at 20 entries. In `packages/mcp-server/src/loop-replay-uniform.ts`, any state/frontier difference yields `differs`, otherwise gaps, refused rows, markers, or no streams yield `partial`, otherwise `matches`; tee markers and refused F1/envelope rows are counted, not folded, and F1 truth is built from latest ledger states per entity. `parseCut` requires exactly one of `as_of`/`as_of_seq`, rejects malformed, future, negative, or non-integer cuts, and `assembleAsOf` returns `as-of-unavailable` when truncated or when a timestamp cut has unstamped events. `checkSchemaVersion` throws `SchemaVersionError` for non-string, non-`x.y.z`, or different-major versions; `migrateV1ToV2` throws for unreadable, unknown-major, or malformed objects and returns a fresh v2 copy for valid v1/v2 input. `retryDecision` escalates for invalid attempts or `attempt >= maxAttempts`, otherwise returns capped exponential delay with jitter clamped to `[0,1]` and exponent clamped to 30. Steering functions return typed refusals for invalid input, duplicate ids, and illegal edges; `tryDeliver` checks expiry before phase gating, and `applied`/`expired` have no outgoing edges in `LEGAL_TRANSITIONS`. `planRetention` proposes `set-ttl` only when archive verification has no findings and every expiring day is in `verifiedDays`; the restart step always has status `owner-window`. `detectStuckLoops` uses strict `>` comparisons and prefers `loopback` when both signals breach. `swarmAssignmentToNodes` refuses an empty/missing `graphId` and de-duplicates `dependsOn` edges in input order. `LoopTrain.intake` throws `TrainError` for missing text, non-SHA-256 CI hashes, presented-hash mismatch, redaction-scan failure, or same key with a different closeout hash; `buildRun` rejects empty/duplicate closeout lists, unknown closeouts, non-hash hourly roots, and reused run ids with a different joint root, and always sets `anchor_record.submitted` to `false`; `citation` throws `io` if its constructed citation does not verify. `replayFindings`/`scheduledReplayFindings` catch errors, write one line to `process.stderr`, and return `[]`. `runStandbyProofs` stops after the first proof or consumer with `ok: false` or a throw.

Connections

`packages/mcp-server/src/loop-replay-trace.ts` depends on `node:crypto`, `./env-flag.ts`, and `./loop-phase-states.ts`. `packages/mcp-server/src/loop-replay-uniform.ts` depends on `../../graph/src/frontier.ts`, `./loop-event.ts`, `./loop-graph-query.ts`, and `./loop-replay.ts`. `packages/mcp-server/src/loop-trace.ts` depends on `./loop-event.ts`, `./loop-graph-query.ts`, and `./brief-loop-compose.ts`. `packages/mcp-server/src/loop-state-as-of.ts` depends on `./loop-graph.ts`, `./loop-graph-query.ts`, `./memory-time-travel.ts`, and `./repo-scope.ts`. `packages/mcp-server/src/loop-state-schema.ts` depends on `zod`. `packages/mcp-server/src/loop-standby-proofs.ts` depends on `./loop-recall.ts` and `./loop-firehose.ts`. `packages/mcp-server/src/loop-steering.ts` depends on `./loop-event.ts`. `packages/mcp-server/src/loop-swarm-feed.ts` depends on `./loop-event.ts`, `./loop-wave-plan.ts`, `./loop-graph.ts`, `./loop-pstack.ts`, and `./loop-graph-query.ts`. `packages/mcp-server/src/loop-train.ts` depends on `bun` `SQL`, `node:crypto`, and `./loop-workbook-registry.ts`. The other shown files state no imports: `packages/mcp-server/src/loop-replay.ts`, `packages/mcp-server/src/loop-retention.ts`, `packages/mcp-server/src/loop-retry-policy.ts`, and `packages/mcp-server/src/loop-stuck.ts`.

Review notes

Check that gap handling is not accidentally unified: `replayGraph` stops before the first gap while `replayTrace` continues and records a finding, and `replayGraphUniform` uses the former. Check duplicate handling, `throughSeq` filtering before duplicate detection, digest key ordering, and the 20-entry checkpoint cap. Check verdict precedence and counters (`refused`, `markers`, `other_rows`, `inferred`) when classification in `packages/mcp-server/src/loop-replay-uniform.ts` or `packages/mcp-server/src/loop-trace.ts` changes. Check timestamp-cut refusal paths, schema-major gating, steering edge/expiry ordering, stuck strict-threshold behavior, and any change to train field names, leaf ordering, or hash-pair construction, since those alter computed hashes.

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
