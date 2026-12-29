<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (5/6)","sourcesHash":"d01720e6b1c1b0abfb8b66929468fafa472da03bbfe9f05fb6865989aa0cb406","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/catalogue/recall.ts","packages/mcp-server/src/dataplane/catalogue/sessions.ts","packages/mcp-server/src/dataplane/catalogue/skills.ts","packages/mcp-server/src/dataplane/catalogue/spec.ts","packages/mcp-server/src/dataplane/catalogue/steering.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (5/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a type-level catalogue of Continuum data-plane feature specifications, with no runtime implementation in the files shown.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/spec.ts` exports `FEATURE_SURFACES`, `FEATURE_PHASES`, `FeatureSurface`, `FeaturePhase`, and the generic `FeatureSpec<​Types>` interface that every feature entry must satisfy.
- `packages/mcp-server/src/dataplane/catalogue/recall.ts` exports 34 recall interfaces, the `RecallTypes` name-to-type map, and `RECALL_FEATURES` (`CF-RECALL-01` to `CF-RECALL-17`).
- `packages/mcp-server/src/dataplane/catalogue/sessions.ts` exports 22 session interfaces, `SessionsTypes`, and `SESSIONS_FEATURES` (`CF-SESSIONS-01` to `CF-SESSIONS-17`).
- `packages/mcp-server/src/dataplane/catalogue/skills.ts` exports 33 skill interfaces, `SkillsTypes`, and `SKILLS_FEATURES` (`CF-SKILLS-01` to `CF-SKILLS-17`).
- `packages/mcp-server/src/dataplane/catalogue/steering.ts` exports 18 steering interfaces, `SteeringTypes`, and `STEERING_FEATURES` (`CF-STEERING-01` to `CF-STEERING-18`).
- No callers are shown in these files; the only intra-module use visible is each feature array annotated `as const satisfies readonly FeatureSpec<​...Types>[]`.

## Contracts

- `FeatureSpec` in `packages/mcp-server/src/dataplane/catalogue/spec.ts` requires: an `id` matching `` CF-${Uppercase<​FeatureSurface>}-${string} ``, a `surface` key of `FEATURE_SURFACES`, a `phase` key of `FEATURE_PHASES`, `priority` of `P0`/`P1`/`P2`, and `status` of `catalogued`/`specified`/`built`/`verified`. Every entry shown uses `status: "catalogued"`.
- `FeatureSpec` requires `types` as a non-empty tuple of keys of the module's type map, `states` with at least three entries, `transitions` with at least two, and `acceptance` with at least two strings. Because each array uses `satisfies`, a `types` name absent from the corresponding type map fails typechecking.
- `FEATURE_SURFACES` declares counts including `recall: 17`, `sessions: 17`, `skills: 17`, and `steering: 18`, matching the entry counts in the arrays shown.
- Interfaces in `packages/mcp-server/src/dataplane/catalogue/recall.ts`, `packages/mcp-server/src/dataplane/catalogue/sessions.ts`, and `packages/mcp-server/src/dataplane/catalogue/skills.ts` declare `readonly` fields throughout; interfaces in `packages/mcp-server/src/dataplane/catalogue/steering.ts` do not.
- Fields such as `authz`, `degradation`, `transitions`, `store`, `derived`, `events`, and `idempotencyKey` (shown as `"[redacted]"` in every entry) are data strings in the catalogue entries; no code in these files executes them.

## Connections

- `packages/mcp-server/src/dataplane/catalogue/recall.ts`, `packages/mcp-server/src/dataplane/catalogue/sessions.ts`, `packages/mcp-server/src/dataplane/catalogue/skills.ts`, and `packages/mcp-server/src/dataplane/catalogue/steering.ts` each import only `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`, except steering, which additionally imports types from `../../planning/steering-sessions-store.ts`, `../../planning/steering.ts`, `../../planning/steering-subscriptions.ts`, `../../loop-steering.ts`, and `../../steering-messaging.ts`, reusing them in `UnifiedDirective`, `InboxProjection`, `DeliveryReceipt`, `PauseGate`, `DirectiveRetarget`, `LivenessView`, and `SteeringContextItem`.
- Entries declare cross-feature links in `dependsOn`, for example `CF-RECALL-03` on `CF-RECALL-02`, `CF-SESSIONS-17` on `CF-SESSIONS-16`, `CF-SKILLS-14` on `CF-SKILLS-13`, `CF-STEERING-03` on `CF-STEERING-02`, and several steering entries on `CF-LEDGER-01`, which is not defined in the files shown.
- Entries name external stores and derived copies as strings, including `postgres:`, `dragonfly:`, `greptime:`, `databend:`, `timescale:`, and `spacetime:` prefixes.

## Review notes

- When adding or renaming a type, update the module's type-map interface and every `types` tuple together; the `satisfies` clause catches a missing map entry but not a stale map entry that no feature references.
- Check new entries against the `FEATURE_SURFACES` count for that surface, keep `id` numbering unique and sequential, and confirm `surface` matches the file's surface.
- Verify each `transitions` string names states present in that entry's `states`, each `dependsOn` id exists, and `phase`, `priority`, and `status` use only the literal values `FeatureSpec` permits.
- In `packages/mcp-server/src/dataplane/catalogue/steering.ts`, confirm reused imported type fields (for example `PlanningDirective["action"]` and `LiveSessionSnapshot["expiresAt"]`) still exist upstream, since several catalogue types are indexed from them.
- Treat changed `authz`, `degradation`, `acceptance`, `store`, or `events` strings as specification changes only; these files contain no enforcement code to update alongside them.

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
