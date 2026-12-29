<!-- openwiki:v1 {"module":"packages/mcp-server/src (32/51)","sourcesHash":"07390c02f5197aba72b8c6edc9eb398fcd4f7a7e9bd7cab0c6967bc2d8f1b9eb","sourceSha":"d8fb36e46a6dd14ab516d355bad51b6ebfc2364a","sources":["packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts","packages/mcp-server/src/loop-steering.ts","packages/mcp-server/src/loop-stuck.ts","packages/mcp-server/src/loop-swarm-feed.ts","packages/mcp-server/src/loop-trace.ts","packages/mcp-server/src/loop-train.ts"]} -->
# packages/mcp-server/src (32/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This collection of modules provides pure, deterministic replay, time-travel, classification, and auxiliary policy logic for loop graphs, plus release-train Merkle citations.

## Interface

`packages/mcp-server/src/loop-replay.ts` exports `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, and `scheduledReplayFindings`. `packages/mcp-server/src/loop-replay-trace.ts` exports `digestOfState`, `replayTrace`, `checkCheckpoint`, `loopReplayFromEnv`, `REPLAY_PAGE_DEFAULT` (50), and `REPLAY_PAGE_MAX` (200); `checkCheckpoint` calls `replayTrace` internally. `packages/mcp-server/src/loop-replay-uniform.ts` exports `replayGraphUniform`, which calls `replayGraph`, `diffReplay`, `projectWithDrift`, `toFrontierGraph`, `transitionEventsFromLedger`, and `frontier`. `packages/mcp-server/src/loop-state-as-of.ts` exports `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, and `assembleAsOf`. `packages/mcp-server/src/loop-trace.ts` exports `TRACE_LAYERS`, `classifyTraceRows`, `graphTrace`, and `graphNodeTrace`, both of which call `classifyTraceRows` and `projectWithDrift`. `packages/mcp-server/src/loop-retention.ts` exports `LEDGER_TTL` (`"180d"`), `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, and `renderGrowthHealthSection`. `packages/mcp-server/src/loop-retry-policy.ts` exports `retryDecision` and its `DEFAULT_*` constants. `packages/mcp-server/src/loop-state-schema.ts` exports `CURRENT_STATE_SCHEMA` (`"1.0.0"`), `STATE_SCHEMA_V2` (`"2.0.0"`), `SchemaVersionError`, `checkSchemaVersion`, and `migrateV1ToV2`. `packages/mcp-server/src/loop-steering.ts` exports `issueDirective`, `tryDeliver`, `transitionDirective`, `acknowledgeDirective`, `applyDirective`, and `sweepExpired`. `packages/mcp-server/src/loop-stuck.ts` exports `detectStuckLoops`, `DEFAULT_LOOP_BACK_MAX`, and `DEFAULT_STUCK_SLA`. `packages/mcp-server/src/loop-swarm-feed.ts` exports `swarmAssignmentToNodes`, `delegationFromFrontier`, `resolveWorkbookDigest`, `laneRunStartBrief`, `renderLaneRunStartBrief`, `recordSwarmLoopEvent`, and `graphHealthWithHostedTransitions`. `packages/mcp-server/src/loop-standby-proofs.ts` exports `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, and `runStandbyProofs`, calling `ingestFirehose` and `buildRecallPack`. `packages/mcp-server/src/loop-train.ts` exports `canonicalJson`, `closeoutHashOf`, `jointRootOf`, `inclusionProofOf`, `verifyTrainCitation`, `TrainError`, `InMemoryTrainDriver`, `PostgresTrainDriver`, and `LoopTrain` with `intake`, `buildRun`, and `citation`. No external callers are shown in the given sources.

## Contracts

`replayGraph` sorts by `seq` without mutating input, keeps the first event per duplicate `seq`, applies only the contiguous prefix from `seq` 0, and reports all missing seqs in `gaps`. `replayTrace` also keeps first-per-`seq`, but applies steps across gaps, recording `gap`, `duplicate`, `from-mismatch`, and `illegal` findings, sorting findings by `seq` then `kind`, setting `clean` only when `findings` is empty, and computing digests via `digestOfState` over sorted node keys. `checkCheckpoint` caps `differing` at 20 entries. `replayGraphUniform` never merges envelope and `f1:<​table>` seq spaces, counts tee markers and refused rows without folding them, and returns `partial` when gaps, refusals, markers, or no streams bound the result, `differs` on any state or frontier diff, else `matches`. `parseCut` requires exactly one of `as_of`/`as_of_seq`; `assembleAsOf` returns `as-of-unavailable` when `truncated` or when a timestamp cut has unstamped events. `verifyRetentionArchive` flags missing or root-mismatched anchored hours; `planRetention` blocks `set-ttl` unless verification passes and every expiring day is verified, and always marks `restart` as `owner-window`. `retryDecision` never throws: invalid `attempt` or `attempt >= maxAttempts` yields escalation, otherwise exponential backoff capped and jittered. `checkSchemaVersion` and `migrateV1ToV2` throw `SchemaVersionError` on unreadable, unknown-major, or malformed input; `migrateV1ToV2` copies fields and returns v2 input as a fresh equal copy. Steering functions return typed refusals with closed codes instead of throwing for invalid input, duplicate ids, and illegal transitions; `tryDeliver` checks expiry before the phase gate. `detectStuckLoops` escalates only on strict `>` thresholds, preferring `loopback` when both breach. `swarmAssignmentToNodes` refuses envelopes without a non-empty `graphId` and de-duplicates `depends` edges in envelope order. `proofRecallDegraded` and `runStandbyProofs` contain throws and abort on the first `ok: false` verdict, throwing proof, or throwing consumer. `LoopTrain.intake` and `buildRun` throw `TrainError` with rule `digest_mismatch`, `immutable`, `not_found`, `bad_request`, `redaction_refused`, or `io`; re-intake or rebuild with identical content returns the existing row, and `citation` self-verifies via `verifyTrainCitation` before returning. `replayFindings` and `scheduledReplayFindings` catch errors, write one line to `process.stderr`, and return `[]`.

## Connections

`packages/mcp-server/src/loop-replay-trace.ts` depends on `node:crypto`, `./env-flag.ts`, and `./loop-phase-states.ts`. `packages/mcp-server/src/loop-replay-uniform.ts` depends on `../../graph/src/frontier.ts`, `./loop-event.ts`, `./loop-graph-query.ts`, and `./loop-replay.ts`. `packages/mcp-server/src/loop-state-as-of.ts` depends on `./loop-graph.ts`, `./loop-graph-query.ts`, `./memory-time-travel.ts`, and `./repo-scope.ts`. `packages/mcp-server/src/loop-trace.ts` depends on `./loop-event.ts`, `./loop-graph-query.ts`, and `./brief-loop-compose.ts`. `packages/mcp-server/src/loop-steering.ts` depends on `./loop-event.ts`; `packages/mcp-server/src/loop-swarm-feed.ts` on `./loop-event.ts`, `./loop-wave-plan.ts`, `./loop-graph.ts`, `./loop-pstack.ts`, and `./loop-graph-query.ts`. `packages/mcp-server/src/loop-standby-proofs.ts` depends on `./loop-recall.ts` and `./loop-firehose.ts`. `packages/mcp-server/src/loop-state-schema.ts` depends on `zod`. `packages/mcp-server/src/loop-train.ts` depends on `bun` `SQL`, `node:crypto`, and `./loop-workbook-registry.ts` (`scanWorkbook`). `packages/mcp-server/src/loop-replay.ts`, `packages/mcp-server/src/loop-retention.ts`, `packages/mcp-server/src/loop-retry-policy.ts`, and `packages/mcp-server/src/loop-stuck.ts` import nothing in the given sources.

## Review notes

Check seq handling separately in `replayGraph` (stops at first gap) versus `replayTrace` (continues past gaps); a change to one does not imply the other. Check that `digestOfState` and `canonicalJson` key ordering stay canonical, since digests and closeout hashes depend on byte-exact serialization. Check that `replayGraphUniform` keeps envelope, F1, marker, and other-row accounting disjoint and that `verdictFor` ordering (diff, then gaps/refusals) is preserved. Check timestamp cuts in `packages/mcp-server/src/loop-state-as-of.ts` still use `ingested_ms`, not `wall_ts`, and that refusal on truncated or unstamped input is not weakened. Check `LoopTrain` driver parity between `InMemoryTrainDriver` and `PostgresTrainDriver` (insert-returns-boolean, clone-on-copy, sort orders) and that `submitted: false` is unchanged. Check steering and schema changes against their closed code sets and terminal states, and standby-proof changes against the abort-on-first-failure ordering in `runStandbyProofs`.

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
