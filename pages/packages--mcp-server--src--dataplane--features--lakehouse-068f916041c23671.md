<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/lakehouse","sourcesHash":"7c24c7f2c939ce9ed6acbfd7fa2927bbea85c7ce9bdd608104766b739f5cb649","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts","packages/mcp-server/src/dataplane/features/lakehouse/drift.ts","packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts","packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts","packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts","packages/mcp-server/src/dataplane/features/lakehouse/index.ts","packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts","packages/mcp-server/src/dataplane/features/lakehouse/parity.ts","packages/mcp-server/src/dataplane/features/lakehouse/periods.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts","packages/mcp-server/src/dataplane/features/lakehouse/released.ts","packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts","packages/mcp-server/src/dataplane/features/lakehouse/shared.ts","packages/mcp-server/src/dataplane/features/lakehouse/storage.ts","packages/mcp-server/src/dataplane/features/lakehouse/sync.ts","packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/lakehouse

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the lakehouse governance features `CF-LAKEHOUSE-01` to `CF-LAKEHOUSE-12` as operator-driven state machines with periodic sweeps over warehouse, Iceberg, Superset, and blob-store state.

## Interface

- `packages/mcp-server/src/dataplane/features/lakehouse/index.ts` exports `lakehouseModules(options)` and `LAKEHOUSE_MODULES`; the former builds one shared `Ports` via `createPorts` and flattens the twelve per-feature factories.
- Per-feature factories in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/periods.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`, and `packages/mcp-server/src/dataplane/features/lakehouse/storage.ts` each return `FeatureModule[]` with `create`, `actions`, optional `queries`, `observe`, and `sweep`, invoked by the dataplane engine.
- Cross-feature helpers: `liveColumns`, `disagreement`, and `undeclaredColumns` from `contracts.ts` (also called by `sync.ts`); `erasedIds` from `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts` (called by `sync.ts` and `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`); `chunksOfHour` and `anchorHolds` from `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts` (called by `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`); `TOOL_RECEIPTS`, `sourceReceipts`, `archivedReceipts`, `rowsDigest`, and `holdsExactly` from `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` exports `F` (feature ids), `Ports`, `LakehouseOptions`, `createPorts`, `Unavailable`, `guarded`, `memo`, `sqlOf`, `sourceNow`, and time/digest validators. `packages/mcp-server/src/dataplane/features/lakehouse/released.ts` exports `RELEASED_COLUMNS`, `CONTRACT_RELEASE`, `ICEBERG_PREFIX`, `ReleasedColumn`, and `ColumnFamily`. `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` exports `world`, `OPERATOR`, `SECOND_OPERATOR`, `memory`, `receipt`, and `emitted` for tests.

## Contracts

- Contracts: sensitivity rank `number <​ identifier <​ text` may only be tightened on create; `columnId` is reused from an existing record for the same column or allocated as max-plus-one and `release` refuses a colliding id for another column; `disagreement` returns `null` when `live` is `null`, otherwise flags missing, mistyped, or undeclared live columns, and `exposedText` flags declared or undeclared string columns on views in `AGGREGATE_VIEWS`/`OPERATOR_VIEWS`; `retire` refuses while the release declares the column, the live table has it, or a Superset chart on that dataset names it.
- Erasure: `begin` requires a committed operator `memory.forget-governed` note matching the plan digest and a non-empty, bounded entry set; `erased` requires `inspect` to find no dirty engine, checking current warehouse rows plus retained snapshots and every Iceberg snapshot; `inspect` rejects when a warehouse table exceeds `MAX_SNAPSHOTS`.
- Expiry: `planExpiry` refuses windows newer than one day or larger than `MAX_CHUNKS`; execution requires a distinct second operator, a fresh digest match, verified archive chunks, exact archive/source equality per chunk, and no `SUBSTRATE_LEGAL_HOLDS` entry; `finish` recounts each chunk.
- Periods: windows are 1 hour to 31 days; `reserve` is locked on `F.periods`, rejects overlap with `RESERVED`/`WRITTEN` records or written hour rows, and defers to an earlier-requested overlapping `REQUESTED` window; `write` requires every hour anchored.
- Receipts: a chunk seals only after its hour closes with a ledger anchor and unchanged source digest; `replace` refuses once the hour has expired from the hot tier; `sourceReceipts` rejects chunks over `MAX_CHUNK_ROWS`.
- Sync: `apply` refuses undeclared or retired columns via `undeclaredColumns`; the watermark advances only in `save` from `pending`; gaps over `MAX_GAP_MS` require `resync: true` to reset to `EPOCH`.
- Shared failure behaviour: `guarded` converts thrown errors to refusal strings via `why`, which surfaces only `Unavailable` and `IcebergError` messages and otherwise returns `a dependency did not answer`; `Ports.warehouse` and `lake` return `null` when unconfigured, while `requireWarehouse`, `requireLake`, and `writableLake` throw `Unavailable`, the latter also in shadow mode.

## Connections

- Engine and catalogue types from `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` siblings under `../../engine/types.ts` and `../../catalogue/lakehouse.ts`; role/view lists from `../../../superset/roles.ts`; warehouse and Iceberg access from `../../../planes/databend.ts`, `../../../planes/databend-rows.ts`, `../../../planes/iceberg.ts`, `../../../planes/iceberg-schema.ts`, and `../../../iceberg-lakehouse-open.ts`.
- Source-database access via `deps.sql` tagged templates against `memory_entries`, `graph_nodes`, and `tool_call_receipts`; ledger anchors via `deps.substrate.greptime`; Superset via `SupersetPort` and repository assets via `scripts/superset-assets.ts`; blob stores via `../../../blob-store.ts` and `../../../blob-store-s3.ts`.

## Review notes

- Check any new table, view, or column against `RELEASED_COLUMNS` and `CONTRACT_RELEASE`, and confirm writer column lists still pass `undeclaredColumns`.
- Check state-transition guards and sweep loops together: sweeps auto-fire `release`, `violate`, `correct`, `retire`, `begin`, `refuse`, `finish`, `drift`, `adopt`/`revert`, and scrub/restore transitions, so a guard change alters unattended behaviour.
- Check clock sources: freshness and parity use `sourceNow`, while grace, hold, reservation, and retention checks use `deps.now()`.
- Check limits (`MAX_CHUNK_ROWS`, `MAX_SNAPSHOTS`, `MAX_KEYS`, sweep lookbacks) and that unreadable dependencies still produce refusals or gaps rather than empty or zero results.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/ledger/chunks.ts`

## Files

- `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/index.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/periods.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/released.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/storage.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`
- `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts`
