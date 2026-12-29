<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/catalogue (2/6)","sourcesHash":"b8f4f0e59a4baf679349e139e2cf06931c1ac5b244a1918bb6cf7d2a99d2ed7b","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/dataplane/catalogue/governance.ts","packages/mcp-server/src/dataplane/catalogue/identity.ts","packages/mcp-server/src/dataplane/catalogue/index.ts","packages/mcp-server/src/dataplane/catalogue/insights.ts","packages/mcp-server/src/dataplane/catalogue/lakehouse.ts"]} -->
# packages/mcp-server/src/dataplane/catalogue (2/6)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module is the declarative feature catalogue for the Continuum data plane, defining typed feature specifications grouped by surface in `packages/mcp-server/src/dataplane/catalogue/governance.ts`, `packages/mcp-server/src/dataplane/catalogue/identity.ts`, `packages/mcp-server/src/dataplane/catalogue/insights.ts`, `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts`, and aggregated in `packages/mcp-server/src/dataplane/catalogue/index.ts`.

## Interface

`packages/mcp-server/src/dataplane/catalogue/governance.ts` exports 32 `Governance*` readonly interfaces, the `GovernanceTypes` map, and `GOVERNANCE_FEATURES` (`CF-GOVERNANCE-01` to `CF-GOVERNANCE-16`). `packages/mcp-server/src/dataplane/catalogue/identity.ts` exports `Identity*` readonly interfaces, the `IdentityTypes` map, and `IDENTITY_FEATURES` (`CF-IDENTITY-01` to `CF-IDENTITY-16`). `packages/mcp-server/src/dataplane/catalogue/insights.ts` exports insight, digest, calibration, health, rollup, and related readonly interfaces, the `InsightsTypes` map, and `INSIGHTS_FEATURES` (`CF-INSIGHTS-01` to `CF-INSIGHTS-16`). `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts` exports `AnalyticsEngine`, `ColumnContract`, and archive, expiry, sync, parity, and storage interfaces, the `LakehouseTypes` map, and `LAKEHOUSE_FEATURES` (`CF-LAKEHOUSE-01` to `CF-LAKEHOUSE-12`). Within the shown source, only `packages/mcp-server/src/dataplane/catalogue/index.ts` calls these exports: it imports each surface array and builds `FEATURES_BY_SURFACE`, keyed by surface name, and `FEATURES`, the flattened concatenation via `Object.values(...).flat()`.

## Contracts

The shown files contain type definitions and `as const satisfies readonly FeatureSpec<​...Types>[]` arrays, with no runtime functions, validation, persistence, or event emission. Each entry declares `id`, `surface`, `name`, `problem`, `types`, `states`, `transitions`, `store`, `derived`, `idempotencyKey`, `events`, `authz`, `degradation`, `acceptance`, `dependsOn`, `phase`, `priority`, and `status`. Declared invariants are therefore data, not code enforced in these files: state names and transition strings, cited type names, store and derived-store identifiers, event names, and `dependsOn` references must remain mutually consistent for downstream consumers. Failure behaviour is likewise declared per feature in `degradation` and negative `acceptance` cases rather than implemented here. `status` is `"built"` on every shown entry, phases are `166` except `packages/mcp-server/src/dataplane/catalogue/lakehouse.ts` at `161`, `164`, and `165`, and `idempotencyKey` values are redacted in the given source.

## Connections

Each surface file imports only `FeatureSpec` as a type from `./spec.ts`, whose definition was not shown. `packages/mcp-server/src/dataplane/catalogue/index.ts` imports all 24 surface arrays and types `FEATURES_BY_SURFACE` as `Record<​FeatureSurface, readonly unknown[]>`; the contents of the other 19 surface files were not shown. Declared cross-feature dependencies include governance chains such as `CF-GOVERNANCE-02` on `CF-GOVERNANCE-01`, insights chains such as `CF-INSIGHTS-02` on `CF-INSIGHTS-01`, identity references to `CF-MEMORY-10` and `CF-MEMORY-11`, and lakehouse references to `CF-SUBSTRATE-01`. Declared stores span `postgres:`, `timescale:`, `databend:`, `iceberg:`, `dragonfly:`, `greptime:`, and `superset:` identifiers.

## Review notes

Check that every name in a feature's `types` array exists in the corresponding exported `*Types` map and interface set, that `states` cover every state named in `transitions`, and that transition actors match the declared `authz` text. Check `dependsOn` for cycles, dangling IDs, and cross-surface references that exist in the full catalogue. Verify `store`, `derived`, and `events` naming stays consistent with consumers outside these files, since nothing here enforces them. Treat `authz`, `degradation`, and `acceptance` strings as specifications to test elsewhere, not as evidence of implemented behaviour.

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
