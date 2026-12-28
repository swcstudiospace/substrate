<!-- openwiki:v1 {"module":"packages/mcp-server/src (46/49)","sourcesHash":"5222e9ca4b062238ea79bc16e9658715c9f28a990e73ab226e2be259d3318ef3","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/session-replay.ts","packages/mcp-server/src/session-rollback.testkit.ts","packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts"]} -->
# packages/mcp-server/src (46/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint, rollback, replay, shadowing, and snapshot reads, cross-surface skill lending, and SLO forecasting and notification.

## Interface

- `packages/mcp-server/src/session-replay.ts`: exports `ReplayRef`, `ReplayAction`, `ReplaySummary`, `ReplayResult`, `REPLAY_SUMMARY_ACTION_MAX` (300), `REPLAY_SUMMARY_ACTIONS_MAX` (50), `replayToCheckpoint`, `formatReplaySummary`, `ReplayMirrorSink`, `ReplayMirrorSinks`, `ReplayMirrorOutcome`, and `mirrorReplaySummary`.
- `packages/mcp-server/src/session-rollback.ts`: exports bounds including `MAX_LATER_CHECKPOINTS`, `MAX_SAMPLE_IDS`, `FORGET_BATCH_SIZE`, `MAX_FORGET_BATCHES`, and `ROLLBACK_SELECTION_LIMIT`; port and result types `SessionRollbackDeps`, `RollbackCaller`, `RollbackErrorCode`, `CheckpointResult`, `PlanResult`, and `CommitResult`; and functions `checkpointCut`, `sessionCheckpoint`, `deriveRollbackId`, `rollbackPlanDigest`, `sessionRollbackPlan`, and `sessionRollbackCommit`.
- `packages/mcp-server/src/session-rollback.testkit.ts`: exports deterministic id helpers `ckptId` and `rbId`, `checkpointRequest`, `entry`, in-memory `FakeLedger` and `FakeIndex` with injectable failure flags, `fakeStores`, `world`, `withPlaneEnv`, `seedDocuments`, `rollbackDepsOf`, and MCP harnesses `connect` and `connectAs`.
- `packages/mcp-server/src/session-shadow.ts`: exports grant parsing and matching (`parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`), `shadowLimit`, `shadowPage`, `ObservationLog`, and limit constants including `SHADOW_WINDOW` (1000) and `SHADOW_OBSERVED_COALESCE_MS` (300000).
- `packages/mcp-server/src/session-snapshot.ts`: exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `snapshotDisabled`, `snapshotNotAllowed`, and `assembleSessionSnapshot`, with selector, source-row, digest, freshness, and degradation types and caps in `SESSION_SNAPSHOT_LIMITS`, `SESSION_SNAPSHOT_MAX_BYTES` (24000), and `SESSION_SNAPSHOT_BUDGET_MS` (2000).
- `packages/mcp-server/src/skill-lending.ts`: exports `parseSkillLendGrant`, `sameSkillLendGrant`, `parseSkillLendSeed`, `lendAllowed`, `grantedSkills`, and `lentContentSha256`.
- `packages/mcp-server/src/slo-forecast.ts`: exports `SloTarget`, `Forecast`, `FORECAST_MIN_POINTS` (6), `FORECAST_MIN_REQUESTS` (50), and `forecastBurn`.
- `packages/mcp-server/src/slo-notify.ts`: exports `notifyConditions`, `transitionEvent`, `NotifyCondition`, `NotifyInputs`, `NotifyTransition`, `SloNotifierDeps`, and class `SloNotifier` with `start`, `stop`, `scheduled`, and `tick`.

## Contracts

- `replayToCheckpoint` in `packages/mcp-server/src/session-replay.ts` calls `verifyChain` before resolving any checkpoint and returns `chain-broken`, `not-found`, or `not-a-checkpoint` result objects; it takes `readonly SubstrateEvent[]` and builds fresh action objects, truncating each summary and capping listed actions. `mirrorReplaySummary` catches each sink rejection separately and reports `posted`, `skipped`, or `failed` per target without throwing.
- `sessionCheckpoint`, `sessionRollbackPlan`, and `sessionRollbackCommit` in `packages/mcp-server/src/session-rollback.ts` return `{ok:false, error:{code, message}}` for `invalid-request`, `invalid-payload`, `not-found`, `conflict`, `stale-plan`, `ledger-down`, `unavailable`, and `forget-incomplete`. Checkpoint and rollback ids must match `ckpt_[0-9a-z]{26}` and `rb_[0-9a-z]{26}`; unknown request keys are refused. Non-operator callers see only checkpoints and entries on their own surface (`ownedBy`). A commit recomputes `rollbackPlanDigest` over rollback id, session, target checkpoint and event hash, and the sorted distinct entry ids, and returns `stale-plan` on mismatch before forgetting. Forget batches are recorded under `FORGET_BATCH_ACTION` before rows are marked; incomplete forgets return retryable `forget-incomplete` with `done` counts. Repeat commits for a recorded rollback id return `replayed:true` and only retry pending plane deletions. Concurrent checkpoints and commits are serialised per key in-process.
- `checkpointCut` in `packages/mcp-server/src/session-rollback.ts` uses the earlier of record time and a plausible `taken_at_ms`; values more than 30 days early or more than 30 seconds late are ignored with a warning string.
- `shadowAllowed` in `packages/mcp-server/src/session-shadow.ts` allows same-surface reads unconditionally and cross-surface reads only on an exact grantee, target surface, and canonical repo match. `shadowPage` projects only `id`, `ts`, `kind`, redacted whitespace-collapsed truncated `summary`, and `step`, and reports `cursorReset` for an unknown cursor.
- `assembleSessionSnapshot` in `packages/mcp-server/src/session-snapshot.ts` filters all rows to granted repositories before applying the selector, sorts newest-first with id tie-breaks, redacts and truncates every string, drops oldest items in `events`, `worktrees`, `bindings`, `sessions` order past the byte cap, and labels degradation `fresh`, `stale`, `partial`, or `unreachable` rather than throwing on source failure. `parseSessionSnapshotArgs` requires exactly one of `session_id`, `graph_id`, `worktree`, `repo_id`.
- `forecastBurn` in `packages/mcp-server/src/slo-forecast.ts` returns `unknown` for an invalid target, fewer than 6 usable points, or fewer than 50 requests; otherwise it returns a least-squares projection with `spent`, `ratePerHour`, `currentRate`, `hoursToExhaustion`, and verdict `healthy`, `burning`, or `exhausted`.
- `SloNotifier.tick` in `packages/mcp-server/src/slo-notify.ts` is serialised through `#inFlight`, requires a condition to persist for the configured sustain before emitting, writes `deps.records[objective]` before awaiting `emit`, and bounds the webhook to `WEBHOOK_TIMEOUT_MS` (5000) with no retry.

## Connections

- `packages/mcp-server/src/session-replay.ts` imports `verifyChain` from `packages/mcp-server/src/event.ts` and `SESSION_CHECKPOINT_ACTION` from `packages/mcp-server/src/session-events.ts`.
- `packages/mcp-server/src/session-rollback.ts` imports payload builders and parsers from `packages/mcp-server/src/session-events.ts`, forget primitives from `packages/mcp-server/src/memory-forget.ts`, hashing and canonical JSON from `packages/mcp-server/src/event.ts`, and `sharedDeadline` from `packages/mcp-server/src/deadline.ts`; all ledger, index, anchor, and clock access arrives through `SessionRollbackDeps`.
- `packages/mcp-server/src/session-rollback.testkit.ts` constructs a real `Substrate` from `packages/mcp-server/src/service.ts` over `FakeLedger` and `FakeIndex`, connects an MCP client via `createMcpServer` from `packages/mcp-server/src/mcp.ts`, and uses `HindsightFake` from `packages/mcp-server/src/hindsight-fake.ts`.
- `packages/mcp-server/src/session-snapshot.ts` depends on `allowlistFor` from `packages/mcp-server/src/repo-allowlist.ts`, `scopeRepoId` from `packages/mcp-server/src/event.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `SESSION_ID_RE` from `packages/mcp-server/src/planning/presence.ts`; its four sources are injected functions.
- `packages/mcp-server/src/slo-notify.ts` types its evaluators and records against `@​substrate/observability` and emits through the injected `SloNotifierDeps.emit`.

## Review notes

- Check that any change to checkpoint resolution in `packages/mcp-server/src/session-rollback.ts` preserves the surface-visibility rule in `resolveTarget` and the digest inputs in `rollbackPlanDigest`, since `until_ms` and later checkpoints deliberately act only through the entry-id set.
- Check forget ordering in `forgetSelected`: the `FORGET_BATCH_ACTION` record must precede marking, unfinished batches must be revalidated by `unfinishedBatches` against session, writer, and cut bounds, and the `MAX_FORGET_BATCHES` cap must still answer `forget-incomplete`.
- Check that new snapshot fields pass through `clean` and count toward `SESSION_SNAPSHOT_MAX_BYTES`, and that gate refusals in `gateSnapshotScope` stay identical for existing and non-existing targets.
- Check that grant parsers in `packages/mcp-server/src/session-shadow.ts` and `packages/mcp-server/src/skill-lending.ts` report every malformed seed entry rather than skipping it, and that seed duplicate and length limits still hold.
- Check that `SloNotifier` still records state before emitting and that a failing webhook or ledger emit cannot produce a second transition on the next tick.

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
