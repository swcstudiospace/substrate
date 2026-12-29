<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (5/6)","sourcesHash":"ad9173c31aa0a1279f34997446b1578c4d8e3361f8c4907bc784dbffb3310146","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/recall.ts","packages/mcp-server/src/dataplane/catalogue/sessions.ts","packages/mcp-server/src/dataplane/catalogue/skills.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (5/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a declarative catalogue of Continuum data-plane feature specifications, their data types, lifecycles, stores, and acceptance criteria for the recall, sessions, skills, and steering surfaces shown.

## Interface

`packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FEATURE_PHASES`, `FeatureSurface`, `FeaturePhase`, and `FeatureSpec<​Types>`, which define the common shape every feature entry must satisfy. `packages/mcp-server/src/dataplane/catalogue/recall.ts` exports 34 `Recall*` interfaces, the `RecallTypes` map, and `RECALL_FEATURES` with 17 entries (`CF-RECALL-01` to `CF-RECALL-17`). `packages/mcp-server/src/dataplane/catalogue/sessions.ts` exports 22 `Session*` interfaces, `SessionsTypes`, and `SESSIONS_FEATURES` with 17 entries (`CF-SESSIONS-01` to `CF-SESSIONS-17`). `packages/mcp-server/src/dataplane/catalogue/skills.ts` exports 34 `Skill*` interfaces, `SkillsTypes`, and `SKILLS_FEATURES` with 17 entries (`CF-SKILLS-01` to `CF-SKILLS-17`). `packages/mcp-server/src/dataplane/catalogue/steering.ts` exports 18 steering interfaces, `SteeringTypes`, and `STEERING_FEATURES` with 18 entries (`CF-STEERING-01` to `CF-STEERING-18`). No callers of these exports are shown in the given source; each feature array is locally constrained with `as const satisfies readonly FeatureSpec<​...Types>[]`.

## Contracts

`FeatureSpec` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` requires `id` matching the template `` CF-${Uppercase<​FeatureSurface>}-${string} ``, `types` as a non-empty tuple of keys from the surface type map, `states` with at least three entries, `transitions` with at least two entries, `events` with at least one entry, `acceptance` with at least two entries, `phase` as a key of `FEATURE_PHASES`, `priority` as `P0`, `P1`, or `P2`, and `status` as `catalogued`, `specified`, `built`, or `verified`. Because each array uses `satisfies`, a name in a feature's `types` that is not a key of the corresponding type map fails type checking. The recall, sessions, and skills interfaces shown declare their fields `readonly`, including `readonly` arrays and records; the steering interfaces in `packages/mcp-server/src/dataplane/catalogue/steering.ts` do not, except where imported types impose it. All lifecycle, authorisation, degradation, idempotency, and acceptance behaviour in these files is stored as string or array data in the feature entries; the shown code contains no functions that execute those transitions or enforce those guards at runtime.

## Connections

All four surface files import `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`. `packages/mcp-server/src/dataplane/catalogue/steering.ts` additionally imports types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, `../../loop-steering.ts`, and `../../steering-messaging.ts`, reusing existing directive, snapshot, record, receipt, and message-meta types. Feature-to-feature linkage is declared through the `dependsOn` string arrays, for example recall features depending on `CF-RECALL-01`, sessions features depending on earlier session features, skills features depending on `CF-SKILLS-13` or `CF-SESSIONS-*` analogues within their own surface, and steering features depending on other `CF-STEERING-*` entries and on `CF-LEDGER-01`. Stores and derived copies are named as strings such as `postgres:...`, `dragonfly:...`, `greptime:...`, `spacetime:...`, and `timescale:...`; no store access code is shown.

## Review notes

Check that any added or renamed data type is added both as an exported interface and to the surface's type map, and that each feature's `types` tuple names only those keys. Check that feature counts still match `FEATURE_SURFACES` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` for the surfaces shown: recall 17, sessions 17, skills 17, and steering 18. Check that `id` prefixes, `surface` values, `phase`, `priority`, and `status` remain within the unions and templates defined by `FeatureSpec`. Check `dependsOn` manually, since it is typed only as `readonly string[]` and a misspelled feature id will not fail the `satisfies` check. Treat changes to `states`, `transitions`, `authz`, `degradation`, and `acceptance` strings as specification changes only; the shown files provide no implementation or test that executes them.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/dataplane/engine/engine.ts`
- `packages/mcp-server/src/dataplane/engine/pg-store.ts`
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
- `packages/mcp-server/src/dataplane/features/core/shared.ts`

## Files

- `packages/mcp-server/src/dataplane/catalogue/recall.ts`
- `packages/mcp-server/src/dataplane/catalogue/sessions.ts`
- `packages/mcp-server/src/dataplane/catalogue/skills.ts`
- `packages/mcp-server/src/dataplane/catalogue/spec.ts`
- `packages/mcp-server/src/dataplane/catalogue/steering.ts`
