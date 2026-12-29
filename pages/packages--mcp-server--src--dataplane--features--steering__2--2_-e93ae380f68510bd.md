<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/steering (2/2)","sourcesHash":"00251d5905fda2e75a70eca4d8b98322a0e466903e3d6381d93a725a93ea406b","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/dataplane/features/steering/supersede.ts","packages/mcp-server/src/dataplane/features/steering/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/steering (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase revokes or replaces queued steering directives and runs ordered multi-step directive sequences against a session.

## Interface

In `packages/mcp-server/src/dataplane/features/steering/supersede.ts`, the exported names are `SupersessionData`, `supersession` (feature `CF-STEERING-09`), `SequenceData`, `sequences` (feature `CF-STEERING-12`), and `SUPERSEDE_MODULES`, a readonly `FeatureModule[]` containing `[supersession, sequences]`. The `supersession` feature exposes a `surface`-role creation plus `revoke` and `supersede` actions (`surface` role) and an `acknowledge` action (`server` role). The `sequences` feature exposes an `operator`-role creation, `start`, `advance`, `complete`, and `abort` actions (all `operator` role), and an `offers` query (`surface` role). Within the shown source, the only callers of these actions are the features' own sweeps: `supersession`'s sweep calls `context.features.act(SUPERSESSION, key, "acknowledge")`, and `sequences`'s sweep helper `drive` calls `act` with `"abort"`, `"complete"`, or `"advance"`. No external caller of `SUPERSEDE_MODULES` is shown.

In `packages/mcp-server/src/dataplane/features/steering/testkit.ts`, the exports are the `Actor` fixtures `operator`, `second`, `agent`, and `server`; the constants `REPO` (`"acme/widgets"`) and `BINDING` (64 `b` characters); the `sid` helper; the `Session` and `NodeLease` interfaces; `world()`, which builds a fake server and returns a harness plus mutable test state; the `World` type; and `ok()`, which unwraps an `Outcome` or throws. No caller of these exports is shown in the given source.

## Contracts

For `supersession` creation, input is `{ directive_id: ID, superseded_by?: ID }`, keyed as `` `${directive_id}:${superseded_by ?? ""}` ``. The guard returns a refusal string when the inbox is not configured, when the inbox holds no such directive, when the held record is not in state `queued` (the refusal embeds the record's committed `outcome`), when `superseded_by` equals `directive_id`, or when `mayWithdraw` fails; `mayWithdraw` passes only for operators, server actors, or an actor whose `surface` equals the author. The `data` step throws if the record disappears between guard and data construction. The `revoke`/`supersede` actions transition only from `queued`; `revoke` refuses when the record names a replacement, and `supersede` refuses unless the named replacement is held, is `queued`, and targets the same session. Both then call `withdraw`, which answers the directive as `declined` with reason `withdrawn` (returning `null` early if the record is already `acknowledged` with reason `withdrawn`) and propagates the failure reason otherwise. A successful move sets `revokedBy` and, as an effect, queues a `high`-priority `annotate` retraction directive with id `retract-<​directiveId>` truncated to 128 characters, throwing if queueing fails. `acknowledge` requires a non-null session answer; the 10-second sweep acknowledges queued records once that holds. Read access is limited to operators, the record owner, or the author.

For `sequences`, creation requires 1–20 steps, each with `action` in `annotate|redirect|pause`, a `BODY` body, an optional priority from `STEERING_PRIORITIES`, and optional `depends_on` indices; the guard requires every dependency index to be earlier than its step. Directive ids are generated as `seq-<​sequence_id>-<​index+1>`; when `depends_on` is absent, a step depends on the immediately preceding step (the first on none), and priority defaults to `normal`. `start` releases only dependency-satisfied steps via `queueDirective`. `advance` is `running`→`running` with `repeat: "replay"`, and its guard requires the count of applied steps to equal the input `cursor`, to exceed the stored `applied` count, and to be below the total, releasing newly ready steps. `complete` requires every step applied. `abort` requires the named directive to be both released and `declined`; it sets `resumeOffered` when any `pause` step is among the applied steps. The `offers` query returns `{ found: false }` for missing records or, for non-operators, when `sessionProof` refuses, and otherwise reports a `resume` object only when `resumeOffered` is set.

In `testkit.ts`, `world()` fixes the clock at `2026-12-01T00:00:00.000Z`, constructs a real `SteeringInbox` (allowlist `["omp", "cursor"]`, `ratePerMin: 1000`) whose `persist` callback throws `"the database is down"` once `failStore()` has set the store down, and a real `HtilBus` over `InMemoryHtilBusDriver`. `restart()` replaces the inbox with a fresh one; the substrate stub exposes the current inbox through a getter. The `liveSessions` stub's `read` succeeds only when the stored session's surface matches the caller's surface and the binding equals `BINDING`. `queue()` throws the enqueue error code on failure, `hint()` throws on an unknown directive, and `ok()` throws `` `${code}: ${error}` `` for a failed outcome.

## Connections

`packages/mcp-server/src/dataplane/features/steering/supersede.ts` depends on `zod` for input schemas, `STEERING_PRIORITIES` from `packages/mcp-server/src/planning/steering.ts`, the `DirectiveSequence` and `DirectiveSupersession` types from `packages/mcp-server/src/dataplane/catalogue/steering.ts`, the feature-engine primitives (`action`, `creation`, `feature`, `query`, `Actor`, `FeatureDeps`, `FeatureModule`, `ServerContext`) from `packages/mcp-server/src/dataplane/engine/types.ts`, and helpers (`ID`, `BODY`, `BINDING`, `NONE`, `answerDirective`, `held`, `inboxOf`, `queueDirective`, `records`, `sessionAnswer`, `sessionProof`) from `packages/mcp-server/src/dataplane/features/steering/lib.ts`.

`packages/mcp-server/src/dataplane/features/steering/testkit.ts` depends on `steeringQueuedEvent`, `SteeringInbox`, `HtilBus`/`InMemoryHtilBusDriver`/`htilEventInput`, session-authority and substrate/config/event types, `stub` from `packages/mcp-server/src/test-support.ts`, `argsDigest`/`argsKeys` from `packages/mcp-server/src/dataplane/contracts.ts`, engine types and `testHarness`, `persistDirective` from `packages/mcp-server/src/dataplane/features/steering/directive.ts`, the `ControlPlanePort` type from `packages/mcp-server/src/dataplane/features/steering/control.ts`, and `STEERING_MODULES` from `packages/mcp-server/src/dataplane/features/steering/index.ts`.

## Review notes

Check the ordering between `withdraw`'s `answerDirective` call and a concurrent session answer, since the guard's `queued` check and the later answer are separate steps, and check the throw in creation's `data` step if the record vanishes after the guard. Verify that `revoke` versus `supersede` branching stays aligned with the stored `supersededBy`, and that the replacement's `targetSessionId` is compared against the stored `sessionId`. For sequences, check the default linear dependency chain against explicit `depends_on`, the `cursor` update in `afterStep` (set to `applied.length`), the `advance` guard against replayed cursors, and that `abort`'s guard only accepts `declined` outcomes. In `testkit.ts`, check that stubs (`liveSessions`, `substrate`, `config`) still match the real interfaces they stand in for, and that `restart()` and `failStore()` exercise the inbox paths they are meant to simulate.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/ledger/common.ts`
- `packages/mcp-server/src/dataplane/features/observability/shared.ts`
- `packages/mcp-server/src/dataplane/hooks/steering.ts`

## Files

- `packages/mcp-server/src/dataplane/features/steering/supersede.ts`
- `packages/mcp-server/src/dataplane/features/steering/testkit.ts`
