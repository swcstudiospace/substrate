<!-- openwiki:v1 {"module":"packages/mcp-server/src (30/49)","sourcesHash":"24a7f8409d55f3baaed4d1d46013608f81ae0475c44f429158f0f5171223bb12","sourceSha":"b128a95d61b4f4f78008cae3ef044cf2c984f6e9","sources":["packages/mcp-server/src/loop-notary.ts","packages/mcp-server/src/loop-ops-receipts.ts","packages/mcp-server/src/loop-phase-checkpoint.ts","packages/mcp-server/src/loop-phase-scheduler.ts","packages/mcp-server/src/loop-phase-snapshot.ts","packages/mcp-server/src/loop-phase-states.ts","packages/mcp-server/src/loop-phase-templates.ts","packages/mcp-server/src/loop-phase-trace.ts","packages/mcp-server/src/loop-projection.ts","packages/mcp-server/src/loop-pstack.ts","packages/mcp-server/src/loop-recall-cache.ts","packages/mcp-server/src/loop-recall.ts","packages/mcp-server/src/loop-recovery.ts","packages/mcp-server/src/loop-replay-fast.ts","packages/mcp-server/src/loop-replay-trace.ts","packages/mcp-server/src/loop-replay-uniform.ts","packages/mcp-server/src/loop-replay.ts","packages/mcp-server/src/loop-retention.ts","packages/mcp-server/src/loop-retry-policy.ts","packages/mcp-server/src/loop-standby-proofs.ts","packages/mcp-server/src/loop-state-as-of.ts","packages/mcp-server/src/loop-state-schema.ts"]} -->
# packages/mcp-server/src (30/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides pure loop-state helpers for batching, replay, snapshots, recall, scheduling, and operational reporting over recorded loop transitions.

## Interface

- `packages/mcp-server/src/loop-notary.ts`: `canonicalLeaf`, `batchGateTransitions`, `gateBatchRoot`, `anchorRecord`; types `LoopTransition`, `GatePhase`, `GateBatch`, `LoopAnchorRecord`.
- `packages/mcp-server/src/loop-ops-receipts.ts`: `computeLoopOpsDigest`, `renderLoopOpsSummary`, `renderLoopOpsDigest`, `renderLoopOpsInstallNote`, `LOOP_OPS_INSTALL_COMMANDS`, `LOOP_OPS_INSTALL_STATE`; associated night, row, and digest types.
- `packages/mcp-server/src/loop-phase-checkpoint.ts`: `parseCheckpointMode`, `snapshotSession`, `buildSnapshotNote`, `parseSnapshotNote`, `resumeFrom`; constants `LOOP_PHASE_SNAPSHOT_ACTION`, `CHECKPOINT_MODES`, `SNAPSHOT_MAX_NODES`, `RESUME_GAPS_MAX`.
- `packages/mcp-server/src/loop-phase-scheduler.ts`: `readySet`, `findCycle`.
- `packages/mcp-server/src/loop-phase-snapshot.ts`: `snapshotState`, `restoreSnapshot`, `SnapshotError`, `SNAPSHOT_VERSION`, `SNAPSHOT_INITIAL_CURSOR`, `PhaseSnapshotSchema`.
- `packages/mcp-server/src/loop-phase-states.ts`: `LOOP_PHASE_STATES`, `PHASE_TRANSITIONS`, `isLoopPhaseState`, `isValidTransition`, `transitionError`.
- `packages/mcp-server/src/loop-phase-templates.ts`: `PHASE_TEMPLATES`, `instantiateTemplate`, `TemplateError`.
- `packages/mcp-server/src/loop-phase-trace.ts`: `phaseSpan`; event, attribute, and span types.
- `packages/mcp-server/src/loop-projection.ts`: `enrichNodeMetadata`, `PLAN_EVIDENCE_REF_PREFIX`, metadata types.
- `packages/mcp-server/src/loop-pstack.ts`: `classifyPstack`, `gatePendingFor`, `pstackToLoopTransition`, `isHostedOrigin`, `hostedActor`, `validateHostedOrigin`, `parseHostedActor`, `recordPstackLoopEvent`, plus hosted-origin constants and types.
- `packages/mcp-server/src/loop-recall.ts`: `buildRecallPack`. `packages/mcp-server/src/loop-recall-cache.ts`: `getRecallPackCached`, `invalidateRecallCaches`. `packages/mcp-server/src/loop-recovery.ts`: `recoverFromFailure`.
- `packages/mcp-server/src/loop-replay.ts`: `replayGraph`, `diffReplay`, `replayAnchorCheck`, `replayFindings`, `scheduledReplayFindings`. `packages/mcp-server/src/loop-replay-fast.ts`: `takeSnapshot`, `replayFromSnapshot`, `briefReplayFindings`. `packages/mcp-server/src/loop-replay-trace.ts`: `replayTrace`, `checkCheckpoint`, `digestOfState`, `loopReplayFromEnv`. `packages/mcp-server/src/loop-replay-uniform.ts`: `replayGraphUniform`.
- `packages/mcp-server/src/loop-retention.ts`: `verifyRetentionArchive`, `planRetention`, `applySweepUnderGuard`, `projectGrowth`, `renderGrowthHealthSection`, `LEDGER_TTL`.
- `packages/mcp-server/src/loop-retry-policy.ts`: `retryDecision` and default constants. `packages/mcp-server/src/loop-standby-proofs.ts`: `proofFirehosePaused`, `proofRecallDegraded`, `renderHealthHeadline`, `proofHealthSurface`, `runStandbyProofs`. `packages/mcp-server/src/loop-state-as-of.ts`: `parseCut`, `stampedTransitions`, `eventsInCut`, `stateAsOf`, `diffStates`, `assembleAsOf`. `packages/mcp-server/src/loop-state-schema.ts`: `checkSchemaVersion`, `migrateV1ToV2`, `SchemaVersionError`, schema-version constants.

No external callers are shown in the supplied sources; internal calls include `anchorRecord` calling `gateBatchRoot`, and standby proofs calling `buildRecallPack` and `ingestFirehose`.

## Contracts

`batchGateTransitions` closes only at `verify` or `ship`, drops the trailing open batch, and does not mutate input; `gateBatchRoot` throws for empty records and sorts leaves by parsed `seq`, then leaf text. `computeLoopOpsDigest` returns `no-data` when `nightsPresent === 0`, otherwise `attention` for failed nights, missed hours, or absent nights. `buildSnapshotNote` returns `null` for no cursor, no nodes, more than `SNAPSHOT_MAX_NODES`, or `SnapshotError`; `parseSnapshotNote` returns `null` for mismatched action/graph or unrestorable snapshots. `resumeFrom`, `replayGraph`, and `replayFromSnapshot` keep the first duplicate `seq`; `replayGraph` and `replayFromSnapshot` stop before gaps, while `replayTrace` applies across gaps and records findings. Scheduler inputs ignore empty, unknown, dangling, and duplicate nodes or edges. `snapshotState` and `restoreSnapshot` throw `SnapshotError` on invalid fields, versions, or JSON. `instantiateTemplate` throws `TemplateError` for unknown names, version mismatch, or missing/empty inputs. `retryDecision` escalates for invalid attempts or exhausted budgets and never throws in the shown code. `recoverFromFailure` catches dependency throws and returns `{ recovered: false }`. `migrateV1ToV2` throws `SchemaVersionError` for unreadable, malformed, or non-1/non-2 versions.

## Connections

These files import from `@​substrate/ledger`, `zod`, and `node:crypto`; sibling loop modules including `loop-event.ts`, `loop-graph.ts`, `loop-graph-query.ts`, `loop-replay.ts`, `loop-recall.ts`, and `loop-firehose.ts`; plus `../../graph/src/frontier.ts`, `env-flag.ts`, and `memory-time-travel.ts`. Several functions receive sources, clients, clocks, or effects as arguments rather than constructing them.

## Review notes

Check deterministic ordering after changes to canonical leaves, transition sorting, snapshot serialization, and trace hashing. Preserve the distinct gap behaviours of `replayGraph`, `replayFromSnapshot`, `replayTrace`, and `resumeFrom`. Verify cache invalidation for global, graph, string, pre-`kind`, and kind-specific keys in `loop-recall-cache.ts`. Check that projection filtering uses only the node's own graph-matched transitions, that retention blocks the TTL step when verification or verified-day coverage fails, and that standby runs stop after the first non-`ok` proof or throwing consumer.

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
