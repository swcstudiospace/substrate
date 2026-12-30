<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (2/6)","sourcesHash":"a2fd46706e1e17fd6b1439c1c946270d58b83ebd2f27452ea730fe0f5b5d3966","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/catalogue/governance.ts","packages/mcp-server/src/dataplane/catalogue/identity.ts","packages/mcp-server/src/dataplane/catalogue/index.ts","packages/mcp-server/src/dataplane/catalogue/insights.ts","packages/mcp-server/src/dataplane/catalogue/lakehouse.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (2/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines declarative catalogue entries for governance, identity, insights, and lakehouse features, plus an index that aggregates feature arrays by surface.

## Interface

- `packages/mcp-server/src/dataplane/catalogue/governance.ts` exports 32 `Governance*` interfaces, the `GovernanceTypes` map, and `GOVERNANCE_FEATURES` with entries `CF-GOVERNANCE-01` to `CF-GOVERNANCE-16`.
- `packages/mcp-server/src/dataplane/catalogue/identity.ts` exports 32 `Identity*` interfaces, the `IdentityTypes` map, and `IDENTITY_FEATURES` with entries `CF-IDENTITY-01` to `CF-IDENTITY-16`.
- `packages/mcp-server/src/dataplane/catalogue/insights.ts` exports 32 insight-related interfaces, the `InsightsTypes` map, and `INSIGHTS_FEATURES` with entries `CF-INSIGHTS-01` to `CF-INSIGHTS-16`.
- `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts` exports `AnalyticsEngine`, 12 record interfaces, the `LakehouseTypes` map, and `LAKEHOUSE_FEATURES` with entries `CF-LAKEHOUSE-01` to `CF-LAKEHOUSE-12`.
- `packages/mcp-server/src/dataplane/catalogue/index.ts` exports `FEATURES_BY_SURFACE` and `FEATURES`; within the shown sources, only this file imports the four feature arrays above, and no other caller is shown.

## Contracts

- The shown files contain only type definitions and data literals; no functions or runtime validation are shown.
- Each feature array is declared `as const satisfies readonly FeatureSpec<​...Types>[]`, tying its literal entries to the corresponding `*Types` map at compile time.
- Exported record interfaces use `readonly` fields, and several fields are restricted to string-literal unions, such as dispositions, outcomes, comparators, and targets in the shown interfaces.
- Each feature entry carries fields including `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`; some entries also carry `when`. The `transitions`, `authz`, and `degradation` values are strings in these literals, not executable checks in the shown code.
- In the shown literals, `idempotencyKey` appears as `"[redacted]"` throughout.

## Connections

- Each of the four feature files imports only the `FeatureSpec` type from `./spec.ts`; the contents of that file are not shown.
- `packages/mcp-server/src/dataplane/catalogue/index.ts` also imports feature arrays for 20 further surfaces whose files are not shown, and maps all 24 surfaces in `FEATURES_BY_SURFACE` before flattening them into `FEATURES`.
- Feature entries name other entries in `dependsOn`, for example within governance, identity, insights, and lakehouse, and across surfaces in a few identity and lakehouse entries.
- Entries name storage and derived locations as strings, including `postgres:`, `timescale:`, `dragonfly:`, `databend:`, `iceberg:`, `greptime:`, and `superset:` prefixes.

## Review notes

- When adding or renaming a record type, check that the interface, the `*Types` map entry, and every feature `types` list that references it stay consistent.
- When adding a feature, check that its `id` is unique in the shown arrays, its `surface` matches the file's surface, and every `dependsOn` value names an entry that exists in the shown data or is intentionally external to it.
- Check state names against `transitions` strings: governance, identity, and insights use lowercase state names, while lakehouse uses uppercase names.
- Treat changes to `store`, `derived`, `events`, `authz`, and `degradation` strings as contract-text changes, since the shown code does not itself execute them.
- Do not infer the shape of `FeatureSpec` or the behaviour of the other 20 surface files from these sources; neither is shown here.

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

- `packages/mcp-server/src/dataplane/catalogue/governance.ts`
- `packages/mcp-server/src/dataplane/catalogue/identity.ts`
- `packages/mcp-server/src/dataplane/catalogue/index.ts`
- `packages/mcp-server/src/dataplane/catalogue/insights.ts`
- `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts`
