<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (5/6)","sourcesHash":"9fee21731549e9c58f0d3f8834217d18b9863ebd727352b4a9ed1dff17ee8308","sourceSha":"be719f13bbfeff71c5560aeace9a615a204a9f2a","sources":["packages/mcp-server/src/dataplane/catalogue/recall.ts","packages/mcp-server/src/dataplane/catalogue/sessions.ts","packages/mcp-server/src/dataplane/catalogue/skills.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (5/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a declarative catalogue of data-plane feature specifications, their lifecycle descriptions, and the data types named by each feature.

## Interface

`packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FeatureSurface`, `FEATURE_PHASES`, `FeaturePhase`, and `FeatureSpec<​Types>`. The other shown files import only `FeatureSpec` as a type, plus additional type-only imports in `packages/mcp-server/src/dataplane/catalogue/steering.ts`.

`packages/mcp-server/src/dataplane/catalogue/recall.ts` exports 34 interfaces, the `RecallTypes` registry, and `RECALL_FEATURES` with entries `CF-RECALL-01` to `CF-RECALL-17`. `packages/mcp-server/src/dataplane/catalogue/sessions.ts` exports 22 interfaces, `SessionsTypes`, and `SESSIONS_FEATURES` (`CF-SESSIONS-01`–`17`). `packages/mcp-server/src/dataplane/catalogue/skills.ts` exports 34 interfaces, `SkillsTypes`, and `SKILLS_FEATURES` (`CF-SKILLS-01`–`17`). `packages/mcp-server/src/dataplane/catalogue/steering.ts` exports 18 interfaces, `SteeringTypes`, and `STEERING_FEATURES` (`CF-STEERING-01`–`18`).

No function, class, or runtime caller is shown in these files. Each feature array is declared `as const satisfies readonly FeatureSpec<​...>[]`, so consumption shown here is compile-time type checking against its surface registry.

## Contracts

`FeatureSpec` requires an `id` matching `` CF-${Uppercase<​FeatureSurface>}-${string} ``, a valid `surface` and `phase`, `priority` of `P0`, `P1`, or `P2`, and `status` of `catalogued`, `specified`, `built`, or `verified`. Its `types` must be a non-empty tuple of keys from the supplied registry, `states` at least three strings, `transitions` and `acceptance` at least two strings, and `events` at least one string. Other required fields are `name`, `problem`, `store`, `derived`, `idempotencyKey`, `authz`, `degradation`, and `dependsOn`; `when` is optional.

Interfaces in the recall, sessions, and skills files mark their fields `readonly`; the steering interfaces do not. Lifecycle behaviour, authorisation, degradation, acceptance criteria, stores, derived locations, and event names are string or array data inside descriptors, not executable logic shown in these files.

## Connections

Feature-level dependencies are recorded in `dependsOn`, including cross-file references from steering entries to `CF-LEDGER-01`, which is not defined in the shown files. `packages/mcp-server/src/dataplane/catalogue/steering.ts` also references types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, and `../../steering-messaging.ts`. Descriptors name stores and derived locations such as Postgres, Timescale, Dragonfly, Greptime, Databend, SpacetimeDB, and JetStream; no connection code is shown.

## Review notes

Check that every `types` entry is a key of the matching registry and that renaming an interface updates both places. Keep array lengths consistent with `FEATURE_SURFACES` in `packages/mcp-server/src/dataplane/catalogue/spec.ts`: recall 17, sessions 17, skills 17, and steering 18. Verify `dependsOn` identifiers exist, transitions name declared states, and `phase`, `priority`, and `status` remain within the unions defined by `FeatureSpec`. Treat changes to `store`, `derived`, `events`, `authz`, and `degradation` as specification changes only, unless implementation files outside the shown sources are also changed.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
- `packages/mcp-server/src/dataplane/engine/tools.ts`
- `packages/mcp-server/src/dataplane/engine/types.ts`
- `packages/mcp-server/src/dataplane/features/collectors/capture.ts`
- `packages/mcp-server/src/dataplane/features/collectors/hosts.ts`
- `packages/mcp-server/src/dataplane/features/collectors/memory.ts`
- `packages/mcp-server/src/dataplane/features/collectors/sessions.ts`
- `packages/mcp-server/src/dataplane/features/collectors/transcripts.ts`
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

## Files

- `packages/mcp-server/src/dataplane/catalogue/recall.ts`
- `packages/mcp-server/src/dataplane/catalogue/sessions.ts`
- `packages/mcp-server/src/dataplane/catalogue/skills.ts`
- `packages/mcp-server/src/dataplane/catalogue/spec.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
