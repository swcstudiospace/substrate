<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (5/6)","sourcesHash":"f9afcaf8cf42b78644cc01ab9f741d2f5ade89a5ac2c79b8472412b99a6bbd34","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/recall.ts","packages/mcp-server/src/dataplane/catalogue/sessions.ts","packages/mcp-server/src/dataplane/catalogue/skills.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (5/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part defines the typed feature catalogue entries for the recall, sessions, skills, and steering surfaces of the Continuum data plane.

## Interface

`packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FEATURE_PHASES`, `FeatureSurface`, `FeaturePhase`, and the generic `FeatureSpec<​Types>` interface that every surface array must satisfy. `packages/mcp-server/src/dataplane/catalogue/recall.ts` exports 34 `Recall*` record interfaces, the `RecallTypes` map, and `RECALL_FEATURES` with entries `CF-RECALL-01` to `CF-RECALL-17`. `packages/mcp-server/src/dataplane/catalogue/sessions.ts` exports its `Session*` interfaces, `SessionsTypes`, and `SESSIONS_FEATURES` (`CF-SESSIONS-01`–`17`). `packages/mcp-server/src/dataplane/catalogue/skills.ts` exports its `Skill*` interfaces, `SkillsTypes`, and `SKILLS_FEATURES` (`CF-SKILLS-01`–`17`). `packages/mcp-server/src/dataplane/catalogue/steering.ts` exports 18 directive, receipt, and liveness interfaces, `SteeringTypes`, and `STEERING_FEATURES` (`CF-STEERING-01`–`18`). No callers of these exports are shown in the given files; the only internal use is each surface array annotated `as const satisfies readonly FeatureSpec<​...Types>[]`.

## Contracts

The enforceable contract visible here is type-level only: `FeatureSpec` requires `id` matching `` CF-${Uppercase<​FeatureSurface>}-${string} ``, a non-empty `types` tuple drawn from `keyof Types`, at least three `states`, at least two `transitions` and `acceptance` strings, `phase` restricted to keys of `FEATURE_PHASES`, `priority` of `"P0" | "P1" | "P2"`, and `status` of `"catalogued" | "specified" | "built" | "verified"`, with all fields `readonly`. Because each array uses `satisfies`, a `types` entry that is not a key of that module's types map fails typechecking. All other content — lifecycle guards, `store`, `derived`, `events`, `authz`, `degradation`, and `acceptance` lines — is declarative string data in the entries; no runtime validation, state machine, storage, or authorisation logic appears in these files. All feature entries shown carry `status: "built"`.

## Connections

Each surface file imports only the `FeatureSpec` type from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, except `packages/mcp-server/src/dataplane/catalogue/steering.ts`, which also imports types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, `../../loop-steering.ts`, and `../../steering-messaging.ts`, reusing them inside `UnifiedDirective`, `InboxProjection`, `DeliveryReceipt`, `PauseGate`, `DirectiveRetarget`, `ConditionalDirective`, and `LivenessView`. Cross-references appear as `dependsOn` strings, both within a surface (for example `CF-RECALL-03` on `CF-RECALL-02`, `CF-SESSIONS-08` on `CF-SESSIONS-06` and `CF-SESSIONS-07`, `CF-SKILLS-14` on `CF-SKILLS-13`, `CF-STEERING-18` on `CF-STEERING-02`) and across surfaces (`CF-STEERING-06`, `CF-STEERING-08`, `CF-STEERING-14`, and `CF-STEERING-16` name `CF-LEDGER-01`, which is not defined in the given files). Entries name external stores only as strings, chiefly `postgres:…`, plus `dragonfly:…`, `greptime:…`, `spacetime:…`, `timescale:…`, `databend:…`, and `jetstream:…` derived copies.

## Review notes

When an entry changes, check that every string in `types` exists both as an exported interface and as a key in the module's types map, and that the array length still matches the count declared for that surface in `FEATURE_SURFACES` (recall 17, sessions 17, skills 17, steering 18). Check that `states` and the `FROM->TO when …` strings in `transitions` name the same states, that `dependsOn` ids exist or are deliberately external, and that `phase`, `priority`, and `status` stay within the vocabularies in `packages/mcp-server/src/dataplane/catalogue/spec.ts`. Treat changes to `store`, `derived`, `events`, `authz`, `degradation`, or `acceptance` as specification changes only — nothing in these files implements them, so a reviewer must look elsewhere for the enforcing code. In `packages/mcp-server/src/dataplane/catalogue/steering.ts`, also check that reused imported types still expose the fields and literal unions the local interfaces index into.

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
