<!-- openwiki:v1 {"module":"packages/mcp-server/src (45/48)","sourcesHash":"5222e9ca4b062238ea79bc16e9658715c9f28a990e73ab226e2be259d3318ef3","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts","packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts"]} -->
# packages/mcp-server/src (45/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint replay and rollback, gated cross-session reads, state snapshots, cross-surface skill lending, and SLO forecasting and notification.

## Interface

- `packages/mcp-server/src/session-replay.ts` exports `ReplayRef`, `ReplayAction`, `ReplaySummary`, `ReplayResult`, `REPLAY_SUMMARY_ACTION_MAX`, `REPLAY_SUMMARY_ACTIONS_MAX`, `replayToCheckpoint`, `formatReplaySummary`, `ReplayMirrorSink`, `ReplayMirrorSinks`, and `mirrorReplaySummary`.
- `packages/mcp-server/src/session-rollback.ts` exports `SessionRollbackDeps`, `RollbackCaller`, result and error types, bounds including `MAX_LATER_CHECKPOINTS`, `FORGET_BATCH_SIZE`, and `ROLLBACK_SELECTION_LIMIT`, plus `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, `sessionCheckpoint`, `sessionRollbackPlan`, and `sessionRollbackCommit`.
- `packages/mcp-server/src/session-rollback.testkit.ts` exports test doubles `FakeLedger` and `FakeIndex`, factories `world`, `entry`, and `checkpointRequest`, ID helpers `ckptId` and `rbId`, MCP harnesses `connect` and `connectAs`, and adapters `fakeStores`, `rollbackDepsOf`, `withPlaneEnv`, `seedDocuments`, and `bankOf`.
- `packages/mcp-server/src/session-shadow.ts` exports `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, `ObservationLog`, and limit and window constants.
- `packages/mcp-server/src/session-snapshot.ts` exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `assembleSessionSnapshot`, `snapshotDisabled`, `snapshotNotAllowed`, snapshot source and result types, and byte, list, budget, and staleness constants.
- `packages/mcp-server/src/skill-lending.ts` exports `parseSkillLendGrant`, `parseSkillLendSeed`, `sameSkillLendGrant`, `lendAllowed`, `grantedSkills`, and `lentContentSha256`.
- `packages/mcp-server/src/slo-forecast.ts` exports `SloTarget`, `Forecast`, `FORECAST_MIN_POINTS`, `FORECAST_MIN_REQUESTS`, and `forecastBurn`.
- `packages/mcp-server/src/slo-notify.ts` exports `NotifyCondition`, `NotifyInputs`, `NotifyTransition`, `SloNotifierDeps`, `notifyConditions`, `transitionEvent`, and `SloNotifier`.

## Contracts

- `replayToCheckpoint` in `packages/mcp-server/src/session-replay.ts` calls `verifyChain` before resolving a checkpoint by `checkpointId`, `eventId`, or `seq`; it returns `chain-broken`, `not-found`, or `not-a-checkpoint` results and copies events via `slice`. `formatReplaySummary` truncates each action summary, and `mirrorReplaySummary` catches per-sink errors and reports `posted`, `skipped`, or `failed`.
- `packages/mcp-server/src/session-rollback.ts` validates object shape, unknown keys, ID patterns, session IDs, counts, timestamps, and clock bounds before acting. Checkpoint replay by ID returns the existing event with `stored: false`; cross-surface ID reuse returns `conflict`. Plans include a digest from rollback ID, session, target checkpoint, target hash, and sorted entry IDs; commits recompute and compare it and return `stale-plan` on mismatch. Committed rollbacks process forget batches, record batch markers, handle unfinished batches, retry pending plane deletions, and serialize in-process work by checkpoint or rollback key.
- `parseShadowGrant` and `parseShadowGrantSeed` in `packages/mcp-server/src/session-shadow.ts` reject invalid surfaces, repository IDs, grant metadata, and timestamps. `shadowAllowed` returns true for same-surface access or an exact grant match after repository canonicalization. `shadowPage` returns payload-free projections, truncates summaries, and reports `cursorReset` for unknown cursors.
- `parseSessionSnapshotArgs` in `packages/mcp-server/src/session-snapshot.ts` requires exactly one selector and validates each selector form. `gateSnapshotScope` returns `repo-not-allowed` when the caller is missing, has no grants, or requests an ungranted repository. `assembleSessionSnapshot` filters rows to granted repositories, applies list limits, sorts deterministically by time then keys, assigns freshness and degradation labels, and drops list items in a fixed order to satisfy `SESSION_SNAPSHOT_MAX_BYTES`.
- `parseSkillLendGrant` in `packages/mcp-server/src/skill-lending.ts` rejects self-lending, invalid surfaces, invalid skill names, and invalid timestamps; seed parsing also rejects duplicate grants and more than `SKILL_LEND_MAX_GRANTS`. `lendAllowed` matches exact skill names or `*`.
- `forecastBurn` in `packages/mcp-server/src/slo-forecast.ts` returns `unknown` for invalid targets, fewer than six usable points, or fewer than 50 requests; otherwise it fits a least-squares line and returns spent fraction, rate, and exhaustion estimate.
- `SloNotifier` in `packages/mcp-server/src/slo-notify.ts` records a transition before emitting, applies the configured sustain interval in both directions, joins overlapping ticks, and bounds webhook calls with `AbortSignal.timeout(WEBHOOK_TIMEOUT_MS)`.

## Connections

These files depend on sibling modules including `event.ts`, `session-events.ts`, `types.ts`, `checkpoint-verify.ts`, `deadline.ts`, `memory-forget.ts`, `redact.ts`, `repo-scope.ts`, `repo-allowlist.ts`, `planning/presence.ts`, `config.ts`, `greptime.ts`, `index-store.ts`, `hindsight-fake.ts`, `mcp.ts`, `service.ts`, and `corpus/validate.ts`. `packages/mcp-server/src/session-rollback.testkit.ts` also imports `@​modelcontextprotocol/sdk` client and in-memory transport classes.

## Review notes

- Check any change to checkpoint resolution, digest inputs, unfinished-batch entitlement checks, forget batch ordering, or in-process serialization in `packages/mcp-server/src/session-rollback.ts`, since these affect replay and stale-plan behaviour.
- Check selector validation, grant filtering, byte-cap dropping, and degradation labelling in `packages/mcp-server/src/session-snapshot.ts` together; changing one can alter which rows survive.
- Check grant matching and seed duplicate rules in `packages/mcp-server/src/session-shadow.ts` and `packages/mcp-server/src/skill-lending.ts` for canonicalization or wildcard regressions.
- Check threshold and sustain changes in `packages/mcp-server/src/slo-forecast.ts` and `packages/mcp-server/src/slo-notify.ts` against their returned state shapes.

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

- `packages/mcp-server/src/session-replay.ts`
- `packages/mcp-server/src/session-rollback.testkit.ts`
- `packages/mcp-server/src/session-rollback.ts`
- `packages/mcp-server/src/session-shadow.ts`
- `packages/mcp-server/src/session-snapshot.ts`
- `packages/mcp-server/src/skill-lending.ts`
- `packages/mcp-server/src/slo-forecast.ts`
- `packages/mcp-server/src/slo-notify.ts`
