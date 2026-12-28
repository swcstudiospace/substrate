<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (3/3)","sourcesHash":"cf5257636e77de3e34d1d1dc2cd4dbb835c2ae0a1bf90681e42d0cc432b7888a","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/dataplane/catalogue/threads.ts","packages/mcp-server/src/dataplane/catalogue/ultrathink.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the catalogue defines the `threads` and `ultrathink` feature specifications, including their associated types, states, transitions, stores, and dependencies.

## Interface

`packages/mcp-server/src/dataplane/catalogue/threads.ts` exports the interfaces `ThreadBinding`, `ThreadOutboxEntry`, `ThreadReadCursor`, `DurableWatch`, `WatcherLease`, `HuddleTimer`, `OrderedHuddle`, `HuddlePosition`, `HuddleAttendance`, `HuddleLineage`, `RoomMembership`, `RoomAudience`, `MessageTombstone`, `MessageCommitment`, `BindingDivergence`, `ThreadHandoff`, `ThreadAsk`, `ThreadContextSlice`, `ThreadDigest`, `WakeChain`, `OperatorInstruction`, `ArtefactRef`, `RoomRetention`, and `RoomEscalation`. It also exports the aggregate `ThreadsTypes` map and the `THREADS_FEATURES` constant containing entries `CF-THREADS-01` through `CF-THREADS-24`.

`packages/mcp-server/src/dataplane/catalogue/ultrathink.ts` exports branded types including `PlanSessionId`, `PlanNodeId`, `ActorId`, `IsoTime`, and `Sha256`, together with command, state, and record types for plan amendments, wave gates, assumptions, prompt work, ceiling requests, overlaps, contests, spec revisions, tracker sagas, drift, calibration, handoffs, finding disputes, constraints, criterion evidence, erasures, wave compensation, and follow-ups. It also exports `UltrathinkTypes` and `ULTRATHINK_FEATURES`, containing entries `CF-ULTRATHINK-01` through `CF-ULTRATHINK-18`.

No callers of these exports are shown in the supplied source.

## Contracts

Both files contain type declarations and catalogue constants; neither contains functions or other runtime logic shown here.

Several `threads` types extend imported types: `ThreadBinding` extends `RoomThreads`, `ThreadOutboxEntry` extends `RoomDelivery`, `DurableWatch` extends `WatchedThread`, `OrderedHuddle` extends `Huddle`, `MessageCommitment` extends `RoomDelivery`, and `OperatorInstruction` extends `RoomMessage`. Several fields reuse imported member types, including `RoomMessage["id"]`, `RoomHistory["thread_id"]`, `DeltaRoomsConfig["surfaces"]`, and `Huddle["held_reason"]`. Literal unions constrain fields such as binding, outbox, watch, stance, attendance, and tombstone states.

In `ultrathink.ts`, identifiers and scalar values use the local `Brand<​T, B>` helper. Commands and states are discriminated unions using `kind` or `status`. Exported ultrathink record fields are marked `readonly`, including nested `readonly` arrays where declared.

Each feature entry supplies `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. Both arrays end with `as const satisfies readonly FeatureSpec<​...>[]`, binding them at type level to `FeatureSpec<​ThreadsTypes>` and `FeatureSpec<​UltrathinkTypes>` respectively. Every shown entry has `status: "catalogued"`.

The `authz`, `degradation`, `acceptance`, `problem`, and `transitions` values are catalogue data in these files; no implementing or enforcing code for them is shown.

## Connections

`threads.ts` imports types from `../../delta-rooms.ts`, `../../huddle.ts`, `../../room-record.ts`, `../../room-wake.ts`, and `../../room-watch.ts`, plus `FeatureSpec` from `./spec.ts`.

`ultrathink.ts` imports only `FeatureSpec` from `./spec.ts` in the supplied source.

Feature `dependsOn` fields reference other catalogue entries. Within `threads`, most entries depend on earlier `CF-THREADS-*` entries; cross-surface references include `CF-STEERING-14`, `CF-STEERING-18`, and `CF-LEDGER-14`. Within `ultrathink`, dependencies include `CF-ULTRATHINK-01`, `CF-ULTRATHINK-02`, and related local entries. Entry `store` and `derived` fields name systems including Postgres, Dragonfly, Greptime, Timescale, Spacetime, Hindsight, Databend, and S3, but no access code for those systems is shown.

## Review notes

Check that every name listed in a feature’s `types` array is present in `ThreadsTypes` or `UltrathinkTypes`, and that renamed types are updated in both places.

Check that literal values in `states` remain consistent with the corresponding type unions and with the free-form `transitions` strings, since the supplied files contain no runtime state machine.

Check changes to feature `id`, `dependsOn`, `phase`, `priority`, `store`, `derived`, and `events` for consistency across dependent entries, especially the forward and cross-surface references.

For `threads.ts`, check extensions of imported room, huddle, delivery, wake, and watch types whenever their imported shapes change. For `ultrathink.ts`, check branded-type usage and discriminated-union variants whenever commands, states, or handoff and amendment flows change.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/core/anchor.ts`
- `packages/mcp-server/src/dataplane/features/core/breaker.ts`
- `packages/mcp-server/src/dataplane/features/core/budget.ts`
- `packages/mcp-server/src/dataplane/features/core/control.ts`
- `packages/mcp-server/src/dataplane/features/core/delivery.ts`
- `packages/mcp-server/src/dataplane/features/core/hitl.ts`
- `packages/mcp-server/src/dataplane/features/core/lease.ts`
- `packages/mcp-server/src/dataplane/features/core/outbox.ts`
- `packages/mcp-server/src/dataplane/features/core/planning.ts`
- `packages/mcp-server/src/dataplane/features/core/rollback.ts`
- `packages/mcp-server/src/dataplane/features/core/shared.ts`
- `packages/mcp-server/src/dataplane/features/core/windows.ts`
- `packages/mcp-server/src/dataplane/features/events/causality.ts`
- `packages/mcp-server/src/dataplane/features/events/dead-letter.ts`
- `packages/mcp-server/src/dataplane/features/events/gap.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/threads.ts`
- `packages/mcp-server/src/dataplane/catalogue/ultrathink.ts`
