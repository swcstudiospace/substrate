<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planes (2/2)","sourcesHash":"6fb9c55be5c4fde516786f3743ac0e648ad68fc29f688957c017a93add19c46d","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/dataplane/features/planes/suspension.ts"]} -->
# packages/mcp-server/src/dataplane/features/planes (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements runtime suspension of derived planes and the in-process check callers use to skip calls to suspended planes in `packages/mcp-server/src/dataplane/features/planes/suspension.ts`.

## Interface (exported names and what calls them)

- `SUSPENSION` (`"CF-PLANES-02"`): feature identifier passed to `walkRecords` and `context.features.act` inside this file.
- `SuspensionData`: `PlaneSuspension` extended with `requestId`, nullable `suspendedAt`, `skippedBefore`, and nullable `catchUp`. It types records read and created by the feature.
- `PlaneCall<​T>`: discriminated result of a gated call, either `{skipped: true}` or `{skipped: false, value: T}`.
- `PlaneSuspensions`: tracks the suspended-plane set and per-plane skipped-call counts. Its `refresh`, `suspended`, `skippedCalls`, and `call` methods are used by `suspensionModule` below; callers of `suspended` and `call` outside this file are not shown.
- `PLANE_SUSPENSIONS`: a shared `PlaneSuspensions` instance; who passes it to `suspensionModule` is not shown.
- `suspensionModule(view: PlaneSuspensions)`: builds the `FeatureModule` via `feature()`, wiring creation, actions, the shared read, and a sweep against the supplied `view`.

## Contracts (invariants and failure behaviour the code enforces)

- `PlaneSuspensions.refresh` rebuilds the set from records in state `"suspended"` and assigns it only after the walk completes; on any thrown error the previous set remains. Initially the set is empty.
- `call` invokes the callback and returns its value when the plane is absent from the set. When present, it increments that plane's skip counter and returns `{skipped: true}` without invoking the callback. Counters are never reset in this file; `skippedCalls` returns `0` for unseen planes.
- Creation requires role `operator` and validates `plane` (1–64 chars), `requestId` (1–100), `reason` (1–500), and `until` (ISO datetime or `null`, default `null`). The key is `` `${plane}/${requestId}` ``, and new data sets `requestedBy` from `actor.surface`, `suspendedAt: null`, `skippedBefore: 0`, `catchUp: null`.
- `classify` returns the plane name itself for `ledger` and `index`, otherwise defers to the port's `suspension.classify`, falling back to `"unconfigured"`. Only `"derived"` passes suspension: `apply` (`requested` → `suspended`, role `server`) guards on it, and `reject` (`requested` → `rejected`, role `server`) guards on its absence. The creation effect and the sweep route through `decide`, which acts `apply` for derived planes and `reject` otherwise.
- `apply` stamps `suspendedAt` from `deps.now()` and snapshots `skippedBefore` from `view.skippedCalls`. `resume` (`suspended` → `catching_up`, role `operator`) has no guard. `expire` (same transition, role `server`) requires a non-null `until` at or before `deps.now()`.
- `probe` returns `true` only when the port's `suspension.probe` resolves exactly `true`; errors and a missing port yield `false`. `lagWithinBudget` fails when the port returns `undefined` or `lagSeconds` is `null`, and passes only when `lagSeconds <​= budgetSeconds`.
- `fallBack` (`catching_up` → `suspended`, role `server`) requires a failed probe and nulls an already-past `until`. `caughtUp` (`catching_up` → `resumed`, role `server`) requires a successful probe and in-budget lag, then records `suspendedSeconds` from `suspendedAt` (or now if null), `skippedCalls` as the counter delta since `skippedBefore` clamped at `0`, and a freshly fetched `lagSeconds`. `apply` and `caughtUp` emit events; `apply`, `resume`, `expire`, `fallBack`, and `caughtUp` run `refresh` as their effect.
- The internal catch-up step acts `fallBack` when the probe fails, `caughtUp` when lag is within budget, and nothing otherwise, leaving the record in `catching_up`.

## Connections (what it depends on)

- `zod` for input schemas.
- `../../engine/types.ts` for `action`, `creation`, `feature`, `walkRecords`, and the `FeatureApi`, `FeatureModule`, and `ServerContext` types.
- `../../catalogue/planes.ts` for the `PlaneSuspension` and `PlaneSuspensionCatchUp` types only.
- `./port.ts` (`planesPort`) for the optional `suspension.classify`, `suspension.probe`, and `suspension.lag` calls.
- `./shared.ts` for `sharedRead` (the feature read), `stored` (wrapping `act` results), and `eachIsolated` (iterating sweep records). Their implementations are not shown.

## Review notes (what to check when it changes)

- Changes to `FIXED` or `classify`: `ledger` and `index` classify as themselves, never `"derived"`, so they are always rejected; confirm any renamed derived classification still matches the guards in `apply`, `reject`, and `decide`.
- `probe` and `lag` are invoked repeatedly per transition (`catchUp`, then the `fallBack`/`caughtUp` guards, then `lagWithinBudget` again in `caughtUp`'s data), so the recorded `lagSeconds` can differ from the value that passed the guard; check port cost and consistency.
- Skip counters only increase, and `caughtUp` reports a delta against the `skippedBefore` snapshot; re-suspending the same plane re-snapshots on `apply`.
- `refresh` failures silently retain the stale set, and `call` consults only that set; check sweep cadence (15 seconds) and the trailing `view.refresh` in the sweep against acceptable staleness.
- In the sweep, `requested` records are decided and expired `suspended` records are expired, but `catching_up` records depend solely on probe and lag; an expired `until` is only cleared by `fallBack`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/server/planes-port.ts`

## Files

- `packages/mcp-server/src/dataplane/features/planes/suspension.ts`
