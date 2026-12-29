<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (3/3)","sourcesHash":"e7f028324bfc93642d988b479bdb87995e58cfd1cad1a7d6a3ff55c9a0a4adb7","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/fabric/shared-context.ts","packages/mcp-server/src/fabric/status.ts","packages/mcp-server/src/fabric/subjects.ts","packages/mcp-server/src/fabric/types.ts"]} -->
# packages/mcp-server/src/fabric (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/fabric` provides a shared-context cache lane, a fabric subject registry, pure status-row builders, and the shared types connecting them.

## Interface

`packages/mcp-server/src/fabric/shared-context.ts` exports `SHARED_PREFIX`, `SHARED_AGENTS`, `SHARED_KINDS`, `SHARED_KIND_TTL`, `sharedTtlS()`, `sharedKey()`, `parseSharedKey()`, `stableSharedKey()`, `sharedClaimKey()`, `SharedContextStore`, `createSharedContextStore()`, and the `SharedAgent`, `SharedKind`, `SharedClaimOutcome`, and `SharedContextHealth` types. `SharedContextStore` exposes `get()`, `put()`, `getOrLoad()`, `claim()`, and `health()` over an injected `ReadThroughCache`.

`packages/mcp-server/src/fabric/subjects.ts` exports `FABRIC_SUBJECTS`, `FABRIC_SUBJECTS_VERSION`, `resolveSubject()`, `isRegisteredSubject()`, `subjectClass()`, `subjectFamily()`, `literalAllowed()`, `SubjectRegistryCache` with `refresh()` and `view()`, and related entry, snapshot, and view types.

`packages/mcp-server/src/fabric/status.ts` exports row builders including `serviceState()`, `proxyRow()`, `corpusRow()`, `buildFabricStatus()`, `budgetRow()`, `planeState()`, `planeRow()`, `cloudState()`, `cloudRow()`, `cloudCacheRow()`, `natsState()`, `natsRow()`, `outboxRow()`, `archiveRow()`, `r2Row()`, and `anchorRow()`, plus `PLANE_RESOURCES` and `FABRIC_OUTBOX_MAX_AGE_S`.

`packages/mcp-server/src/fabric/types.ts` exports `FABRIC_RESOURCES`, `DB_PLANES`, `RESOURCE_OF_PLANE`, `FABRIC_TOOLS`, `ANDA_RECALL_WORST_FLOOR`, `ANDA_ERROR_BUDGET_MAX`, and the `FabricStatus`, `FabricFacts`, `FabricSources`, `FabricHealthView`, `FabricHealthParts`, `FabricConfigView`, `ServiceReading`, and related interfaces. Within the shown files, `status.ts` consumes types from `types.ts` and `RegistryView` from `subjects.ts`.

## Contracts

`sharedKey()` validates the agent and kind against the exported tuples and requires graph and stable-key segments of 1–512 characters matching `[A-Za-z0-9._-]`; violations throw `TypeError`. `parseSharedKey()` returns `null` for keys without the shared prefix, with other than four segments, or with invalid agent, kind, or segments. Per-kind TTLs are fixed at 60 seconds for `output`, 300 for `context`, and 600 for `recall`, and writes and claims use `sharedTtlS(kind)`. `claim()` requires a 1–256 character `claimId`, returns `bypass` without a cache claim when the gate disallows serving, otherwise delegates to `claimShared()` and increments exactly one of its won, lost, or bypass counters. `getOrLoad()` returns a non-null hit, otherwise awaits `load()` and writes back only when `gateAllows()` is true.

Status builders encode precedence in code: `serviceState()` checks unconfigured, held, breaker-open-or-unanswered, then half-open-or-degraded before `ok`. `planeState()`, `natsState()`, `outboxRow()`, and `archiveRow()` return `unknown` for off, unprobed, failed, missing, or unparseable inputs rather than `ok`; `cloudState()` maps non-unknown fault states to `degraded`. `outboxRow()` uses `FABRIC_OUTBOX_MAX_AGE_S` of 60, `r2Row()` compares the larger class share against `R2_BUDGET_WARN`, and `anchorRow()` delegates its gap test to `hasAnchorGap()`. `buildFabricStatus()` counts the ten resource rows by state and spreads each optional section only when present under its stated condition.

In `subjects.ts`, exact entries win over families and the longest family prefix wins. Unregistered subjects resolve to `authoritative` in `subjectClass()` and to `"unregistered"` in `subjectFamily()`. `SubjectRegistryCache` requires a positive `ttlMs`, freezes accepted snapshots, rejects snapshots below the maximum of the static and already-loaded versions, and serves the static registry with a `degraded` view when no fresh snapshot applies.

## Connections

`shared-context.ts` depends on `node:crypto` and `../cache.ts` for hashing, canonicalisation, the cache prefix, and the `ReadThroughCache` gate and operations. `status.ts` depends on `@​substrate/corpus`, `./types.ts`, `./governance.ts`, and modules for endpoint classes, bridge budgets, anchor economics, NATS and plane snapshots, and R2 usage. `types.ts` imports the corpus SLO types and types from data-plane, embedding, Anda, cognition, analytics, recall, lag, and governance modules, plus `./status.ts` and `./subjects.ts`. `subjects.ts` has no imports in the shown source; its loader and clock are injected through `SubjectRegistryCacheOptions`.

## Review notes

Check that any change to `FABRIC_SUBJECTS` keeps entries syntactically valid and updates `FABRIC_SUBJECTS_VERSION`; snapshot validation pins every static subject's `class` and `legacy` and rejects extra entries that would reclassify statically resolved subjects. Check key-format or TTL changes against `parseSharedKey()`, `sharedClaimKey()`, the cache claim path, and existing stored keys. Check status changes for precedence order, the `unknown`-versus-`ok` boundaries, optional-section spreading in `buildFabricStatus()`, and counter increments. Check type changes for circular or widening effects across `types.ts`, `status.ts`, and `subjects.ts`, since their exported shapes are shared by gatherers and row builders.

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
