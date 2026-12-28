<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (3/3)","sourcesHash":"9949619675b50c962a554b79b8274852108dea22d52daa759a5f3a0939507429","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/fabric/status.ts","packages/mcp-server/src/fabric/subjects.ts","packages/mcp-server/src/fabric/types.ts"]} -->
# packages/mcp-server/src/fabric (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module defines the fabric status model, subject registry, and shared types used to build enum-and-count-only health reports.

## Interface

In `packages/mcp-server/src/fabric/status.ts`, exported row builders include `serviceState`, `configuredEndpointClasses`, `proxyRow`, `corpusRow`, `buildFabricStatus`, `budgetRow`, `planeState`/`planeRow`, `cloudState`/`cloudRow`/`cloudCacheRow`, `natsState`/`natsRow`, `outboxRow`, `archiveRow`, `r2Row`, and `anchorRow`, plus constants `PLANE_RESOURCES` and `FABRIC_OUTBOX_MAX_AGE_S`. `buildFabricStatus` internally calls the private `serviceRow`, `andaRow`, `teiRow`, and `databendRow`, plus `proxyRow`, `corpusRow`, and conditionally `anchorRow`; `cloudRow` calls `cloudState`, and `natsRow` calls `natsState`.

In `packages/mcp-server/src/fabric/subjects.ts`, exports are `FABRIC_SUBJECTS`, `FABRIC_SUBJECTS_VERSION`, `resolveSubject`, `isRegisteredSubject`, `subjectClass`, `subjectFamily`, `literalAllowed`, `SubjectRegistryCache`, and registry/snapshot types. `isRegisteredSubject`, `subjectClass`, and `subjectFamily` delegate to `resolveSubject`.

In `packages/mcp-server/src/fabric/types.ts`, exports include `FABRIC_RESOURCES`, `DB_PLANES`, `RESOURCE_OF_PLANE`, `FABRIC_TOOLS`, `ANDA_RECALL_WORST_FLOOR`, `ANDA_ERROR_BUDGET_MAX`, and interfaces such as `FabricStatus`, `FabricFacts`, `FabricSources`, `ServiceReading`, and `CorpusSloFacts`. No external callers are shown in the given sources.

## Contracts

`serviceState` applies precedence in code order: unconfigured, held-as-degraded, breaker-open-or-not-answered-as-unavailable, half-open-or-degraded-as-degraded, otherwise ok. `proxyRow` is unconfigured with no configured endpoint classes, degraded if any is `direct`, otherwise ok. `corpusRow` is unconfigured when disabled, degraded when `unread` is non-null or `sloBreaches` returns entries, otherwise ok, always attaching readings, thresholds, and breaches when enabled.

`planeState` and `natsState` return `unknown` when mode is `off` or probe is `null`; `cloudState` maps every non-ok, non-unknown plane state to `degraded`. `cloudRow` sets `reason` to `null` only for ok, `not-probed` for unknown, `breaker-open` for an open breaker, otherwise the snapshot failure or `error`. `outboxRow` returns unknown for disabled, missing, failed, or undrained reads and for unreadable oldest-row ages; it is degraded only when pending age exceeds `FABRIC_OUTBOX_MAX_AGE_S`. `archiveRow` returns unknown for missing, failed, or unparseable inputs and clamps age at zero. `r2Row` is unconfigured for null usage and degraded when the larger class share reaches `R2_BUDGET_WARN`. `anchorRow` is unknown when lag is null and degraded when `hasAnchorGap` is true.

In `packages/mcp-server/src/fabric/subjects.ts`, exact subjects beat families and the longest family prefix wins; unregistered subjects resolve to `authoritative`. `literalAllowed` accepts only `fabric.>` as a wildcard literal. `SubjectRegistryCache` throws `RangeError` for non-positive `ttlMs`; `refresh` records load rejection as `unreachable` and malformed snapshots as `invalid` without replacing prior state, rejects snapshots below the static or already-loaded version, and freezes accepted snapshots. `view` serves a fresh snapshot, otherwise the static registry with `degraded` status and a `never-loaded`, failure, or `stale` fallback.

## Connections

`packages/mcp-server/src/fabric/status.ts` imports `sloBreaches` from `@​substrate/corpus`, `hasAnchorGap`, R2 limits, and snapshot or endpoint types from sibling modules. `packages/mcp-server/src/fabric/subjects.ts` has no imports shown and receives its snapshot loader and clock through `SubjectRegistryCacheOptions`. `packages/mcp-server/src/fabric/types.ts` imports corpus SLO types and types from endpoint, embedding, Anda, cognition, analytics, recall, R2, lag, governance, and status modules, including a circular-looking type-only reference back to `packages/mcp-server/src/fabric/status.ts`.

## Review notes

Check state-precedence changes against every row builder, not only `serviceState`, especially unknown-versus-ok and degraded-versus-unavailable boundaries. Preserve conditional omission of optional `FabricStatus` and `FabricFacts` fields in `buildFabricStatus`. When changing `FABRIC_SUBJECTS`, also change `FABRIC_SUBJECTS_VERSION` and re-check family overlap, legacy entries, and snapshot validation that pins static subjects’ class and legacy flags. Verify new row fields remain within the closed names, enums, counts, and timestamps represented by the given types.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cache.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/session-registry.ts`
- `scripts/dashboards.ts`
- `scripts/fabric-coverage-check.ts`
- `scripts/fabric-replay.ts`

## Files

- `packages/mcp-server/src/fabric/status.ts`
- `packages/mcp-server/src/fabric/subjects.ts`
- `packages/mcp-server/src/fabric/types.ts`
