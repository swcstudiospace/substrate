<!-- openwiki:v1 {"module":"packages/mcp-server/src (49/52)","sourcesHash":"0ace7f50e77c5fc85ae2a9a9e7ff250ae55bbded4320b47b7ed0fb01b47e0525","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/session-rollback.ts","packages/mcp-server/src/session-shadow.ts","packages/mcp-server/src/session-snapshot.ts","packages/mcp-server/src/skill-lending.ts","packages/mcp-server/src/slo-forecast.ts","packages/mcp-server/src/slo-notify.ts","packages/mcp-server/src/soak.testkit.ts","packages/mcp-server/src/soon-anchor.ts"]} -->
# packages/mcp-server/src (49/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements session checkpoint/rollback, live-session shadowing, multi-source snapshots, skill lending, SLO forecasting and notification, SOON anchor mirroring, and soak-test fakes.

## Interface

- `packages/mcp-server/src/session-rollback.ts` exports `sessionCheckpoint`, `sessionRollbackPlan`, `sessionRollbackCommit`, `checkpointCut`, `deriveRollbackId`, `rollbackPlanDigest`, and bounds including `MAX_LATER_CHECKPOINTS`, `MAX_SAMPLE_IDS`, `FORGET_BATCH_SIZE`, `MAX_FORGET_BATCHES`, `DEFAULT_ANCHOR_TIMEOUT_MS`, `ROLLBACK_SELECTION_LIMIT`; its `SessionRollbackDeps`, `RollbackCaller`, and result types define all external I/O. No caller is shown in the given source except internal helpers.
- `packages/mcp-server/src/session-shadow.ts` exports `parseShadowGrant`, `parseShadowGrantSeed`, `shadowAllowed`, `shadowLimit`, `shadowPage`, `ObservationLog`, and limit/window constants.
- `packages/mcp-server/src/session-snapshot.ts` exports `parseSessionSnapshotArgs`, `gateSnapshotScope`, `snapshotDisabled`, `snapshotNotAllowed`, `assembleSessionSnapshot`, selector/refusal constants, and snapshot/source types.
- `packages/mcp-server/src/skill-lending.ts` exports `parseSkillLendGrant`, `sameSkillLendGrant`, `parseSkillLendSeed`, `lendAllowed`, `grantedSkills`, `lentContentSha256`, and grant limits.
- `packages/mcp-server/src/slo-forecast.ts` exports `forecastBurn`, `FORECAST_MIN_POINTS`, and `FORECAST_MIN_REQUESTS`; `packages/mcp-server/src/slo-notify.ts` exports `notifyConditions`, `transitionEvent`, and `SloNotifier` with `start`, `stop`, `scheduled`, and `tick`.
- `packages/mcp-server/src/soon-anchor.ts` exports `runSoonAnchorJob`; `packages/mcp-server/src/soak.testkit.ts` exports test-only fakes and helpers including `SoakClock`, `SoakLedger`, `SoakRpc`, `SoakChain`, `SoakIndex`, `SoakRedis`, `makeFakes`, `boot`, `shutdown`, `consistencyReaders`, `measure`, `violations`, `HandleTracker`, `seedWorktree`, and `mutateWorktree`.

## Contracts

- `packages/mcp-server/src/session-rollback.ts` returns `{ok:true,...}` or `{ok:false,error:{code,message,retryable?,done?}}` for validated failures; non-`Refusal` errors propagate. It rejects unknown keys, malformed `ckpt_`/`rb_` ids, invalid session ids, and out-of-range `until_ms`. Foreign-surface checkpoints answer as `not-found`; reused ids for another surface/target answer `conflict`. `checkpointCut` uses the earlier of record and plausible `taken_at_ms`. Commits recompute the plan and answer `stale-plan` on digest mismatch before forgetting. Forget runs batch by `FORGET_BATCH_SIZE`, cap at `MAX_FORGET_BATCHES`, pre-record batches under `session.rollback.forget_batch`, and replay by rollback id without re-forgetting.
- `packages/mcp-server/src/session-shadow.ts` requires valid surfaces, canonical `owner/name` repo, and parseable `granted_at`; same-surface access is allowed without a grant. `shadowPage` redacts, normalises whitespace, and truncates summaries to 200 chars; `ObservationLog` coalesces per observer/target for 300,000 ms.
- `packages/mcp-server/src/session-snapshot.ts` requires exactly one selector, gates before source reads, drops non-granted repos, caps lists and 24,000 bytes dropping events first, redacts and truncates fields, and converts source failures into `partial`/`unreachable`/`stale` labels rather than throwing for those failures.
- `packages/mcp-server/src/skill-lending.ts` rejects self-lending, invalid surfaces/skills/timestamps, non-array or >200-grant seeds, and duplicate owner/skill/borrower grants; matching is exact skill or `*`.
- `packages/mcp-server/src/slo-forecast.ts` returns `unknown` for invalid targets, <​6 usable points, or <​50 requests; otherwise returns fitted `spent`, `ratePerHour`, `currentRate`, `hoursToExhaustion`, and verdict.
- `packages/mcp-server/src/slo-notify.ts` emits at most one transition per objective after the configured sustain in either direction, records state before `emit`, serialises overlapping `tick` calls, and bounds webhook calls to 5 s without retry.
- `packages/mcp-server/src/soon-anchor.ts` never throws from `runSoonAnchorJob`; config/genesis mismatch returns `refused:true`, other failures increment `failed` and stop the run.

## Connections

- `packages/mcp-server/src/session-rollback.ts` depends on `checkpoint-verify.ts`, `deadline.ts`, `event.ts`, `memory-forget.ts`, `redact.ts`, `session-events.ts`, and `types.ts`, entirely through injected `SessionRollbackDeps`.
- `packages/mcp-server/src/session-shadow.ts` depends on `event.ts`, `repo-scope.ts`, and `types.ts`; `packages/mcp-server/src/session-snapshot.ts` on `deadline.ts`, `event.ts`, `planning/presence.ts`, `repo-allowlist.ts`, and `redact.ts`.
- `packages/mcp-server/src/skill-lending.ts` uses `node:crypto`, `repo-scope.ts`, and `types.ts`; `packages/mcp-server/src/slo-forecast.ts` uses `recall-telemetry.ts`; `packages/mcp-server/src/slo-notify.ts` uses `@​substrate/observability`, `config.ts`, and `types.ts`.
- `packages/mcp-server/src/soon-anchor.ts` uses `@​substrate/ledger`, `config.ts`, `greptime.ts`, and `redact.ts`; `packages/mcp-server/src/soak.testkit.ts` wires ledger, cache, consistency, Hindsight, service, and worktree-snapshot testkits.

## Review notes

- Check rollback digest inputs, `until_ms`/cut arithmetic, unfinished-batch entitlement re-reads, pre-record ordering, in-flight serialisation maps, and that truncated selections terminate.
- Check shadow/snapshot/skill gates for existence leakage, canonicalisation mismatches, redaction before truncation, and byte-cap ordering.
- Check SLO sustain/state persistence across restarts, least-squares edge cases with zero variance or negative slope, SOON memo/genesis comparison, and soak caps/timer tracking after refactors rename private fields.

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
