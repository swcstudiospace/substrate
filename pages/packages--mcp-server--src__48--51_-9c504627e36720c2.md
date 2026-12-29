<!-- openwiki:v1 {"module":"packages/mcp-server/src (48/51)","sourcesHash":"0ace7f50e77c5fc85ae2a9a9e7ff250ae55bbded4320b47b7ed0fb01b47e0525","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts","packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/soon-anchor.ts"]} -->
# packages/mcp-server/src (48/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint/rollback, live-session shadowing, worktree snapshots, skill lending, SLO forecasting and notification, SOON anchor mirroring, and soak-test fakes.

## Interface

- `packages/mcp-server/src/session-rollback.ts`: exports `sessionCheckpoint`, `sessionRollbackPlan`, `sessionRollbackCommit` — each `(deps, input: unknown, caller)` — plus `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, bounds (`MAX_LATER_CHECKPOINTS`, `MAX_SAMPLE_IDS`, `FORGET_BATCH_SIZE`, `MAX_FORGET_BATCHES`, `DEFAULT_ANCHOR_TIMEOUT_MS`, etc.), `ROLLBACK_SELECTION_LIMIT`, and types `SessionRollbackDeps`, `RollbackCaller`, `SessionNotes`, `EntrySelection`, result unions `CheckpointResult`/`PlanResult`/`CommitResult`. No call sites outside this file appear in the given source; `service.ts` is named only in a comment.
- `packages/mcp-server/src/session-shadow.ts`: `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, class `ObservationLog`, constants `SHADOW_*`, types `ShadowGrant`, `ShadowEvent`.
- `packages/mcp-server/src/session-snapshot.ts`: `parseSessionSnapshotArgs`, `gateSnapshotScope`, `assembleSessionSnapshot(scope, allowedRepos, sources, options)`, `snapshotDisabled`, `snapshotNotAllowed`, constants `SESSION_SNAPSHOT_*`, `SNAPSHOT_*`, types `SessionSnapshotSources`, `SessionSnapshot`.
- `packages/mcp-server/src/skill-lending.ts`: `parseSkillLendGrant`, `sameSkillLendGrant`, `parseSkillLendSeed`, `lendAllowed`, `grantedSkills`, `lentContentSha256`, constants `LEND_ANY_SKILL`, `SKILL_LEND_*`.
- `packages/mcp-server/src/slo-forecast.ts`: `forecastBurn(series, target)`, `FORECAST_MIN_POINTS`, `FORECAST_MIN_REQUESTS`, types `SloTarget`, `Forecast`.
- `packages/mcp-server/src/slo-notify.ts`: `notifyConditions`, `transitionEvent`, class `SloNotifier` (`start`, `stop`, `tick`, `scheduled`), types `NotifyInputs`, `NotifyCondition`, `SloNotifierDeps`.
- `packages/mcp-server/src/soon-anchor.ts`: `runSoonAnchorJob(deps)`, types `SoonJobDeps`, `SoonJobResult`.
- `packages/mcp-server/src/soak.testkit.ts`: fakes `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `HandleTracker`; helpers `makeFakes`, `boot`, `shutdown`, `ckptRequest`, `soakEntry`, `consistencyReaders`, `measure`, `violations`, `CAPS`, `seedWorktree`, `mutateWorktree`.

## Contracts

- Rollback validates strictly: unknown keys, `ckpt_[0-9a-z]{26}`, `rb_[0-9a-z]{26}`, 64-hex digests, bounded session ids without control characters, non-negative safe-integer counts. Failures return `{ok:false, error:{code, message, retryable?}}` with codes `invalid-request`, `invalid-payload`, `not-found`, `conflict`, `stale-plan`, `ledger-down`, `unavailable`, `forget-incomplete`; a `Refusal` is converted at the public edge and other thrown causes are rethrown. Foreign-surface checkpoints answer `not-found`; an already-used ckpt/rollback id owned by another surface answers `conflict`; replayed commits return `replayed: true` without forgetting again. `checkpointCut` ignores `taken_at_ms` more than 30 days before or 30 s after record time. Commit re-derives the plan and returns `stale-plan` on digest mismatch before forgetting; forget runs in batches with a 100-batch cap and per-batch ledger records written before marking.
- Shadow/snapshot/skill parsers return `{ok:false, problem|error}` rather than throwing for bad input; seed parsers report the first problem with its index. `shadowAllowed` is true for same surface, else requires an exact grant match on canonical repo. `shadowLimit` clamps to 1..100, default 50. Snapshot parsing requires exactly one selector; `gateSnapshotScope` returns `repo-not-allowed` for missing caller, empty grants, or out-of-grants repo. `lendAllowed` requires exact skill or `*`; grants reject owner == borrower and skill names not matching `[a-z0-9-]+` (max 64).
- `forecastBurn` returns `unknown` for invalid target, fewer than 6 usable points, or fewer than 50 requests; otherwise `derived` with `exhausted` when `spent >= 1`, `burning` when exhaustion falls inside the window.
- `SloNotifier.start` schedules only when `settings.enabled`; `tick` joins an in-flight tick. Transitions require the sustain window in both directions, are recorded in `deps.records` before `emit` is awaited, and the webhook is a single `fetch` with a 5 s `AbortSignal.timeout`, its failure logged once per distinct reason.
- `runSoonAnchorJob` never throws: config problems or genesis mismatch return `refused: true` with `failed: 1`; any other exception increments `failed` and stops the run. It mirrors at most 24 hours from a 7-day lookback whose memo differs from SOON's.
- `assembleSessionSnapshot` never throws for a source failure: rejected or unconfigured sources become notes and degradation labels (`fresh`/`stale`/`partial`/`unreachable`); lists are capped per `SESSION_SNAPSHOT_LIMITS` and then trimmed oldest-first in `events, worktrees, bindings, sessions` order to fit 24,000 bytes, setting `truncated`.

## Connections

- `session-rollback.ts` imports `checkpoint-verify.ts`, `deadline.ts`, `event.ts`, `memory-forget.ts`, `redact.ts`, `session-events.ts`, `types.ts`; all ledger, anchor, index, and forget access goes through the injected `SessionRollbackDeps` ports.
- `session-shadow.ts` depends on `event.ts` (`scopeRepoId`), `repo-scope.ts` (`ParseOutcome`), `types.ts`. `session-snapshot.ts` depends on `deadline.ts`, `event.ts`, `planning/presence.ts`, `repo-allowlist.ts`, `redact.ts`, with sources injected as `SessionSnapshotSources`. `skill-lending.ts` uses `node:crypto` and `types.ts`.
- `slo-forecast.ts` takes `SeriesPoint` from `recall-telemetry.ts`. `slo-notify.ts` imports types from `@​substrate/observability`, `config.ts`, `types.ts`. `soon-anchor.ts` imports `@​substrate/ledger`, `config.ts`, `greptime.ts`, `redact.ts`.
- `soak.testkit.ts` imports `bun:test`, `@​substrate/ledger`, `worktree-snapshot/src/testkit.ts`, and many sibling modules (`anchor.ts`, `cache.ts`, `config.ts`, `consistency-*.ts`, `service.ts`, `session-rollback.testkit.ts`, `hindsight-fake.ts`, etc.).

## Review notes

- Rollback: check digest inputs in `rollbackPlanDigest` (covers entry-id set, not later checkpoints), surface filtering in `selectEntries`/`unfinishedBatches` (operator vs owner), the two in-process serialisation maps (`checkpointFlights`, `inflight`) for cleanup on rejection, and that batch records precede marking in `forgetSelected`.
- Shadow/snapshot: check that refusal paths return identical shapes for unknown vs unauthorised targets, that `ObservationLog.shouldNote` expiry and `forget` use the same key, that snapshot row filtering applies grants before selectors, and that byte-trimming sets `truncated`.
- Grants: check canonicalisation (`scopeRepoId`) is applied consistently in parse, seed dedup, and match; check seed size caps (`SKILL_LEND_MAX_GRANTS`).
- SLO: check `fit` division-by-zero handling, the integral branches for negative slope, `notifyConditions` treating non-`breached`/closed as clear, and record-before-emit ordering in `SloNotifier`.
- SOON/soak: check memo-difference comparison and hour caps; in the testkit, check `SoakClock` forward-only enforcement, `privateMap`/`privateSize` throwing on renamed fields, and `HandleTracker` production-file classification.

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

- `packages/mcp-server/src/session-rollback.ts`
- `packages/mcp-server/src/session-shadow.ts`
- `packages/mcp-server/src/session-snapshot.ts`
- `packages/mcp-server/src/skill-lending.ts`
- `packages/mcp-server/src/slo-forecast.ts`
- `packages/mcp-server/src/slo-notify.ts`
- `packages/mcp-server/src/soak.testkit.ts`
- `packages/mcp-server/src/soon-anchor.ts`
