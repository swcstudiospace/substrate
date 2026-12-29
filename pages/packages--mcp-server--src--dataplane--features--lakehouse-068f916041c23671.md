<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/lakehouse","sourcesHash":"2edc638165f557bbe260d3c2086e43fcd810c5465ffc3c47a7765d49114f6b06","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts","packages/mcp-server/src/dataplane/features/lakehouse/drift.ts","packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts","packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts","packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts","packages/mcp-server/src/dataplane/features/lakehouse/index.ts","packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts","packages/mcp-server/src/dataplane/features/lakehouse/parity.ts","packages/mcp-server/src/dataplane/features/lakehouse/periods.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts","packages/mcp-server/src/dataplane/features/lakehouse/released.ts","packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts","packages/mcp-server/src/dataplane/features/lakehouse/shared.ts","packages/mcp-server/src/dataplane/features/lakehouse/storage.ts","packages/mcp-server/src/dataplane/features/lakehouse/sync.ts","packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/lakehouse

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the lakehouse features `CF-LAKEHOUSE-01` to `CF-LAKEHOUSE-12` as engine features over warehouse, Iceberg, source-database, Superset, ledger and blob-store ports.

## Interface

The entry point is `packages/mcp-server/src/dataplane/features/lakehouse/index.ts`, exporting `lakehouseModules(options)` and `LAKEHOUSE_MODULES`; the former builds one `Ports` via `createPorts` in `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` and flat-maps twelve factories: `contractModules`, `receiptModules`, `expiryModules`, `orphanModules`, `periodModules`, `erasureModules`, `syncModules`, `freshnessModules`, `parityModules`, `scrubModules`, `driftModules` and `storageModules`. Cross-feature exports include `liveColumns`, `disagreement` and `undeclaredColumns` from `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`, `erasedIds` from `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`, `chunksOfHour` and `anchorHolds` from `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`, `TOOL_RECEIPTS`, `sourceReceipts`, `archivedReceipts`, `rowsDigest` and `holdsExactly` from `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts`, `RELEASED_COLUMNS`, `CONTRACT_RELEASE` and `ICEBERG_PREFIX` from `packages/mcp-server/src/dataplane/features/lakehouse/released.ts`, and `SYNC_TABLES` from `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`. Each feature exposes operator creations, actions and sweeps, plus surface/operator queries where defined: contract `admit`, drift `diff`, expiry `plan`/`drill`, freshness `read`, receipt `plan` and storage `usage`. `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` exports `world`, `OPERATOR`, `SECOND_OPERATOR`, `START`, `DB`, `memory`, `receipt` and `emitted` for tests.

## Contracts

Contracts in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts` key records as `table.column@​release`, reuse an existing `columnId` for the same column or allocate max+1, reject undeclared columns, prevent sensitivity loosening by rank `number <​ identifier <​ text`, and allow a non-running release only for an operator tightening. `release` rejects a `columnId` taken by another column and any aggregate/operator view exposing declared or undeclared live text; `violate`/`correct` recompute `disagreement` against live columns, returning no disagreement when live columns are `null`; `retire` requires the column absent from the release, absent live, and unreferenced by Superset charts when Superset is configured. Receipt chunks in `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts` seal only after the hour closes and an anchor exists, append before moving to `COMMITTED`, verify digest and exact holdings, and refuse `replace` once the hour has expired. Expiry in `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts` keeps the newest day hot, binds approval and execution to the plan digest, requires different operator surfaces for those steps, refuses on legal hold or stale/unreadable proof, and deletes only rows at or before each chunk `upTo`. Periods in `packages/mcp-server/src/dataplane/features/lakehouse/periods.ts` limit windows to 31 days, serialize `reserve` with a feature lock, prefer the earlier requested overlapping window, expire reservations after 30 minutes, and write only when every hour is anchored. Erasure in `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts` requires an operator/server committed forget note, names at most `MAX_FORGET_ENTRIES` entries, requires at least one configured engine, and reaches `ERASED` only when current data and retained snapshots inspect clean. Sync in `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts` deletes then inserts by key, writes a `wh_sync_runs` row in the same batch, stores `pending` before `save` advances the watermark, rejects undeclared write columns and erased ids, and requires explicit resync after a seven-day gap. Freshness classifies lag as `FRESH`/`LAGGING`/`STALE` against `min(config.databendFreshnessS, 1800)`, with unknown runs as `STALE`. Parity compares only settled closed hours, rebuilds the engine copy, then re-compares. Drift hashes repository and live assets with `canonicalJson` SHA-256 and caps lines at 50. Scrub treats only missing bytes or a `corrupt` `BlobStoreError` as damaged; other store errors reject as unchecked. Storage samples only the current hour and emits the over-budget event once per breach via `previous`.

## Connections

All features depend on `Ports` from `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts`: Databend through `createDatabendClient`, Iceberg through `openLakehouse`, Superset through `createSupersetPort`, source SQL and source clock through `FeatureDeps`, and environment/release/columns/budgets/blob sources through `LakehouseOptions`. Guards use `guarded` and `memo` from the same file; `why` exposes only `Unavailable` and `IcebergError` messages and otherwise returns a generic dependency failure. Validation uses `zod` schemas including `HourStart`, `Instant` and `Digest`.

## Review notes

Check any change to `RELEASED_COLUMNS` or `CONTRACT_RELEASE` against writers in `sync.ts`, `parity.ts` and `receipt-rows.ts`, and against aggregate-view text exposure in `contracts.ts`. Check sweep limits, list limits and caps such as 500 records, 200 snapshots, 500 chunks and 20,000 chunk rows for silent truncation. Verify clock choice per feature: source clock for watermarks, lag and parity, server clock for orphan grace/hold and period reservation. Verify that actions performing external writes before state moves — receipt `commit`, orphan `delete`, period `write`, expiry `execute`, parity/sync rebuilds — remain repeatable under their batch/run keys. Re-run the `testkit.ts` world with warehouse down/fail-once, lake off or shadow mode, Superset unconfigured, and ledger unconfigured, since several paths return `null`, skip sweeps, or convert failures to guard refusals rather than throwing.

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
