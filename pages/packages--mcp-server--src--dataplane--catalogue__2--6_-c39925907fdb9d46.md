<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (2/6)","sourcesHash":"6eac54882f99d5bd1ded453d97b73ba6b3a833c19ce8673c587a00502fce6b6e","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/dataplane/catalogue/governance.ts","packages/mcp-server/src/dataplane/catalogue/identity.ts","packages/mcp-server/src/dataplane/catalogue/index.ts","packages/mcp-server/src/dataplane/catalogue/insights.ts","packages/mcp-server/src/dataplane/catalogue/lakehouse.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (2/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is a declarative catalogue of Continuum data-plane features, recording their payload types, lifecycle descriptions, storage identifiers, events, and dependencies without implementing the described behaviour.

## Interface

`packages/mcp-server/src/dataplane/catalogue/governance.ts` exports 32 `Governance*` interfaces, the `GovernanceTypes` mapping, and `GOVERNANCE_FEATURES` (`CF-GOVERNANCE-01`–`16`). `packages/mcp-server/src/dataplane/catalogue/identity.ts` exports 32 `Identity*` interfaces, `IdentityTypes`, and `IDENTITY_FEATURES` (`CF-IDENTITY-01`–`16`). `packages/mcp-server/src/dataplane/catalogue/insights.ts` exports 32 insight-related interfaces, `InsightsTypes`, and `INSIGHTS_FEATURES` (`CF-INSIGHTS-01`–`16`). `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts` exports `AnalyticsEngine`, 12 record interfaces, `LakehouseTypes`, and `LAKEHOUSE_FEATURES` (`CF-LAKEHOUSE-01`–`12`). `packages/mcp-server/src/dataplane/catalogue/index.ts` exports `FEATURES_BY_SURFACE`, keyed by 24 surface names, and `FEATURES`, its flattened values. Within the supplied sources, only `index.ts` imports the four surface modules; no runtime caller of the exported constants is shown.

## Contracts

Each payload interface has `readonly` fields; array-valued fields are `readonly` arrays. Several fields are restricted to literal unions, including dispositions, outcomes, comparators, and `AnalyticsEngine`. Each feature object supplies `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. The four feature arrays are declared `as const` and must satisfy `readonly FeatureSpec<​...>[]`; `FEATURES_BY_SURFACE` must satisfy `Record<​FeatureSurface, readonly unknown[]>`. These are the only checks expressed by the supplied code. The `states`, `transitions`, `authz`, `degradation`, and `acceptance` values are string data describing intended behaviour; no function in these files executes transitions, authorisation, retries, persistence, or event emission.

## Connections

All four surface files type-import `FeatureSpec` from `packages/mcp-server/src/dataplane/catalogue/spec.ts`; `index.ts` also imports `FeatureSurface` from that file and feature arrays from 24 surface modules, including the four described here. Feature-level dependencies are recorded as `dependsOn` identifier strings, both within a surface and across surfaces, for example lakehouse features referencing `CF-SUBSTRATE-01` and identity features referencing memory features. `store` and `derived` fields name external locations using prefixes such as `postgres:`, `timescale:`, `dragonfly:`, `databend:`, `iceberg:`, `superset:`, and `greptime:`; no connection code is present in these files.

## Review notes

Check that every name in a feature's `types` array exists in the corresponding `*Types` mapping and exported interface, and that new interfaces are added to both structures. Verify that feature `id` values remain unique and consistently prefixed, `dependsOn` entries name existing catalogue ids, and cross-surface dependencies added in `index.ts` are reflected by an updated `FEATURES_BY_SURFACE` key. Review changes to literal unions, `readonly` modifiers, nullable fields, and optional fields for consumer compatibility. Treat edits to `states`, `transitions`, `authz`, `degradation`, `events`, `store`, or `derived` as specification changes requiring corresponding implementation changes elsewhere, since these files only catalogue them.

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

- `packages/mcp-server/src/dataplane/catalogue/governance.ts`
- `packages/mcp-server/src/dataplane/catalogue/identity.ts`
- `packages/mcp-server/src/dataplane/catalogue/index.ts`
- `packages/mcp-server/src/dataplane/catalogue/insights.ts`
- `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts`
