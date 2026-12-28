<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/50)","sourcesHash":"fb0b46f0f6f7ac32ab6481bcd0b3d212ce10726153b815b19d99b3dd5937d197","sourceSha":"1b1d2c0bb0e3dc693f9c562c156ec797bc651497","sources":["packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts","packages/mcp-server/src/soak.testkit.ts"]} -->
# packages/mcp-server/src (47/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint/rollback, gated session observation and snapshots, skill lending, SLO forecasting and notification, and test fakes for long-running soak tests.

## Interface

- `packages/mcp-server/src/session-rollback.ts` exports `sessionCheckpoint`, `sessionRollbackPlan`, `sessionRollbackCommit`, `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, bounds such as `MAX_LATER_CHECKPOINTS` and `FORGET_BATCH_SIZE`, and types including `SessionRollbackDeps`, `RollbackCaller`, `CheckpointResult`, `PlanResult`, and `CommitResult`. No external caller is shown; callers supply the injected ledger, memory, anchor, and clock ports.
- `packages/mcp-server/src/session-shadow.ts` exports `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, `ObservationLog`, and related grant and event types.
- `packages/mcp-server/src/session-snapshot.ts` exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `snapshotDisabled`, `snapshotNotAllowed`, `assembleSessionSnapshot`, and snapshot source, digest, freshness, and refusal types.
- `packages/mcp-server/src/skill-lending.ts` exports `parseSkillLendGrant`, `parseSkillLendSeed`, `sameSkillLendGrant`, `lendAllowed`, `grantedSkills`, and `lentContentSha256`.
- `packages/mcp-server/src/slo-forecast.ts` exports `forecastBurn`, `FORECAST_MIN_POINTS`, and `FORECAST_MIN_REQUESTS`.
- `packages/mcp-server/src/slo-notify.ts` exports `notifyConditions`, `transitionEvent`, `SloNotifier`, and notification types.
- `packages/mcp-server/src/soak.testkit.ts` exports simulated clock, ledger, RPC, index, cache, worktree, consistency-reader, bounded-structure, and timer-tracking helpers, including `boot` and `shutdown`, which construct and stop a `Substrate` test instance.

## Contracts

- Rollback requests reject unknown keys and enforce identifier patterns, bounds, session-id normalisation, checkpoint ownership, plan-digest equality, and outcome-specific fields. Failures are returned as `{ ok: false, error: { code, message, retryable? } }` for the paths shown; replayed checkpoints and rollbacks return existing event data, while conflicting surface or target use returns `conflict`.
- Checkpoint writes for the same session and checkpoint are serialised in-process, and rollback commits for the same session and rollback id share or await an in-flight result. Forget batches are recorded before marking, capped in size and number, retried for missing ledger notes, and unfinished batches are revalidated against session, writer, and time bounds before reuse.
- Shadow access allows the same surface unconditionally and otherwise requires an exact grantee, target-surface, and canonical-repository grant. Seed parsing rejects malformed entries rather than skipping them, limits are clamped to 1–100, projected summaries are redacted and truncated, and `ObservationLog` suppresses repeat observations within its window.
- Snapshot parsing requires exactly one selector. The gate returns the same `repo-not-allowed` result for a missing caller, empty grants, or an ungranted repository; assembly filters rows to granted repositories, applies per-list and total-byte caps, and converts source failures into `partial`, `unreachable`, or `stale` degradation rather than throwing for those failures.
- Skill-lending grants reject self-lending, malformed surfaces, invalid skill names, duplicate owner/skill/borrower grants, and seeds above the grant cap. Matching permits only the named skill or `*`.
- `forecastBurn` returns `unknown` for an invalid target, fewer than six usable points, or fewer than 50 requests; otherwise it returns fitted burn values and an `exhausted`, `burning`, or `healthy` verdict.
- `SloNotifier` records a sustained transition before emitting it, serialises overlapping ticks, catches emit failures, and makes one bounded webhook attempt per transition.

## Connections

- `packages/mcp-server/src/session-rollback.ts` depends on `checkpoint-verify.ts`, `deadline.ts`, `event.ts`, `memory-forget.ts`, `redact.ts`, `session-events.ts`, and `types.ts`.
- `packages/mcp-server/src/session-shadow.ts` depends on `event.ts`, `repo-scope.ts`, and `types.ts`; `packages/mcp-server/src/session-snapshot.ts` depends on `deadline.ts`, `event.ts`, `planning/presence.ts`, `repo-allowlist.ts`, and `redact.ts`.
- `packages/mcp-server/src/skill-lending.ts` uses `node:crypto`, `repo-scope.ts`, and `types.ts`; `packages/mcp-server/src/slo-forecast.ts` uses the `SeriesPoint` type from `recall-telemetry.ts`.
- `packages/mcp-server/src/slo-notify.ts` depends on types from `@​substrate/observability`, `config.ts`, and `types.ts`.
- `packages/mcp-server/src/soak.testkit.ts` depends on Bun and Node APIs, `@​substrate/ledger`, the worktree-snapshot testkit, and numerous server modules including `service.ts`, `config.ts`, `cache.ts`, and consistency and session-rollback test support.

## Review notes

- Check rollback digest inputs, `until_ms` handling, batch-recovery entitlement checks, ownership visibility, in-flight map cleanup, and totals after partial forget or ledger failure.
- Check shadow and snapshot changes for selector, grant-canonicalisation, refusal uniformity, redaction, ordering, truncation, and byte-cap behaviour.
- Check grant matching, forecast boundary arithmetic, notifier sustain and restart state, and soak-fake changes for private-field assumptions, outage switches, caps, and timer cleanup.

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
