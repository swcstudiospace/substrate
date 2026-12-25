<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (2/3)","sourcesHash":"1575a451d3ad1ca3bf66e88338f67b1c243440b63a5f326ac7c0bf1664f5e42d","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/fabric/governance.ts","packages/mcp-server/src/fabric/lag.ts","packages/mcp-server/src/fabric/manifest.ts","packages/mcp-server/src/fabric/memory-fabric.ts","packages/mcp-server/src/fabric/nats-promotion.ts","packages/mcp-server/src/fabric/optimize.ts","packages/mcp-server/src/fabric/outbox-shed.ts","packages/mcp-server/src/fabric/presence.ts","packages/mcp-server/src/fabric/realm-leases.ts","packages/mcp-server/src/fabric/reconcile-rows.ts","packages/mcp-server/src/fabric/replay.ts","packages/mcp-server/src/fabric/sequence-gap.ts","packages/mcp-server/src/fabric/shared-context.ts"]} -->
# packages/mcp-server/src/fabric (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides fabric-level reporting, governance checks, and shared-state helpers built mostly as pure functions over injected facts, readings, readers, and ports.

## Interface

- `packages/mcp-server/src/fabric/governance.ts` exports `showbackRow`, `buildShowbackRows`, `showbackRowFromSnapshot`, `egressOf`, `residencyInventory`, `auditRecordForResult`, `retentionPlaneOf`, `dryRunExpiry`, plus `STORE_CLASSIFICATION`, `AUDIT_OUTCOMES`, `RETENTION_TABLE`, and `RETENTION_RESOURCE_ALIASES`/`RETENTION_PLANE_ALIASES`. No caller is shown in the given source.
- `packages/mcp-server/src/fabric/lag.ts` exports `lagRow`, `outboxFreshAt`, `warehouseFreshAt`, `LAG_PLANES`, and `LAG_BUDGET_S`; `packages/mcp-server/src/fabric/manifest.ts` exports `verifyManifests`, `tripleCheck`, `MANIFEST_STORES`, `MANIFEST_HASHES_MAX`, and `TRIPLE_LEGS`.
- `packages/mcp-server/src/fabric/memory-fabric.ts` exports `MemoryFabric`, `productionPorts`, `LIGHTRAG_WRITE_FORBIDDEN`, and the `HindsightPort`, `LightragPort`, and `LedgerAuditPort` interfaces.
- `packages/mcp-server/src/fabric/nats-promotion.ts` exports `natsPromotion`, `NATS_SOAK_WINDOW_MS`, and `NATS_SOAK_MIN_MESSAGES`; `packages/mcp-server/src/fabric/optimize.ts` exports `buildFabricSuggestions` and its threshold constants.
- `packages/mcp-server/src/fabric/outbox-shed.ts` exports `OutboxShedGate`, `OutboxShedError`, `OUTBOX_DEPTH_SLO_ROWS`, and `OUTBOX_DEPTH_RESUME_ROWS`; `packages/mcp-server/src/fabric/replay.ts` exports `assertReplayRange`, `planReplay`, `natsStreamReader`, `MAX_REPLAY_SPAN`, and `ReplayRangeError`; `packages/mcp-server/src/fabric/sequence-gap.ts` exports `SequenceGapDetector`, `flushSequenceGapAlert`, `SEQUENCE_GAP_SUBJECT`, and `DEFAULT_MAX_AGGREGATES`.
- `packages/mcp-server/src/fabric/presence.ts` exports `sampleParity`, `verifyForget`, and `PRESENCE_DEADLINE_MS`; `packages/mcp-server/src/fabric/reconcile-rows.ts` exports `planeReport`, `renderPlaneReport`, `REPORT_PLANES`, and `PLANE_REPORT_DEADLINE_MS`; `packages/mcp-server/src/fabric/realm-leases.ts` exports `parseRealmLeaseHints` and `REALM_LEASE_HINT_CAP`; `packages/mcp-server/src/fabric/shared-context.ts` exports `SharedContextStore`, `createSharedContextStore`, `sharedKey`, `parseSharedKey`, `stableSharedKey`, `sharedClaimKey`, `sharedTtlS`, `SHARED_PREFIX`, `SHARED_AGENTS`, `SHARED_KINDS`, and `SHARED_KIND_TTL`.

## Contracts

- In `packages/mcp-server/src/fabric/governance.ts`, `countOrNull` returns `null` for null, non-finite, or negative values and truncates otherwise; `ShowbackRow.priced` is the literal `false`, and `ExpiryRow.deletes` is the literal `false`. `egressOf` maps `loopback`/`proxy`/`direct` to `none-loopback`/`tailscale`/`direct-internet`, `null`/`undefined` to `unconfigured`, and any other value to `unknown`. `auditRecordForResult` returns `failed-error` for null, non-object, or `ok`-less results instead of throwing. `dryRunExpiry` normalises planes through `retentionPlaneOf`, checks unknown gates before TTL checks, and returns `not-expired` for non-finite age or unparseable TTL.
- In `packages/mcp-server/src/fabric/lag.ts`, `lagRow` returns `unknown` or `degraded-skew` with `lagS: null` when `stampState` is not `ok` or `freshAtMs` is null; `warehouseFreshAt` throws when the Databend answer is not `ok`.
- In `packages/mcp-server/src/fabric/manifest.ts`, `verifyManifests` picks `greptime` then `timescale` as reference when read, counts duplicate ids with differing hashes as conflicting, filters emitted hashes through a 64-hex test, sorts them, and caps them at `MANIFEST_HASHES_MAX`; `clean` requires at least two non-`off` stores all with verdict `match`.
- In `packages/mcp-server/src/fabric/memory-fabric.ts`, `remember` and `forget` throw on empty `content`/`document_id`; `writeLightragContent` always returns `{ ok: false, reason: LIGHTRAG_WRITE_FORBIDDEN }` and `LightragPort` declares no write method. `recall` catches rejected port promises and records reasons instead of throwing.
- In `packages/mcp-server/src/fabric/nats-promotion.ts`, non-positive-integer `windowMs` or `minMessages` throws `RangeError`. In `packages/mcp-server/src/fabric/outbox-shed.ts`, invalid threshold/resume values throw `RangeError`, `observe(null depth)` retains prior state, and `wrap` throws `OutboxShedError` without calling publish for a shed derived subject. In `packages/mcp-server/src/fabric/replay.ts`, ranges must satisfy `1 <​= from <​= to` and span at most `MAX_REPLAY_SPAN`, else `ReplayRangeError`; `planReplay` returns `mode: "dry-run"` and `published: 0`.
- In `packages/mcp-server/src/fabric/sequence-gap.ts`, non-safe-integer or negative sequences throw `RangeError`, `late` does not lower the stored baseline, and eviction past `maxAggregates` moves pending counts to unattributed counters. In `packages/mcp-server/src/fabric/shared-context.ts`, invalid agent, kind, graph, stable key, or `claimId` values throw `TypeError`; `parseSharedKey` returns `null` for non-matching keys.

## Connections

- `packages/mcp-server/src/fabric/governance.ts` imports from `packages/mcp-server/src/db-endpoints.ts`, `packages/mcp-server/src/loop-retention.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, and `packages/mcp-server/src/fabric/types.ts`. `packages/mcp-server/src/fabric/optimize.ts` imports `configuredEndpointClasses` from `packages/mcp-server/src/fabric/status.ts` and types from `packages/mcp-server/src/fabric/types.ts`.
- `packages/mcp-server/src/fabric/lag.ts` depends on `packages/mcp-server/src/planes/databend.ts`, `packages/mcp-server/src/planes/databend-rows.ts`, `packages/mcp-server/src/fabric/clock-skew.ts`, and `packages/mcp-server/src/fabric/status.ts`; `packages/mcp-server/src/fabric/manifest.ts` and `packages/mcp-server/src/fabric/reconcile-rows.ts` also use `stampState` from `packages/mcp-server/src/fabric/clock-skew.ts`.
- `packages/mcp-server/src/fabric/memory-fabric.ts` imports from `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/planes/hindsight.ts`, and `packages/mcp-server/src/planes/lightrag.ts`. `packages/mcp-server/src/fabric/outbox-shed.ts` imports `Publish` from `packages/mcp-server/src/fabric-outbox.ts`, `BreakerState` from `packages/mcp-server/src/planes/nats.ts`, and subject classification from `packages/mcp-server/src/fabric/subjects.ts`.
- `packages/mcp-server/src/fabric/presence.ts` and `packages/mcp-server/src/fabric/reconcile-rows.ts` import `within` and `FABRIC_SOURCE_DEADLINE_MS` from `packages/mcp-server/src/fabric/gather.ts` and event helpers from `packages/mcp-server/src/fabric/consistency-events.ts`. `packages/mcp-server/src/fabric/replay.ts` imports `@​nats-io/jetstream`, `@​nats-io/transport-node`, `packages/mcp-server/src/planes/nats.ts`, and `packages/mcp-server/src/planes/nats-stream.ts`. `packages/mcp-server/src/fabric/shared-context.ts` imports from `node:crypto` and `packages/mcp-server/src/cache.ts`.

## Review notes

- Check any change to `residencyInventory` in `packages/mcp-server/src/fabric/governance.ts` against each fallback branch: named endpoint, configured-but-unnamed, `tailscale-proxy`, and `corpus` evidence cases each assign egress separately.
- Check `dryRunExpiry` ordering in `packages/mcp-server/src/fabric/governance.ts`: unknown-gate, per-plane-flag, null-TTL, archive-gate, and `none`-gate branches are sequence-sensitive, and alias handling goes through `retentionPlaneOf` for row, candidate, and flag keys.
- Check `judge` in `packages/mcp-server/src/fabric/manifest.ts` for truncated reads, empty hashes, damaged rows, and conflicting ids, since each affects `compared`, `unjudged`, and the `incomplete` versus `mismatch` verdict.
- Check `MemoryFabric.recall` in `packages/mcp-server/src/fabric/memory-fabric.ts` for the join by `document_id`: joined hits mutate the existing `FabricHit`, and LightRAG-only chunks produce `text: null` rows.
- Check `OutboxShedGate.observe` in `packages/mcp-server/src/fabric/outbox-shed.ts` for the split versus fallback paths, hysteresis band, fallback latch, and the case where split readings stop arriving mid-episode.
- Check `SequenceGapDetector` in `packages/mcp-server/src/fabric/sequence-gap.ts` for peek/commit interaction: `commitAlert` subtracts only the peeked snapshot, and `drainAlert` clears `uncommittedAlert`.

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
- `packages/mcp-server/src/fabric/shared-context.ts`
