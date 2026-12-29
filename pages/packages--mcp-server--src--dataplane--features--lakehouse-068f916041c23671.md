<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/lakehouse","sourcesHash":"d37566bd0923e5584c8265a8d069f3f7944e0b09139207251e73f16d00eb3295","sourceSha":"6503ecdd88a991ddaba7df0c434dcaee0e32dcd9","sources":["packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts","packages/mcp-server/src/dataplane/features/lakehouse/drift.ts","packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts","packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts","packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts","packages/mcp-server/src/dataplane/features/lakehouse/index.ts","packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts","packages/mcp-server/src/dataplane/features/lakehouse/parity.ts","packages/mcp-server/src/dataplane/features/lakehouse/periods.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts","packages/mcp-server/src/dataplane/features/lakehouse/released.ts","packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts","packages/mcp-server/src/dataplane/features/lakehouse/shared.ts","packages/mcp-server/src/dataplane/features/lakehouse/storage.ts","packages/mcp-server/src/dataplane/features/lakehouse/sync.ts","packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/lakehouse

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the lakehouse governance features CF-LAKEHOUSE-01 to CF-LAKEHOUSE-12 as engine feature modules over warehouse, lake, source, and Superset ports.

## Interface

- `packages/mcp-server/src/dataplane/features/lakehouse/index.ts` exports `lakehouseModules(options)` and `LAKEHOUSE_MODULES`; the former builds one `Ports` via `createPorts` and flat-maps `contractModules`, `receiptModules`, `expiryModules`, `orphanModules`, `periodModules`, `erasureModules`, `syncModules`, `freshnessModules`, `parityModules`, `scrubModules`, `driftModules`, and `storageModules`.
- Each factory in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/periods.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/storage.ts`, and `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts` returns `FeatureModule[]` with `feature(...)` definitions: operator-gated `creation`, state `actions`, optional `queries`, `observe`, and periodic `sweep` handlers, plus exported data types such as `ContractData`, `DriftData`, `ErasureData`, `ExpiryData`, `FreshnessData`, `OrphanData`, `PeriodData`, `ChunkData`, `BlobData`, `UsageData`, and `WatermarkData`.
- Shared exported helpers include `liveColumns`, `disagreement`, and `undeclaredColumns` in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`; `erasedIds` in `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`; `chunksOfHour` and `anchorHolds` in `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`; `TOOL_RECEIPTS`, `receiptRow`, `rowsDigest`, `sourceReceipts`, `archivedReceipts`, and `holdsExactly` in `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts`; `RELEASED_COLUMNS`, `CONTRACT_RELEASE`, and `ICEBERG_PREFIX` in `packages/mcp-server/src/dataplane/features/lakehouse/released.ts`; and `F`, `Ports`, `LakehouseOptions`, `Unavailable`, `createPorts`, `sqlOf`, `sourceNow`, `quotedList`, `why`, `guarded`, and `memo` in `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` exports `world`, `memory`, `receipt`, `emitted`, `OPERATOR`, `SECOND_OPERATOR`, `START`, and `DB` for tests.

## Contracts

- Contracts: creation requires a column in `ports.columns`; sensitivity rank `number <​ identifier <​ text` may only move upward; a non-running release is admitted only for an operator tightening; `columnId` reuses the same column's id or takes max-plus-one, and `release` rejects an id held by another column. `disagreement` reports missing, retyped, or undeclared live columns and text exposure on aggregate or operator views; `retire` requires the column absent from the release, absent live, and unmatched in Superset chart params for that dataset.
- Receipts and expiry: `sourceReceipts` selects `[start, end)` by `started_at` and `(after, upTo]` by `recorded_at`, rejecting more than `MAX_CHUNK_ROWS` rows; archive `commit` appends before moving to `COMMITTED`, `verify` requires `holdsExactly`, and `replace` is blocked after expiry starts. Expiry keeps receipts newer than one day hot, binds approval and execution to the same `planDigest`, rejects server actors for both, requires executor different from approver, rechecks legal holds and archive proof in `proofProblem`, deletes only rows with `recorded_at <​= chunk.upTo`, and `finish` requires zero remaining rows per chunk.
- Erasure, parity, and sync: erasure only follows an operator or server `memory.forget-governed` ledger note matching the plan digest, names at most `MAX_FORGET_ENTRIES` entries, requires at least one configured engine, inspects current rows and retained snapshots, and moves to `ERASED` only when `inspect` finds none. Parity compares counts and digests only for settled buckets and throws `Unavailable` for expired receipt buckets. Sync checks `undeclaredColumns` before writing, deletes then inserts by key, writes a `wh_sync_runs` row in the same batch, and advances `highWater` only in `save` from `pending`.
- Periods, orphans, freshness, scrub, drift, and storage: period windows must be 1 hour to 31 days, `reserve` holds the `F.periods` lock and rejects overlap or an earlier overlapping `REQUESTED` window, reservations expire after 30 minutes, and `write` requires every hour anchored. Orphan deletion requires operator actor, seven-day quarantine hold, unlocked key, and no live reference, and deletes the object inside the guard before the move. Freshness treats null lag as `STALE`, lag over half the bound as `LAGGING`, and caps the bound at `min(config, 1800)`. Scrub returns damage only for missing bytes or `BlobStoreError` with rule `corrupt`, otherwise throws `Unavailable`. Drift excludes slug `memory-fabric`, hashes repository and live assets with `canonicalJson`, and reader-role drift flags non-`SELECT` or non-readable grants and missing readable views. Storage creates samples only for the current hour and raises `over` only when `previous` is not already `over`.

## Connections

- All features depend on `FeatureDeps`, `ServerContext`, `FeatureRecord`, and the `feature`/`creation`/`action`/`query` builders from the engine types imported in `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` and each feature file.
- `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` adapts Databend through `createDatabendClient`, the lake through `openLakehouse`, and Superset through `createSupersetPort`; `warehouse` returns null when unconfigured while `requireWarehouse`, `requireLake`, and `writableLake` throw `Unavailable`, with `writableLake` also rejecting non-commit mode.
- Features read the source database through `deps.sql` and `sourceNow`, Iceberg schema and tables through `ICEBERG_TABLES` and `TOOL_RECEIPTS`, Superset view sets through `AGGREGATE_VIEWS` and `OPERATOR_VIEWS`, and ledger anchors through `deps.substrate.greptime`.

## Review notes

- Check any change to `packages/mcp-server/src/dataplane/features/lakehouse/released.ts` against writers and live schemas: `CONTRACT_RELEASE`, `RELEASED_COLUMNS`, sensitivity assignments, and family mapping drive contract creation, sync admission, and aggregate text checks.
- Check clock choices: several paths use `deps.now()`, while watermarks, freshness lag, and parity settlement use `sourceNow(sqlOf(deps))`; mixing them changes expiry, reservation, and settle behaviour.
- Check failure handling around `guarded`, `memo`, and `Unavailable`: guards convert dependency failures to refusal strings via `why`, `memo` caches per record object, and sweeps often ignore failed `act` results or skip unreadable sides, so state may remain unchanged rather than advance.
- Check bounds and truncation: list limits such as 500, chunk and snapshot caps, `MAX_NEW`, `PER_SWEEP`, and `MAX_LINES` can silently defer work beyond the limit.
- Check SQL construction where strings are interpolated, especially `quotedList`, `escapeSqlString`, database and table names, snapshot ids, and hour boundaries in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/storage.ts`, and `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`.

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
