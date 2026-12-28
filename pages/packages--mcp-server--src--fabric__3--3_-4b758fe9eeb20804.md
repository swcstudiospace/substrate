<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (3/3)","sourcesHash":"0d8b5c12ed0fd389181f3fc90d4a097df0249fe0c8c865dce4cd41b6d65b17cc","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/fabric/shared-context.ts","packages/mcp-server/src/fabric/status.ts","packages/mcp-server/src/fabric/subjects.ts","packages/mcp-server/src/fabric/types.ts"]} -->
# packages/mcp-server/src/fabric (3/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/fabric` defines the fabric's shared types, status-row builders, subject registry, and the shared-context cache lane for agents.

## Interface

`packages/mcp-server/src/fabric/types.ts` exports constants `FABRIC_RESOURCES`, `DB_PLANES`, `RESOURCE_OF_PLANE`, `FABRIC_TOOLS`, `ANDA_RECALL_WORST_FLOOR` (0.5), `ANDA_ERROR_BUDGET_MAX` (0.05), and the type vocabulary consumed elsewhere: `FabricState`, `ServiceReading`, `FabricFacts`, `FabricStatus`, `FabricResourceStatus`, `FabricCompliance`, `FabricSuggestion`, `FabricHealthView`, `FabricHealthParts`, `FabricConfigView`, `FabricSources`, plus per-resource detail types (`FabricTeiDetail`, `FabricAndaDetail`, `FabricDatabendDetail`, `CorpusDetail`). No callers are shown in the given source.

`packages/mcp-server/src/fabric/status.ts` exports pure row builders `serviceState`, `configuredEndpointClasses`, `proxyRow`, `corpusRow`, `buildFabricStatus`, `budgetRow`, `planeState`, `planeRow`, `cloudState`, `cloudRow`, `cloudCacheRow`, `natsState`, `natsRow`, `archiveRow`, `r2Row`, `anchorRow`, `outboxRow`, constants `PLANE_RESOURCES`, `FABRIC_OUTBOX_MAX_AGE_S` (60), and their row types. Within the file, `buildFabricStatus` composes the service, `andaRow`/`teiRow`/`databendRow`, `proxyRow`, and `corpusRow` rows in a fixed order and tallies per-state counts.

`packages/mcp-server/src/fabric/subjects.ts` exports `FABRIC_SUBJECTS`, `FABRIC_SUBJECTS_VERSION` (3), `resolveSubject`, `isRegisteredSubject`, `subjectClass`, `subjectFamily`, `literalAllowed`, and `SubjectRegistryCache` with `refresh()`/`view()`. `natsRow` in `status.ts` is the visible consumer of `RegistryView`.

`packages/mcp-server/src/fabric/shared-context.ts` exports `SHARED_PREFIX`, `SHARED_AGENTS`, `SHARED_KINDS`, `SHARED_KIND_TTL`, `sharedTtlS`, `sharedKey`, `parseSharedKey`, `stableSharedKey`, `sharedClaimKey`, `SharedContextStore` (`get`, `put`, `getOrLoad`, `claim`, `health`), and `createSharedContextStore`.

## Contracts

In `shared-context.ts`, `sharedKey` validates agent and kind against the allowlists and graph/stable-key segments against `/^[A-Za-z0-9._-]+$/` at 1–512 chars, throwing `TypeError` otherwise; `parseSharedKey` is its inverse and returns `null` for non-matching keys. TTLs are fixed per kind: `output` 60, `context` 300, `recall` 600 seconds. `get` delegates to `cache.getShared` and returns its result; `put` returns the boolean from `cache.putShared`. `getOrLoad` returns a non-null hit, otherwise awaits the caller's `load()` and stores the result only when `cache.gateAllows()` is true. `claim` throws `TypeError` for a `claimId` outside 1–256 chars, returns `"bypass"` and increments `claimBypasses` when the gate blocks, otherwise maps the cache outcome to `claimsWon`/`claimsLost`/`claimBypasses`. `health()` spreads `cache.health()` and adds the three claim counters.

In `status.ts`, `serviceState` applies precedence: unconfigured, then held→degraded, then open breaker or `answered !== true`→unavailable, then half-open or degraded→degraded, else ok. `proxyRow` is unconfigured with no configured endpoint class and degraded when any class is `direct`. `corpusRow` is unconfigured when disabled, degraded on unread readings or any `sloBreaches` result, else ok. `planeState`/`natsState` return `unknown` when mode is `off` or no probe has answered; `cloudState` maps any non-ok/non-unknown plane state to `degraded`. `natsRow` upgrades an ok/unknown row to degraded when the registry view is degraded. `outboxRow` returns `unknown` for disabled, missing, failed, undrained, or unparseable-age inputs, and degraded when the oldest age exceeds 60s. `r2Row` is degraded at or above `R2_BUDGET_WARN` of either free allowance. `buildFabricStatus` includes optional sections (`outbox`, `nats`, `planes`, `cloud`, `residency`, `r2`, `anchor`, `lag`, etc.) only when the corresponding fact is present and, where checked, non-empty.

In `subjects.ts`, `resolveSubject` requires literal tokens under `fabric.`, returns exact matches immediately, and otherwise picks the longest matching family prefix requiring at least one token after it. Unregistered subjects default to `"authoritative"` in `subjectClass` and `"unregistered"` in `subjectFamily`. `literalAllowed` exempts only `fabric.>` and requires trailing-dot literals to be registered families. `SubjectRegistryCache` throws `RangeError` for non-positive `ttlMs`; `refresh()` records `unreachable`/`invalid` without replacing a prior snapshot, rejects snapshots failing `validSnapshot` (including snapshots omitting, reclassifying, or shadowing static entries), and ignores versions below `max(FABRIC_SUBJECTS_VERSION, current snapshot version)`. `view()` returns the snapshot only while fresh within `ttlMs`, otherwise the static registry with status `degraded` and a `never-loaded`/`unreachable`/`stale`/`invalid` fallback.

## Connections

`shared-context.ts` depends on `node:crypto` (`createHash`) and on `../cache.ts` for `CACHE_PREFIX`, `canonical`, `ReadThroughCache`, and the `getShared`/`putShared`/`claimShared`/`gateAllows`/`health` surface. `status.ts` depends on `@​substrate/corpus` (`sloBreaches`), `./types.ts`, `./governance.ts` (`residencyView`), `./subjects.ts` (`RegistryView`), and snapshot/type imports from `../dataplane-router.ts`, `../db-endpoints.ts`, `../bridge-budget.ts`, `../loop-anchor-economics.ts`, `../planes/nats.ts`, `../planes/plane-kit.ts`, and `../r2.ts`. `subjects.ts` has no imports; its loader and clock are injected via `SubjectRegistryCacheOptions`. `types.ts` is type-only except for its constants, importing types from `@​substrate/corpus`, `./status.ts`, `./subjects.ts`, `./lag.ts`, `./governance.ts`, and several `../` modules.

## Review notes

Check any change to segment/agent/kind validation or TTL values in `shared-context.ts` against key compatibility, since `parseSharedKey` must stay the inverse of `sharedKey`. Check `getOrLoad` and `claim` for gate and counter behaviour on every outcome, including exceptions from a caller's `load()`, which the code does not catch. In `status.ts`, verify precedence ordering and the unknown-never-ok rules for new rows, and that optional-field spreading in `buildFabricStatus` does not change output when facts are absent. In `subjects.ts`, bump `FABRIC_SUBJECTS_VERSION` with registry changes and re-check `validSnapshot`'s static-entry pinning and anti-downgrade logic before accepting remote snapshots.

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
- `scripts/expiry-dry-run.ts`
- `scripts/fabric-coverage-check.ts`
- `scripts/fabric-replay.ts`
- `scripts/residency-inventory.ts`

## Files

- `packages/mcp-server/src/fabric/shared-context.ts`
- `packages/mcp-server/src/fabric/status.ts`
- `packages/mcp-server/src/fabric/subjects.ts`
- `packages/mcp-server/src/fabric/types.ts`
