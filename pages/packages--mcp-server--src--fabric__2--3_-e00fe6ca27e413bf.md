<!-- openwiki:v1 {"module":"packages/mcp-server/src/fabric (2/3)","sourcesHash":"00789f1152fafec2a38a65e08d80a5eb62cc6bf9a179c2e1b166106ccfeb20e9","sourceSha":"60f1e523059a58a4dfc532912cdf553f097e2bd0","sources":["packages/mcp-server/src/fabric/governance.ts","packages/mcp-server/src/fabric/lag.ts","packages/mcp-server/src/fabric/manifest.ts","packages/mcp-server/src/fabric/memory-fabric.ts","packages/mcp-server/src/fabric/nats-promotion.ts","packages/mcp-server/src/fabric/optimize.ts","packages/mcp-server/src/fabric/outbox-shed.ts","packages/mcp-server/src/fabric/presence.ts","packages/mcp-server/src/fabric/realm-leases.ts","packages/mcp-server/src/fabric/reconcile-rows.ts","packages/mcp-server/src/fabric/replay.ts","packages/mcp-server/src/fabric/sequence-gap.ts"]} -->
# packages/mcp-server/src/fabric (2/3)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides report-only fabric governance, consistency and lag checks, memory routing, and bounded event-plane guards that judge state without pricing, deleting, publishing, or writing through most paths.

## Interface

- `packages/mcp-server/src/fabric/governance.ts` exports `showbackRow`, `buildShowbackRows`, `showbackRowFromSnapshot`, `STORE_CLASSIFICATION`, `classifyStore`/`UnclassifiedStoreError`, `storeEndpointsOf`, `egressOf`, `residencyInventory`, `placementResidency`, `residencyView`, `auditRecordForResult`, `RETENTION_TABLE`, `RETENTION_RESOURCE_ALIASES`/`RETENTION_PLANE_ALIASES`, `retentionPlaneOf`, and `dryRunExpiry`; `residencyView` calls `residencyInventory` then `placementResidency` internally.
- `packages/mcp-server/src/fabric/lag.ts` exports `LAG_PLANES`, `LAG_BUDGET_S`, `lagRow`, `outboxFreshAt`, and `warehouseFreshAt`; `packages/mcp-server/src/fabric/manifest.ts` exports `MANIFEST_STORES`, `MANIFEST_HASHES_MAX`, `verifyManifests`, `TRIPLE_LEGS`, and `tripleCheck`.
- `packages/mcp-server/src/fabric/memory-fabric.ts` exports `MemoryFabric` with `remember`, `recall`, `forget`, `writeLightragContent`, `rememberTo`, plus `productionPorts` and `LIGHTRAG_WRITE_FORBIDDEN`; `productionPorts` wraps functions from the Hindsight and LightRAG plane modules.
- `packages/mcp-server/src/fabric/nats-promotion.ts` exports `NATS_SOAK_WINDOW_MS`, `NATS_SOAK_MIN_MESSAGES`, and `natsPromotion`; `packages/mcp-server/src/fabric/optimize.ts` exports threshold constants and `buildFabricSuggestions`.
- `packages/mcp-server/src/fabric/outbox-shed.ts` exports `OutboxShedGate` (`observe`, `authoritativeDepthFromCounts`, `cause`, `admits`, `noteShed`, `notePassed`, `wrap`, `gauge`) and `OutboxShedError`; `packages/mcp-server/src/fabric/presence.ts` exports `PRESENCE_DEADLINE_MS`, `sampleParity`, and `verifyForget`.
- `packages/mcp-server/src/fabric/realm-leases.ts` exports `REALM_LEASE_HINT_CAP` and `parseRealmLeaseHints`; `packages/mcp-server/src/fabric/reconcile-rows.ts` exports `REPORT_PLANES`, `PLANE_REPORT_DEADLINE_MS`, `planeReport`, and `renderPlaneReport`.
- `packages/mcp-server/src/fabric/replay.ts` exports `MAX_REPLAY_SPAN`, `ReplayRangeError`, `assertReplayRange`, `planReplay`, and `natsStreamReader`; `packages/mcp-server/src/fabric/sequence-gap.ts` exports `SequenceGapDetector` (`observe`, `peekAlert`, `peekUncommittedAlert`, `alertDedupeKey`, `commitAlert`, `drainAlert`, `tracked`) and `flushSequenceGapAlert`, which calls the supplied publish function before `commitAlert`.

## Contracts

- Showback rows set `priced: false`, sanitise counts via truncation of finite non-negative numbers, and map invalid or missing values to `null`; `showbackRowFromSnapshot` counts `succeeded + failed`.
- `classifyStore` throws `UnclassifiedStoreError` for names absent from `STORE_CLASSIFICATION`; `egressOf` maps missing endpoint classes to `unconfigured` and unrecognised classes to `unknown`; `residencyInventory` and `placementResidency` propagate these distinctions across registered and unregistered stores, with `INVENTORY_ROW_OF` folding `timescaledb` and `nats-outbox` onto `timescaledb-index`.
- `auditRecordForResult` returns a closed `AUDIT_OUTCOMES` value, maps null, non-object, or `ok`-less results to `failed-error`, and distinguishes `probed-ok` only for `outcome: "probed"` without a truthy carried value.
- `dryRunExpiry` always returns `deletes: false`, resolves planes through `retentionPlaneOf`, and orders gate checks so unknown gates, per-plane flags, null TTLs, archive coverage, and `none`-with-TTL are reported before age comparison; unparseable TTL or non-finite age yields `not-expired`.
- `lagRow` returns `unknown` for missing freshness and `degraded-skew` for future stamps via `stampState`, otherwise floors lag seconds and compares strictly against budget; `warehouseFreshAt` throws on a non-ok query answer and returns `null` for non-finite microsecond cells.
- `verifyManifests` chooses `greptime` then `timescale` as reference when read, caps printed hashes at `MANIFEST_HASHES_MAX` after filtering to 64-character lowercase hex, and sets `clean` only when at least two non-off stores all verdict `match`; `tripleCheck` derives verdicts `agree`, `partial`, `diverged`, or `unavailable` from read, untruncated legs.
- `MemoryFabric.remember` and `forget` throw on empty `content` or `document_id`, return `{ ok: false }` reasons when Hindsight is null, and `writeLightragContent` always returns `LIGHTRAG_WRITE_FORBIDDEN` after an optionally awaited audit call whose rejection is swallowed; `recall` joins LightRAG provenance onto Hindsight hits by `document_id` and creates `text: null` rows for LightRAG-only chunks.
- `natsPromotion` throws `RangeError` for non-positive-integer window or minimum values, and returns only verdict, enum reasons, step, and rollback strings; `OutboxShedGate` throws `RangeError` unless thresholds are integers with `0 <​= resumeRows <​= thresholdRows`, and `wrap` throws `OutboxShedError` without calling publish for shed derived subjects.
- `parseRealmLeaseHints` returns `null` on any shape failure and caps input at `REALM_LEASE_HINT_CAP`; `assertReplayRange` throws `ReplayRangeError` outside safe-integer `1 <​= from <​= to` or spans above `MAX_REPLAY_SPAN`, and `planReplay` returns `published: 0`; `SequenceGapDetector.observe` throws `RangeError` for non-safe-integer or negative sequences, and eviction past `maxAggregates` moves pending gaps to unattributed counters.

## Connections

- `packages/mcp-server/src/fabric/governance.ts` depends on `../dataplane-router.ts`, `../db-endpoints.ts`, `../loop-retention.ts`, `../planes/plane-kit.ts`, `../planes/spacetime.ts`, `../config.ts`, and `./types.ts`.
- `packages/mcp-server/src/fabric/lag.ts`, `packages/mcp-server/src/fabric/manifest.ts`, `packages/mcp-server/src/fabric/presence.ts`, and `packages/mcp-server/src/fabric/reconcile-rows.ts` depend on `./clock-skew.ts`; the latter two also use `./consistency-events.ts` and `./gather.ts`.
- `packages/mcp-server/src/fabric/optimize.ts` depends on `./status.ts` and `./types.ts`; `packages/mcp-server/src/fabric/nats-promotion.ts` depends on `../planes/nats.ts` and `./status.ts`; `packages/mcp-server/src/fabric/outbox-shed.ts` depends on `../fabric-outbox.ts`, `../planes/nats.ts`, and `./subjects.ts`.
- `packages/mcp-server/src/fabric/replay.ts` depends on `@​nats-io/jetstream`, `@​nats-io/transport-node`, `../planes/nats.ts`, `../planes/nats-stream.ts`, and `./subjects.ts`; `packages/mcp-server/src/fabric/memory-fabric.ts` depends on `../config.ts`, `../planes/hindsight.ts`, and `../planes/lightrag.ts`.

## Review notes

- Check alias and classification additions together: `STORE_CLASSIFICATION`, `UNREGISTERED_STORES`, `INVENTORY_ROW_OF`, `RETENTION_RESOURCE_ALIASES`, and `MANIFEST_STORES` must stay consistent, or rows throw, fold to the wrong resource, or read `unknown`.
- Check fail-closed branches for new endpoint classes, gates, audit reasons, and TTL formats, since several functions default unrecognised input to `unknown`, `failed-error`, `blocked-unknown-gate`, or `not-expired`.
- Check output-shape limits: hash filtering and capping in `packages/mcp-server/src/fabric/manifest.ts`, ids-only events in `packages/mcp-server/src/fabric/presence.ts` and `packages/mcp-server/src/fabric/sequence-gap.ts`, and counts-only reports in `packages/mcp-server/src/fabric/replay.ts`.
- Check stateful hysteresis and snapshot logic in `OutboxShedGate.observe` and `SequenceGapDetector` peek, commit, drain, and eviction paths, including fallback-latch and snapshot-eviction counters.
- Check thresholds and ordering in `buildFabricSuggestions`, where severity, `RESOURCE_RANK`, and id order determine output, and each rule fires only on its stated evidence fields.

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
