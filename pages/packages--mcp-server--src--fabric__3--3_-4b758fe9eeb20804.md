<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (3/3)","sourcesHash":"ab5be17b2406f055238b4f7a92f1ae8c62a329ff2b7641b7df6cca3629c210ab","sourceSha":"b32fdc53b2ec56832fc8cfc4c26c0a9d0dbee1e6","sources":["packages/mcp-server/src/fabric/shared-context.ts","packages/mcp-server/src/fabric/status.ts","packages/mcp-server/src/fabric/subjects.ts","packages/mcp-server/src/fabric/types.ts"]} -->
# packages/mcp-server/src/fabric (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the shared-context cache store, the fabric subject registry, shared fabric types, and pure functions that convert fabric facts and snapshots into status rows.

## Interface

- `packages/mcp-server/src/fabric/shared-context.ts` exports `SHARED_PREFIX`, `SHARED_AGENTS`, `SHARED_KINDS`, `SHARED_KIND_TTL`, `sharedTtlS`, `sharedKey`, `parseSharedKey`, `stableSharedKey`, `sharedClaimKey`, `SharedContextStore` with `get`, `put`, `getOrLoad`, `claim`, and `health`, plus `createSharedContextStore`.
- `packages/mcp-server/src/fabric/status.ts` exports `serviceState`, `configuredEndpointClasses`, `proxyRow`, `corpusRow`, `buildFabricStatus`, `budgetRow`, `PLANE_RESOURCES`, `planeState`, `planeRow`, `cloudState`, `cloudRow`, `cloudCacheRow`, `natsState`, `natsRow`, `outboxRow`, `archiveRow`, `r2Row`, `anchorRow`, associated row/snapshot types, and `FABRIC_OUTBOX_MAX_AGE_S`.
- `packages/mcp-server/src/fabric/subjects.ts` exports `FABRIC_SUBJECTS`, `FABRIC_SUBJECTS_VERSION`, `resolveSubject`, `isRegisteredSubject`, `subjectClass`, `subjectFamily`, `literalAllowed`, registry types, and `SubjectRegistryCache` with `refresh` and `view`.
- `packages/mcp-server/src/fabric/types.ts` exports `FABRIC_RESOURCES`, `DB_PLANES`, `RESOURCE_OF_PLANE`, `FABRIC_TOOLS`, `ANDA_RECALL_WORST_FLOOR`, `ANDA_ERROR_BUDGET_MAX`, and the `FabricFacts`, `FabricStatus`, `FabricSources`, `FabricHealthView`, `FabricHealthParts`, and `FabricConfigView` types. Within the shown files, `status.ts` consumes types from `types.ts` and `RegistryView` from `subjects.ts`.

## Contracts

- In `packages/mcp-server/src/fabric/shared-context.ts`, `sharedKey` validates agent and kind against fixed lists and graph/stable-key segments against `/^[A-Za-z0-9._-]+$/` with length 1–512, throwing `TypeError` on failure; `parseSharedKey` returns `null` for non-matching prefixes, wrong part counts, unknown agents/kinds, or invalid segments. TTLs are fixed as `output: 60`, `context: 300`, and `recall: 600` seconds. `getOrLoad` returns a cache hit when non-null, otherwise calls `load()` and writes back only when `cache.gateAllows()` is true. `claim` throws `TypeError` for a claimId outside 1–256 characters, returns `"bypass"` and increments `claimBypasses` when the gate disallows, otherwise delegates to `claimShared` and increments counters by outcome.
- In `packages/mcp-server/src/fabric/status.ts`, `serviceState` applies precedence in order: unconfigured, held, breaker-open-or-unanswered, half-open-or-degraded, then ok. `proxyRow`, `corpusRow`, `planeState`, `cloudState`, `natsState`, `outboxRow`, `archiveRow`, `r2Row`, and `anchorRow` are deterministic functions of their inputs; unknown, missing, failed, or unparsed readings map to `unknown`, `unconfigured`, or degraded states as coded, and `outboxRow` uses `FABRIC_OUTBOX_MAX_AGE_S = 60`. `buildFabricStatus` emits ten resource rows in fixed order and counts rows by state, adding optional sections only when the corresponding facts fields are present.
- In `packages/mcp-server/src/fabric/subjects.ts`, literal subjects require the `fabric.` prefix, at least two non-empty tokens, and no whitespace, `*`, or `>` inside tokens. `resolveSubject` returns exact matches first and otherwise the longest matching family prefix; `subjectClass` defaults unregistered subjects to `"authoritative"`, and `subjectFamily` returns `"unregistered"` when unresolved. `SubjectRegistryCache` throws `RangeError` for non-positive `ttlMs`; `refresh` records load failure or invalid snapshots without replacing state, rejects snapshots below the maximum of `FABRIC_SUBJECTS_VERSION` and any loaded version, and `view` returns the snapshot only while fresh, otherwise the static registry with a fallback reason.

## Connections

- `packages/mcp-server/src/fabric/shared-context.ts` depends on `node:crypto` and on `CACHE_PREFIX`, `canonical`, `CacheHealth`, and `ReadThroughCache` from `../cache.ts`; all cache operations go through `getShared`, `putShared`, `claimShared`, `gateAllows`, and `health` on that injected cache.
- `packages/mcp-server/src/fabric/status.ts` depends on `sloBreaches` from `@​substrate/corpus`, `residencyView` from `./governance.ts`, `hasAnchorGap` from `../loop-anchor-economics.ts`, R2 constants from `../r2.ts`, and types from `./types.ts`, `./subjects.ts`, `../dataplane-router.ts`, `../db-endpoints.ts`, `../bridge-budget.ts`, `../planes/nats.ts`, and `../planes/plane-kit.ts`.
- `packages/mcp-server/src/fabric/subjects.ts` has no runtime imports in the shown source; snapshot loading and time are injected through `SubjectRegistryCacheOptions`.
- `packages/mcp-server/src/fabric/types.ts` imports types from `@​substrate/corpus`, `../db-endpoints.ts`, `../planes/tei.ts`, `../embed-economics.ts`, `../embed-router.ts`, `../anda/fsm.ts`, `./status.ts`, `../planes/nats.ts`, `./subjects.ts`, `../planes/plane-kit.ts`, `../cognition-runtime.ts`, `../extra-planes-analytics.ts`, `../recall-enhance-runtime.ts`, `../r2.ts`, `./lag.ts`, and `./governance.ts`.

## Review notes

- Check changes to key construction, segment validation, TTL mapping, gate checks, and claim counters together, since `getOrLoad` and `claim` rely on the cache's gate rather than a separate one.
- Check any change to `FABRIC_SUBJECTS` against `FABRIC_SUBJECTS_VERSION`, exact-versus-family precedence, snapshot validation that pins static `class` and `legacy`, and the rule rejecting extra entries that would reclassify statically resolved subjects.
- Check status changes for precedence order, the distinction between `unknown`, `unconfigured`, `degraded`, and `unavailable`, and whether optional `FabricStatus` sections remain absent when their facts are absent.
- Check type changes in `packages/mcp-server/src/fabric/types.ts` for effects on `status.ts` row construction and on the optional fields of `FabricFacts` and `FabricSources`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/cache.ts`
- `packages/mcp-server/src/cross-layer-reconcile-run.ts`
- `packages/mcp-server/src/cross-resource-run.ts`
- `packages/mcp-server/src/dataplane-router.ts`
- `packages/mcp-server/src/dataplane/features/events/health.ts`
- `packages/mcp-server/src/dataplane/features/substrate/calls.ts`
- `packages/mcp-server/src/dataplane/features/substrate/completeness.ts`
- `packages/mcp-server/src/dataplane/features/substrate/derived-queue.ts`
- `packages/mcp-server/src/dataplane/hooks/rooms.ts`
- `packages/mcp-server/src/dataplane/hooks/substrate.ts`
- `packages/mcp-server/src/dataplane/hooks/tool-dispatch.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/planes/cloud.ts`
- `packages/mcp-server/src/planes/nats.ts`
- `packages/mcp-server/src/session-registry.ts`
- `scripts/dashboards.ts`
- `scripts/expiry-dry-run.ts`
- `scripts/fabric-coverage-check.ts`
- `scripts/fabric-replay.ts`

## Files

- `packages/mcp-server/src/fabric/shared-context.ts`
- `packages/mcp-server/src/fabric/status.ts`
- `packages/mcp-server/src/fabric/subjects.ts`
- `packages/mcp-server/src/fabric/types.ts`
