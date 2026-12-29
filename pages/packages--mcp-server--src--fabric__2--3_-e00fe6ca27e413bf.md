<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (2/3)","sourcesHash":"93e95ea1058c5acaf29569a07db18c977308e4bcc6525928ea4fc59a04a41507","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/fabric/governance.ts","packages/mcp-server/src/fabric/lag.ts","packages/mcp-server/src/fabric/manifest.ts","packages/mcp-server/src/fabric/memory-fabric.ts","packages/mcp-server/src/fabric/nats-promotion.ts","packages/mcp-server/src/fabric/optimize.ts","packages/mcp-server/src/fabric/outbox-shed.ts","packages/mcp-server/src/fabric/presence.ts","packages/mcp-server/src/fabric/realm-leases.ts","packages/mcp-server/src/fabric/reconcile-rows.ts","packages/mcp-server/src/fabric/replay.ts","packages/mcp-server/src/fabric/sequence-gap.ts"]} -->
# packages/mcp-server/src/fabric (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase builds report-only fabric governance, consistency, lag and residency views, plus the memory-routing, NATS-promotion, outbox-shedding, replay-planning and sequence-gap helpers over the data planes.

## Interface

`packages/mcp-server/src/fabric/governance.ts` exports `showbackRow`, `buildShowbackRows`, `showbackRowFromSnapshot`, `STORE_CLASSIFICATION`, `classifyStore`, `storeEndpointsOf`, `egressOf`, `residencyInventory`, `placementResidency`, `residencyView`, `auditRecordForResult`, `RETENTION_TABLE`, `RETENTION_RESOURCE_ALIASES`, `retentionPlaneOf` and `dryRunExpiry`. `packages/mcp-server/src/fabric/lag.ts` exports `LAG_PLANES`, `LAG_BUDGET_S`, `lagRow`, `outboxFreshAt` and `warehouseFreshAt`. `packages/mcp-server/src/fabric/manifest.ts` exports `verifyManifests` and `tripleCheck`; `packages/mcp-server/src/fabric/presence.ts` exports `sampleParity` and `verifyForget`; `packages/mcp-server/src/fabric/reconcile-rows.ts` exports `planeReport` and `renderPlaneReport`.

`packages/mcp-server/src/fabric/memory-fabric.ts` exports `MemoryFabric` (`remember`, `recall`, `forget`, `writeLightragContent`, `rememberTo`) and `productionPorts`. `packages/mcp-server/src/fabric/nats-promotion.ts` exports `natsPromotion`; `packages/mcp-server/src/fabric/optimize.ts` exports `buildFabricSuggestions`; `packages/mcp-server/src/fabric/outbox-shed.ts` exports `OutboxShedGate` and `OutboxShedError`; `packages/mcp-server/src/fabric/realm-leases.ts` exports `parseRealmLeaseHints`; `packages/mcp-server/src/fabric/replay.ts` exports `assertReplayRange`, `planReplay` and `natsStreamReader`; `packages/mcp-server/src/fabric/sequence-gap.ts` exports `SequenceGapDetector` and `flushSequenceGapAlert`. No callers outside these files are shown in the given source.

## Contracts

`ShowbackRow.priced` is the literal `false`, `ExpiryRow.deletes` is the literal `false`, and `ReplayReport.published` is `0` with `mode: "dry-run"`. Unmeasured or invalid counts become `null` via `countOrNull`; `showbackRowFromSnapshot` counts `succeeded + failed` only. `classifyStore` throws `UnclassifiedStoreError` for an unlisted store. `egressOf` returns `unconfigured` for null/undefined and `unknown` for an unrecognised class; `residencyInventory` leaves configured-but-unclassified resources as `unknown`.

`auditRecordForResult` returns `failed-error` for null, non-object or `ok`-less results, distinguishes `probed-ok` only for `outcome === "probed"` without a truthy carried `value`, and prioritises `reason` `breaker-open`/`timeout` over `outcome: "skipped"`. `dryRunExpiry` checks an unrecognised gate before TTL handling, checks `per-plane-flag` before `no-ttl`, checks the ledger archive gate before age, and returns `not-expired` for non-finite age or an unparseable TTL.

`lagRow` returns `unknown` for null freshness and `degraded-skew` when `stampState` reports skew, with `lagS: null` in both cases. `verifyManifests` counts missing only when the store read is not truncated, counts extra only when the reference is not truncated, filters reported hashes through a 64-hex test, caps them at `MANIFEST_HASHES_MAX`, and sets `clean` only when at least two non-`off` stores all read `match`. `tripleCheck` returns `unavailable` below two usable legs and `partial` when usable legs agree but fewer than three are usable.

`MemoryFabric.remember` and `forget` throw on empty `content`/`document_id`; `LightragPort` has no write method and `writeLightragContent` always returns `{ ok: false, reason: LIGHTRAG_WRITE_FORBIDDEN }`. `natsPromotion` throws `RangeError` for non-positive-integer window/minimum values. `OutboxShedGate` throws `RangeError` unless `thresholdRows > 0` and `0 <​= resumeRows <​= thresholdRows`; `assertReplayRange` and `natsStreamReader` throw `ReplayRangeError` outside `1 <​= from <​= to` or beyond `MAX_REPLAY_SPAN`. `SequenceGapDetector.observe` throws `RangeError` for a non-safe-integer or negative sequence.

## Connections

`packages/mcp-server/src/fabric/governance.ts` depends on `../config.ts`, `../dataplane-router.ts`, `../db-endpoints.ts`, `../loop-retention.ts`, `../planes/plane-kit.ts`, `../planes/spacetime.ts` and `./types.ts`. `packages/mcp-server/src/fabric/lag.ts` depends on `../planes/databend.ts`, `../planes/databend-rows.ts`, `./clock-skew.ts` and `./status.ts`. `packages/mcp-server/src/fabric/manifest.ts` and `packages/mcp-server/src/fabric/reconcile-rows.ts` depend on `./clock-skew.ts`; the latter also uses `./consistency-events.ts` and `./gather.ts`, as does `packages/mcp-server/src/fabric/presence.ts`.

`packages/mcp-server/src/fabric/memory-fabric.ts` depends on `../config.ts`, `../planes/hindsight.ts` and `../planes/lightrag.ts`. `packages/mcp-server/src/fabric/nats-promotion.ts` depends on `../planes/nats.ts` and `./status.ts`. `packages/mcp-server/src/fabric/optimize.ts` depends on `./status.ts` and `./types.ts`. `packages/mcp-server/src/fabric/outbox-shed.ts` depends on `../fabric-outbox.ts`, `../planes/nats.ts` and `./subjects.ts`. `packages/mcp-server/src/fabric/replay.ts` depends on `@​nats-io/jetstream`, `@​nats-io/transport-node`, `../planes/nats.ts`, `../planes/nats-stream.ts` and `./subjects.ts`.

## Review notes

Check null-versus-absent handling in `residencyInventory` and `storeEndpointsOf`, alias normalisation through `retentionPlaneOf` in `dryRunExpiry`, and gate ordering when TTL, flag and archive conditions overlap. Check probe-versus-call discrimination in `auditRecordForResult`, hash filtering and truncation handling in `packages/mcp-server/src/fabric/manifest.ts`, and majority/ledger fallback in `tripleCheck`. Check hysteresis, fallback-latch and split-clearing behaviour in `OutboxShedGate.observe`, snapshot subtraction in `SequenceGapDetector.commitAlert`, and that `MemoryFabric.recall` joins LightRAG chunks only by `document_id` without copying chunk content into `FabricHit.text`.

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

- `packages/mcp-server/src/fabric/governance.ts`
- `packages/mcp-server/src/fabric/lag.ts`
- `packages/mcp-server/src/fabric/manifest.ts`
- `packages/mcp-server/src/fabric/memory-fabric.ts`
- `packages/mcp-server/src/fabric/nats-promotion.ts`
- `packages/mcp-server/src/fabric/optimize.ts`
- `packages/mcp-server/src/fabric/outbox-shed.ts`
- `packages/mcp-server/src/fabric/presence.ts`
- `packages/mcp-server/src/fabric/realm-leases.ts`
- `packages/mcp-server/src/fabric/reconcile-rows.ts`
- `packages/mcp-server/src/fabric/replay.ts`
- `packages/mcp-server/src/fabric/sequence-gap.ts`
