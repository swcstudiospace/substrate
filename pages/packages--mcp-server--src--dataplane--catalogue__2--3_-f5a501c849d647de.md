<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (2/3)","sourcesHash":"c77b724f690293204324f23a27d3ba56937772e53fc837cd5a131cc6991f13ff","sourceSha":"cf3af6e84ecdddd38e825b27dae1d83e95779867","sources":["packages/mcp-server/src/dataplane/catalogue/observability.ts","packages/mcp-server/src/dataplane/catalogue/realm.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts","packages/mcp-server/src/dataplane/catalogue/substrate.ts","packages/mcp-server/src/dataplane/catalogue/swarm.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is a type-level catalogue of specified-but-separately-implemented data plane features, grouped by surface.

## Interface

Each surface module in `packages/mcp-server/src/dataplane/catalogue/observability.ts`, `packages/mcp-server/src/dataplane/catalogue/realm.ts`, `packages/mcp-server/src/dataplane/catalogue/steering.ts`, `packages/mcp-server/src/dataplane/catalogue/substrate.ts`, and `packages/mcp-server/src/dataplane/catalogue/swarm.ts` exports named data types, a `<​Surface>Types` interface mapping those names to the types, and a `readonly` feature array: `OBSERVABILITY_FEATURES` (12 entries, `CF-OBSERVABILITY-01`–`12`), `REALM_FEATURES` (12), `STEERING_FEATURES` (18), `SUBSTRATE_FEATURES` (12), and `SWARM_FEATURES` (22). `packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FeatureSurface`, `FEATURE_PHASES`, `FeaturePhase`, and `FeatureSpec<​Types>`. No caller is shown in the provided sources; consumption is via the `satisfies readonly FeatureSpec<​...>[]` typecheck on each array.

## Contracts

`FeatureSpec` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` requires, at type level only: an `id` matching `` CF-${Uppercase<​FeatureSurface>}-${string} ``, a non-empty `types` tuple whose elements are `keyof Types`, at least three `states`, at least two `transitions` and `acceptance` strings, at least one `events` string, a `phase` that is a key of `FEATURE_PHASES` (156–165), `priority` of `"P0" | "P1" | "P2"`, and `status` of `"catalogued" | "specified" | "built" | "verified"`. All fields are `readonly`. Every entry shown has `status: "catalogued"`. No functions, validation, I/O, or runtime enforcement appear in these files; `problem`, `authz`, `degradation`, `transitions`, and `acceptance` are string data recorded per feature, not executed behaviour. In `packages/mcp-server/src/dataplane/catalogue/realm.ts`, identifiers are branded strings via `Brand<​T, B>` (e.g. `SessionId`, `ActorId`, `Sha256`) and lifecycles are discriminated unions on `status` (e.g. `HeldWriteState`, `ExecControlState`); `packages/mcp-server/src/dataplane/catalogue/steering.ts` instead reuses imported shapes, e.g. `UnifiedDirective.verb` from `PlanningDirective["action"]`.

## Connections

All five surface modules import only `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, except `packages/mcp-server/src/dataplane/catalogue/steering.ts`, which also imports types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, `../../loop-steering.ts`, and `../../steering-messaging.ts`. Cross-feature links exist only as `dependsOn` string arrays, e.g. `CF-OBSERVABILITY-02` and `-03` depend on `CF-OBSERVABILITY-01`, `CF-STEERING-01` on `CF-STEERING-02`, and `CF-SWARM-06` on `CF-SWARM-01` and `CF-SWARM-04`. `store` and `derived` fields name stores as strings (e.g. `greptime:traces`, `postgres:realm_held_writes`, `timescale:tool_call_receipts`, `sqlite:swarm.tasks`, `spacetime:live_directive`); no code in these files opens those stores. Event names not yet registered are prefixed `proposed:` in the data.

## Review notes

Check that any new type is added to both the exports and the surface's `Types` interface, or the `satisfies` clause fails; that `types`, `states`, and `transitions` in an entry stay mutually consistent, since the compiler checks name membership but not that transition endpoints match `states`. Verify each array length still matches `FEATURE_SURFACES` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` for its surface. Confirm `dependsOn` ids refer to existing entries, `phase` stays within 156–165, and new unregistered event subjects keep the `proposed:` prefix. Treat changes to `status` as claims about implementation progress that these files cannot themselves evidence.

<!-- openwiki:generated -->

## Files

- `packages/mcp-server/src/dataplane/catalogue/observability.ts`
- `packages/mcp-server/src/dataplane/catalogue/realm.ts`
- `packages/mcp-server/src/dataplane/catalogue/spec.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
- `packages/mcp-server/src/dataplane/catalogue/substrate.ts`
- `packages/mcp-server/src/dataplane/catalogue/swarm.ts`
