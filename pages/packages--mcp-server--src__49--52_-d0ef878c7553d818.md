<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/52)","sourcesHash":"6fe0aed048ac84db8667f6a659e93aa37436750c7c95730ee39a8866e7fcb445","sourceSha":"db5a24e411226400bc9c4bfcbebf11f32ab7cbb9","sources":["packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts","packages/mcp-server/src/soak.testkit.ts"]} -->
# packages/mcp-server/src (49/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint rollback, gated cross-session reads, skill lending, SLO forecasting and notification, plus soak-test fakes.

## Interface

- `packages/mcp-server/src/session-rollback.ts` exports `sessionCheckpoint`, `sessionRollbackPlan`, and `sessionRollbackCommit`, taking injected `SessionRollbackDeps` and a `RollbackCaller`; it also exports `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, and bounds including `MAX_LATER_CHECKPOINTS`, `FORGET_BATCH_SIZE`, `MAX_FORGET_BATCHES`, and `ROLLBACK_SELECTION_LIMIT`. Results are `CheckpointResult`, `PlanResult`, or `CommitResult`.
- `packages/mcp-server/src/session-shadow.ts` exports `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, and `ObservationLog` for grant-gated reading of another session.
- `packages/mcp-server/src/session-snapshot.ts` exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `snapshotDisabled`, `snapshotNotAllowed`, and `assembleSessionSnapshot`, returning `SessionSnapshot` or `SnapshotRefusal`.
- `packages/mcp-server/src/skill-lending.ts` exports `parseSkillLendGrant`, `parseSkillLendSeed`, `sameSkillLendGrant`, `lendAllowed`, `grantedSkills`, and `lentContentSha256`.
- `packages/mcp-server/src/slo-forecast.ts` exports `forecastBurn(series, target)` returning `Forecast`; `packages/mcp-server/src/slo-notify.ts` exports `notifyConditions`, `transitionEvent`, and `SloNotifier` with `start`, `stop`, `tick`, and `scheduled`.
- `packages/mcp-server/src/soak.testkit.ts` exports test-only fakes and helpers including `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `CAPS`, and `HandleTracker`.

## Contracts

- Rollback requests use strict key allowlists and pattern checks for session, checkpoint, and rollback ids. Error codes are `invalid-request`, `invalid-payload`, `not-found`, `conflict`, `stale-plan`, `ledger-down`, `unavailable`, and `forget-incomplete`; expected refusals are returned as `{ ok: false, error }`, while unrecognised exceptions propagate.
- A checkpoint id already recorded for the session returns the existing event with `stored: false`; the same id under another surface returns `conflict`. A target checkpoint not visible to the caller returns `not-found` whether it is absent or owned by another surface, unless the caller is an operator.
- `checkpointCut` uses the earlier of record time and `taken_at_ms`, ignoring `taken_at_ms` more than 30 days before or 30 seconds after the record time. `until_ms` must not be more than 30 seconds ahead of the injected clock or before that cut.
- The plan digest covers rollback id, session, target checkpoint id and event hash, and the sorted distinct entry ids to forget. Commit recomputes it and returns `stale-plan` without forgetting when it differs. Forget batches are recorded in the ledger before marking, capped at `MAX_FORGET_BATCHES`; incomplete runs return retryable `forget-incomplete` with progress in `error.done`.
- Shadow grants require valid surfaces and a canonical `owner/name` repo; `shadowLimit` defaults to 50 and clamps to 1..100; `ObservationLog` notes at most one observation per observer/target per 300,000 ms.
- Snapshot scope requires exactly one of `session_id`, `graph_id`, `worktree`, `repo_id`. Assembly caps lists at 20/20/50/30, drops oldest events then worktrees, bindings, and sessions past 24,000 bytes, and labels degradation `fresh`, `stale`, `partial`, or `unreachable`.
- Skill grants reject self-lending, require skill `*` or a lowercase hyphenated name of at most 64 chars, and reject duplicate owner/skill/borrower triples in a seed.
- `forecastBurn` returns `unknown` for an invalid target, fewer than 6 usable points, or fewer than 50 requests; otherwise it returns `derived` with `spent`, `ratePerHour`, `currentRate`, `hoursToExhaustion`, and verdict `healthy`, `burning`, or `exhausted`.
- `SloNotifier.tick` is serialised through one in-flight promise, emits at most one transition per sustained change per objective, retries unstored transitions with backoff from 60,000 ms to 1,800,000 ms, and makes one webhook attempt with a 5,000 ms timeout.

## Connections

- Rollback depends on `session-events.ts` payload builders/parsers, `memory-forget.ts` forget calls, `checkpoint-verify.ts` statuses, `event.ts` hashing and identifier normalisation, `deadline.ts`, and `redact.ts`; its deps port ledger reads, emit, anchor verification, entry selection, and `nowMs`.
- Shadow and skill lending depend on `types.ts` surfaces and `repo-scope.ts` outcomes; shadow also uses `event.ts` repo canonicalisation. Snapshot depends on `planning/presence.ts`, `repo-allowlist.ts`, `deadline.ts`, `event.ts`, and `redact.ts`.
- The forecaster consumes `SeriesPoint` from `recall-telemetry.ts`; the notifier consumes observability types from `@​substrate/observability` and emits `EventInput` from `types.ts`. The soak kit builds on `session-rollback.testkit.ts`, `service.ts`, `@​substrate/ledger`, and `worktree-snapshot` test helpers.

## Review notes

- Check rollback digest inputs, unfinished-batch revalidation (`forgetIdFor` plus per-entry session, writer, and cut checks), per-process serialisation maps, and that batch recording still precedes marking.
- Check snapshot gating happens before source reads, granted-repo filtering precedes selector narrowing, and byte-cap dropping preserves the stated order.
- Check shadow and skill-lending refusals do not distinguish missing from unauthorised targets, and grant parsing rejects rather than skips malformed seed entries.
- Check notifier changes against `deps.records` mutation, sustain anchoring, retry state cleanup, and webhook-once-per-episode bookkeeping; check forecast changes at the 6-point and 50-request boundaries.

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
