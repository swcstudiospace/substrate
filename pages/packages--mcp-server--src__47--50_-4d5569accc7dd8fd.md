<!-- openwiki:v1 {"module":"packages/mcp-server/src (47/50)","sourcesHash":"f1e90c2d444a9e833eec66fd6d55a730a9f8e03eaebe3dda9627c027756d5a93","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts","packages/mcp-server/src/soak.testkit.ts"]} -->
# packages/mcp-server/src (47/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint/rollback, gated session shadowing and snapshots, cross-surface skill lending, SLO forecasting and notification, and fakes for multi-day soak tests.

## Interface

- `packages/mcp-server/src/session-rollback.ts` exports `sessionCheckpoint`, `sessionRollbackPlan`, and `sessionRollbackCommit`, plus `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, and bounds including `MAX_LATER_CHECKPOINTS`, `FORGET_BATCH_SIZE`, `MAX_FORGET_BATCHES`, and `ROLLBACK_SELECTION_LIMIT`. Each public function takes injected `SessionRollbackDeps` and a `RollbackCaller` and returns a discriminated result rather than an untyped value.
- `packages/mcp-server/src/session-shadow.ts` exports `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, and `ObservationLog`.
- `packages/mcp-server/src/session-snapshot.ts` exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `snapshotDisabled`, `snapshotNotAllowed`, and `assembleSessionSnapshot`, with injected `SessionSnapshotSources` and `SessionSnapshotOptions`.
- `packages/mcp-server/src/skill-lending.ts` exports `parseSkillLendGrant`, `parseSkillLendSeed`, `sameSkillLendGrant`, `lendAllowed`, `grantedSkills`, and `lentContentSha256`.
- `packages/mcp-server/src/slo-forecast.ts` exports `forecastBurn`; `packages/mcp-server/src/slo-notify.ts` exports `notifyConditions`, `transitionEvent`, and `SloNotifier`.
- `packages/mcp-server/src/soak.testkit.ts` exports test-only fakes and helpers including `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `measure`, `violations`, and `HandleTracker`.

## Contracts

- Rollback requests reject unknown keys and malformed session, checkpoint, rollback, digest, count, and time fields. Checkpoint IDs not visible to the caller’s surface produce `not-found`; reuse by another surface or for another target produces `conflict`; digest mismatch produces `stale-plan` before forgetting. `checkpointCut` uses the earlier plausible client/record time and falls back to record time outside the stated age or skew bounds.
- Rollback commit validates the rollback event before forgetting, records each new forget batch before marking its entries, caps batches and retries, finishes recorded unfinished batches only after re-reading their entries and checking session, writer, and time bounds, and treats an existing rollback event as a replay.
- Shadow grants require known surfaces, a canonical `owner/name` repository, and a parseable timestamp. `shadowAllowed` permits the same surface directly and any other surface only through an exact grant; `shadowPage` omits payloads, redacts and truncates summaries, and reports `cursorReset` for an unknown cursor.
- Snapshot parsing requires exactly one selector. `gateSnapshotScope` refuses a missing caller, empty grants, or an out-of-grants repository before assembly. Assembly filters to granted repositories, applies per-list limits, drops oldest items in a fixed order past `SESSION_SNAPSHOT_MAX_BYTES`, and labels degradation as `fresh`, `stale`, `partial`, or `unreachable`.
- Skill-lending grants reject self-lending, invalid surfaces, invalid skill names, and duplicate seed grants for the same owner, skill, and borrower. `lendAllowed` requires an exact skill grant or `*`.
- `forecastBurn` returns `unknown` for an invalid target, fewer than `FORECAST_MIN_POINTS` usable points, or fewer than `FORECAST_MIN_REQUESTS` requests; otherwise it returns a least-squares-derived projection.
- `SloNotifier` coalesces ticks through one in-flight evaluation, requires the configured sustain period in both directions, records a transition before emitting it, and makes at most one webhook attempt with `WEBHOOK_TIMEOUT_MS`.

## Connections

- Rollback depends on `packages/mcp-server/src/session-events.ts`, `packages/mcp-server/src/memory-forget.ts`, `packages/mcp-server/src/checkpoint-verify.ts`, `packages/mcp-server/src/deadline.ts`, `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`.
- Shadow and skill lending depend on surface types, repository scoping, and parse outcomes; snapshot additionally depends on `packages/mcp-server/src/repo-allowlist.ts` and `packages/mcp-server/src/planning/presence.ts`.
- `packages/mcp-server/src/slo-forecast.ts` consumes `SeriesPoint` from `packages/mcp-server/src/recall-telemetry.ts`. `packages/mcp-server/src/slo-notify.ts` consumes observability result types, `SloNotifySettings`, and `EventInput`.
- The soak kit builds on `packages/mcp-server/src/session-rollback.testkit.ts`, `packages/mcp-server/src/service.ts`, ledger, cache, anchor, consistency, Hindsight, and worktree-snapshot test helpers.

## Review notes

- Check that plan-digest inputs, unfinished-batch recovery, in-flight serialization, and replay handling change together; a digest or forget-order change can strand already-marked entries.
- Check selector, grant, surface, and repository filtering before any source data is projected, and keep refusal shapes indistinguishable where the code already makes them so.
- Check new snapshot fields against redaction, field/list limits, deterministic ordering, byte-cap dropping, and degradation labelling.
- Check grant-parser changes against seed parsing, duplicate detection, wildcard matching, and list truncation.
- Check forecast boundary values and notifier sustain, restart-record, emit-failure, and webhook-failure paths; check soak-fake changes against the structural caps in `CAPS`.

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
