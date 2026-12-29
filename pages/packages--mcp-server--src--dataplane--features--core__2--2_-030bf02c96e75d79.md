<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/core (2/2)","sourcesHash":"95c57e382d4b65322b204a6738a6d1ed2fc42f221149873ae77e8c74b7bbbef5","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/core/windows.ts"]} -->
# packages/mcp-server/src/dataplane/features/core (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements operator live-window scheduling for `CF-CORE-13` in `packages/mcp-server/src/dataplane/features/core/windows.ts`.

## Interface

Exported names are `WindowData`, `StepStatus`, and `windowModules`, where `windowModules` contains the single feature `live` with id `CF-CORE-13` and read role `surface`.

`WindowData` extends `Pick<​LiveWindow, "phase" | "steps" | "rollback">` with `ordinal`, `services`, `preconditions`, and optional `startsAt`, `endsAt`, `approver`, `approvedAt`. `StepStatus` is `"pending" | "check-effect" | "passed" | "failed"`.

Creation uses role `surface`, validates `WindowInput`, and keys records as `` `${phase}|${ordinal}` ``. `WindowInput` requires `phase` as `Id`, `ordinal` 1–1000, `services` 1–16 `Id`s, `steps` 1–32 `Id`s, `preconditions` 1–16 `Id`s, and `rollback` as `Text`.

Actions are `approve` (`requested`→`scheduled`, role `operator`), `start` (`scheduled`→`running`, role `operator`), `pass` (`running`→`passed`, role `operator`), `roll-back` (`running`→`rolled_back`, role `operator`), `lapse` (`scheduled`→`lapsed`, role `server`), and `renew` (`lapsed`→`requested`, role `owner`). `approve` and `pass`/`roll-back` emit `core.window.approved` and `core.window.closed` respectively.

The `resume` query (role `surface`, input `phase` + `ordinal` ≥ 1) returns `{state, steps, rollback}` or `null` if no record exists. `observe` reacts to ledger events whose payload `action` is `window.step`; `sweep` runs every 60 seconds.

## Contracts

`approve` validates `Schedule` (`startsAt` datetime, `minutes` 5–1440), rejects windows already over by `deps.now()`, and rejects overlaps where another `scheduled`/`running` window shares a service and its `[startsAt, endsAt)` interval intersects the new one. It acquires lock `"core-window"` for every approval, sets `startsAt`/`endsAt` from the input, and records `approver` as `actor.surface` and `approvedAt` as now.

`start` requires the current time to be inside `[startsAt, endsAt]` and every precondition to have a verified report; missing preconditions are listed by name. `pass` requires every step to be `passed`. `roll-back` requires at least one step to be `failed`. `lapse` requires `endsAt` to be in the past. `renew` strips `startsAt`, `endsAt`, `approver`, and `approvedAt`.

Ledger reads go through `reports`, which queries `allLedger` by action, with `since: approvedAt` when approval exists, then keeps only events where `trustedRunner(config, writerOf(event))` holds. `stepStatuses` starts all steps as `pending`, replays reports oldest-first so later reports win, maps `passed`→`passed`, `failed`→`failed`, and any other outcome→`check-effect`, ignoring events for other windows or unknown steps. `unverified` collects preconditions with a `verified` outcome for the record's key. When `allLedger` returns `null`, `start`, `pass`, and `roll-back` guards return `LEDGER_DOWN`, and `resume` returns `steps: null`.

`observe` only acts when the writer is a trusted runner and the record is `running`, then invokes `roll-back` if the outcome is `failed`, otherwise `pass`. `sweep` invokes `lapse` on every `scheduled` record.

## Connections

`windows.ts` imports `z` from `zod`, `IsoTime`/`LiveWindow` from the catalogue core module, `action`/`creation`/`feature`/`query`/`trustedRunner`/`writerOf` and `FeatureModule`/`FeatureRecord`/`ServerContext` types from the engine types module, `SubstrateEvent` from the server types module, and `addSeconds`, `allLedger`, `allRecords`, `Empty`, `field`, `Id`, `isoAt`, `LEDGER_DOWN`, `past`, `Text` from `./shared.ts` in the same directory.

## Review notes

Check approval overlap and time-boundary changes against the interval comparison and the global `core-window` lock, since correctness there depends on all approvals serialising. Check any change to `reports` filtering (`trustedRunner`, `writerOf`, `since: approvedAt`), because step and precondition decisions trust only those retained events. Check `stepStatuses` ordering and its default `check-effect` mapping, as started-but-unresolved steps block `pass` but do not satisfy `roll-back`. Check `observe` dispatch, which routes non-`failed` outcomes to `pass` and relies on that action's guard to reject incomplete evidence. Check `resume` ordinal bounds, which omit the creation maximum of 1000.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/collectors/testkit.ts`
- `packages/mcp-server/src/dataplane/features/corpus/deletes.ts`
- `packages/mcp-server/src/dataplane/features/corpus/digest-gap.ts`
- `packages/mcp-server/src/dataplane/features/corpus/dispute-neardup.ts`
- `packages/mcp-server/src/dataplane/features/corpus/drift-extract.ts`
- `packages/mcp-server/src/dataplane/features/corpus/host.ts`
- `packages/mcp-server/src/dataplane/features/corpus/jobs-migration.ts`
- `packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts`
- `packages/mcp-server/src/dataplane/features/corpus/regression-root.ts`
- `packages/mcp-server/src/dataplane/features/corpus/skip-sync.ts`

## Files

- `packages/mcp-server/src/dataplane/features/core/windows.ts`
