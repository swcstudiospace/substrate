<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/49)","sourcesHash":"a86918efa945ca82813b1aaf18a0baa8134359124fa26321251a55303956e36a","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts","packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts"]} -->
# packages/mcp-server/src (30/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` provides pure loop-state utilities for batching, replaying, checkpointing, scheduling, recalling, and reporting on GSPL loop transitions without performing I/O itself.

## Interface

- `packages/mcp-server/src/loop-notary.ts`: exports `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, `anchorRecord`, and types `LoopTransition`, `GatePhase`, `GateBatch`, `LoopAnchorRecord`.
- `packages/mcp-server/src/loop-ops-receipts.ts`: exports `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsDigest`, `renderLoopOpsInstallNote`, `LOOP_OPS_INSTALL_COMMANDS`, `LOOP_OPS_INSTALL_STATE`, and digest/night types.
- `packages/mcp-server/src/loop-phase-checkpoint.ts`: exports `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, `resumeFrom`, `LOOP_PHASE_SNAPSHOT_ACTION`, `CHECKPOINT_MODES`, `SNAPSHOT_MAX_NODES`, `RESUME_GAPS_MAX`.
- `packages/mcp-server/src/loop-phase-snapshot.ts`: exports `snapshotState`, `restoreSnapshot`, `SnapshotError`, `PhaseSnapshotSchema`, `SNAPSHOT_VERSION`, `SNAPSHOT_INITIAL_CURSOR`.
- `packages/mcp-server/src/loop-phase-states.ts`: exports `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `isLoopPhaseState`, `isValidTransition`, `transitionError`, `LOOP_PHASE_TRANSITION_ERROR_CODE`.
- `packages/mcp-server/src/loop-phase-scheduler.ts`: exports `readySet`, `findCycle`. `packages/mcp-server/src/loop-phase-templates.ts`: exports `PHASE_TEMPLATES`, `instantiateTemplate`, `TemplateError`. `packages/mcp-server/src/loop-phase-trace.ts`: exports `phaseSpan`.
- `packages/mcp-server/src/loop-projection.ts`: exports `enrichNodeMetadata`, `PLAN_EVIDENCE_REF_PREFIX`. `packages/mcp-server/src/loop-pstack.ts`: exports `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, hosted-origin helpers including `validateHostedOrigin`, `parseHostedActor`, `recordPstackLoopEvent`.
- `packages/mcp-server/src/loop-recall.ts`: exports `buildRecallPack`. `packages/mcp-server/src/loop-recall-cache.ts`: exports `getRecallPackCached`, `invalidateRecallCaches`. `packages/mcp-server/src/loop-recovery.ts`: exports `recoverFromFailure`.
- `packages/mcp-server/src/loop-replay.ts`: exports `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, `scheduledReplayFindings`. `packages/mcp-server/src/loop-replay-fast.ts`: exports `takeSnapshot`, `replayFromSnapshot`, `briefReplayFindings`. `packages/mcp-server/src/loop-replay-trace.ts`: exports `replayTrace`, `checkCheckpoint`, `digestOfState`, `loopReplayFromEnv`. `packages/mcp-server/src/loop-replay-uniform.ts`: exports `replayGraphUniform`.
- `packages/mcp-server/src/loop-retention.ts`: exports `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, `renderGrowthHealthSection`, `LEDGER_TTL`. `packages/mcp-server/src/loop-retry-policy.ts`: exports `retryDecision` and defaults. `packages/mcp-server/src/loop-standby-proofs.ts`: exports `proofFirehosePaused`, `proofRecallDegraded`, `proofHealthSurface`, `renderHealthHeadline`, `runStandbyProofs`.
- `packages/mcp-server/src/loop-state-as-of.ts`: exports `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, `assembleAsOf`. `packages/mcp-server/src/loop-state-schema.ts`: exports `checkSchemaVersion`, `migrateV1ToV2`, `SchemaVersionError`, `CURRENT_STATE_SCHEMA`, `STATE_SCHEMA_V2`.

## Contracts

- `batchGateTransitions` in `packages/mcp-server/src/loop-notary.ts` closes a batch only at `verify`/`ship`, drops trailing open batches, and returns `[]` for empty input; `gateBatchRoot` throws on empty `records` and sorts leaves by parsed `seq`, then leaf string. `computeLoopOpsDigest` in `packages/mcp-server/src/loop-ops-receipts.ts` yields `no-data` when no night is present, `attention` for failures, missed hours, or absent nights, otherwise `pass`.
- `restoreSnapshot` in `packages/mcp-server/src/loop-phase-snapshot.ts` returns a whole `{state, cursor}` or throws `SnapshotError`; `snapshotState` also throws `SnapshotError` on invalid input. `buildSnapshotNote` in `packages/mcp-server/src/loop-phase-checkpoint.ts` returns `null` when `through_seq` is null, node count is zero or above `SNAPSHOT_MAX_NODES`, or `snapshotState` throws `SnapshotError`; `parseSnapshotNote` returns `null` for mismatched action/graph or unrestorable snapshots. `resumeFrom` deduplicates tail `seq` first-wins, records gaps capped by `RESUME_GAPS_MAX`, and sets `complete` only when `gaps` is empty.
- `readySet`/`findCycle` in `packages/mcp-server/src/loop-phase-scheduler.ts` ignore non-string/empty node ids and edges to unknown nodes, collapse duplicates, sort outputs, and do not mutate inputs. `instantiateTemplate` in `packages/mcp-server/src/loop-phase-templates.ts` throws `TemplateError` for unknown name, version mismatch, or missing/empty/non-string required input, and copies `steps`.
- `pstackToLoopTransition` in `packages/mcp-server/src/loop-pstack.ts` throws on an unmapped host state, whereas `recordPstackLoopEvent` returns `{type:"refused"}` with code `unknown-origin-value`; `validateHostedOrigin` returns `unknown-origin` refusals for non-`swarm`/`pstack` origins.
- `recoverFromFailure` in `packages/mcp-server/src/loop-recovery.ts` calls `apply` before `buildPack`, returns `{recovered:false}` on any throw, and never throws. `replayGraph` in `packages/mcp-server/src/loop-replay.ts` sorts, deduplicates first-wins, applies only the contiguous prefix from `seq 0`, and lists all missing `seq` in `[0..max]`; `replayFromSnapshot` in `packages/mcp-server/src/loop-replay-fast.ts` applies only the contiguous tail after `snapshot.lastSeq`. `replayTrace` in `packages/mcp-server/src/loop-replay-trace.ts` instead applies steps across gaps while emitting `gap`, `duplicate`, `from-mismatch`, and `illegal` findings, with `clean` true only when `findings` is empty.
- `parseCut` in `packages/mcp-server/src/loop-state-as-of.ts` requires exactly one of `as_of`/`as_of_seq`, rejects future/invalid timestamps and negative/non-integer seq; `assembleAsOf` refuses truncated fetches and timestamp cuts with unstamped events. `checkSchemaVersion`/`migrateV1ToV2` in `packages/mcp-server/src/loop-state-schema.ts` throw `SchemaVersionError` for unreadable, malformed, or non-1/non-2-major state; v2 input is returned as a fresh copy.

## Connections

- `packages/mcp-server/src/loop-notary.ts` depends on `bytesToHex`/`merkleRoot` from `@​substrate/ledger` and types from `packages/mcp-server/src/loop-event.ts`. `packages/mcp-server/src/loop-phase-snapshot.ts` and `packages/mcp-server/src/loop-state-schema.ts` depend on `zod`; `packages/mcp-server/src/loop-phase-checkpoint.ts` and `packages/mcp-server/src/loop-replay-trace.ts` use `node:crypto`.
- `packages/mcp-server/src/loop-projection.ts` depends on `TERMINAL_STATES` from `packages/graph/src/frontier.ts`, `LOOP_PHASES` from `packages/mcp-server/src/loop-event.ts`, and types from `packages/mcp-server/src/loop-graph.ts`. `packages/mcp-server/src/loop-replay-uniform.ts` depends on `frontier` from `packages/graph/src/frontier.ts` plus `packages/mcp-server/src/loop-graph-query.ts` and `packages/mcp-server/src/loop-replay.ts`.
- Internal chains include `packages/mcp-server/src/loop-phase-checkpoint.ts` → `packages/mcp-server/src/loop-phase-snapshot.ts`/`packages/mcp-server/src/loop-state-as-of.ts`, `packages/mcp-server/src/loop-state-as-of.ts` → `packages/mcp-server/src/loop-graph.ts`/`packages/mcp-server/src/loop-graph-query.ts`/`packages/mcp-server/src/memory-time-travel.ts`, `packages/mcp-server/src/loop-recall-cache.ts` → `packages/mcp-server/src/loop-recall.ts`, and `packages/mcp-server/src/loop-standby-proofs.ts` → `packages/mcp-server/src/loop-recall.ts`/`packages/mcp-server/src/loop-firehose.ts`.

## Review notes

- Check deterministic ordering wherever roots, digests, or sorted outputs change: leaf sort in `packages/mcp-server/src/loop-notary.ts`, key sort in `packages/mcp-server/src/loop-phase-snapshot.ts`, canonical state digest in `packages/mcp-server/src/loop-replay-trace.ts`, and transition ordering in `packages/mcp-server/src/loop-projection.ts`.
- Check gap semantics per caller: `replayGraph`/`replayFromSnapshot` stop at the first gap, `replayTrace` continues with findings, `resumeFrom` still applies later tail events, and `replayGraphUniform` downgrades to `partial`/`differs` rather than treating a bounded fold as `matches`.
- Check fail-open versus throw/refusal boundaries: `recoverFromFailure`, `replayFindings`, `scheduledReplayFindings`, `briefReplayFindings` swallow errors into empty/false results, while `gateBatchRoot`, `snapshotState`, `restoreSnapshot`, `instantiateTemplate`, `pstackToLoopTransition`, and schema functions throw typed or plain errors.
- Check `packages/mcp-server/src/loop-recall-cache.ts` invalidation against global, per-graph, caller-version, string-key, and pre-`kind` object-key paths, and that a builder throwing or invalidation during build leaves no stale entry served.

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

- `packages/mcp-server/src/loop-notary.ts`
- `packages/mcp-server/src/loop-ops-receipts.ts`
- `packages/mcp-server/src/loop-phase-checkpoint.ts`
- `packages/mcp-server/src/loop-phase-scheduler.ts`
- `packages/mcp-server/src/loop-phase-snapshot.ts`
- `packages/mcp-server/src/loop-phase-states.ts`
- `packages/mcp-server/src/loop-phase-templates.ts`
- `packages/mcp-server/src/loop-phase-trace.ts`
- `packages/mcp-server/src/loop-projection.ts`
- `packages/mcp-server/src/loop-pstack.ts`
- `packages/mcp-server/src/loop-recall-cache.ts`
- `packages/mcp-server/src/loop-recall.ts`
- `packages/mcp-server/src/loop-recovery.ts`
- `packages/mcp-server/src/loop-replay-fast.ts`
- `packages/mcp-server/src/loop-replay-trace.ts`
- `packages/mcp-server/src/loop-replay-uniform.ts`
- `packages/mcp-server/src/loop-replay.ts`
- `packages/mcp-server/src/loop-retention.ts`
- `packages/mcp-server/src/loop-retry-policy.ts`
- `packages/mcp-server/src/loop-standby-proofs.ts`
- `packages/mcp-server/src/loop-state-as-of.ts`
- `packages/mcp-server/src/loop-state-schema.ts`
