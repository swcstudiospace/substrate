<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/lakehouse","sourcesHash":"041c25538882bd5e1c7545a04b6ff3a17a4dbf45fdabd67be4450c6c6589ab18","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts","packages/mcp-server/src/dataplane/features/lakehouse/drift.ts","packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts","packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts","packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts","packages/mcp-server/src/dataplane/features/lakehouse/index.ts","packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts","packages/mcp-server/src/dataplane/features/lakehouse/parity.ts","packages/mcp-server/src/dataplane/features/lakehouse/periods.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts","packages/mcp-server/src/dataplane/features/lakehouse/released.ts","packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts","packages/mcp-server/src/dataplane/features/lakehouse/shared.ts","packages/mcp-server/src/dataplane/features/lakehouse/storage.ts","packages/mcp-server/src/dataplane/features/lakehouse/sync.ts","packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/lakehouse

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory implements the lakehouse governance features as stateful feature modules covering column contracts, receipt archiving and expiry, erasure, sync, freshness, parity, drift, scrubbing, orphan cleanup, period writing, and storage accounting.

## Interface

- `packages/mcp-server/src/dataplane/features/lakehouse/index.ts` exports `lakehouseModules(options)` and `LAKEHOUSE_MODULES`; the former builds `Ports` via `createPorts` and flat-maps twelve factories: `contractModules`, `receiptModules`, `expiryModules`, `orphanModules`, `periodModules`, `erasureModules`, `syncModules`, `freshnessModules`, `parityModules`, `scrubModules`, `driftModules`, `storageModules`. `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` calls `lakehouseModules` inside `world()`.
- `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` exports `F` (feature IDs `CF-LAKEHOUSE-01`–`12`), `LakehouseOptions`, `Unavailable`, `Warehouse`, `Ports`, `createPorts`, `sqlOf`, `sourceNow`, `quotedList`, `why`, `guarded`, `memo`, `HOUR_MS`, `DAY_MS`, `EPOCH`, `NoInput`, `Instant`, `HourStart`, `Digest`, `hourAfter`, `hourOf`.
- `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts` exports `ContractData`, `liveColumns`, `disagreement`, `undeclaredColumns`, `contractModules`; `undeclaredColumns` is called by `packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts` exports `TOOL_RECEIPTS`, `MAX_CHUNK_ROWS`, `FAR_FUTURE`, `EMPTY_DIGEST`, `receiptRow`, `rowsDigest`, `sourceReceipts`, `archivedReceipts`, `holdsExactly`, used by `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`, `packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`, and `packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/released.ts` exports `ColumnFamily`, `ReleasedColumn`, `CONTRACT_RELEASE` (`phase-165`), `ICEBERG_PREFIX`, `RELEASED_COLUMNS`.
- `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts` exports `ErasureData`, `erasedIds`, `erasureModules`; `erasedIds` is called by `sync.ts` and `parity.ts`. `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts` exports `ChunkData`, `chunksOfHour`, `anchorHolds`, `receiptModules`; `chunksOfHour` and `anchorHolds` are called by `expiry.ts`.
- Remaining factories follow the same shape: `driftModules` (`packages/mcp-server/src/dataplane/features/lakehouse/drift.ts`), `expiryModules` (`packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts`), `freshnessModules` (`packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts`), `orphanModules` (`packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts`), `parityModules` (`packages/mcp-server/src/dataplane/features/lakehouse/parity.ts`), `periodModules` (`packages/mcp-server/src/dataplane/features/lakehouse/periods.ts`), `scrubModules` (`packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts`), `storageModules` (`packages/mcp-server/src/dataplane/features/lakehouse/storage.ts`), `syncModules` (`packages/mcp-server/src/dataplane/features/lakehouse/sync.ts`), each returning one `feature(...)` with `create`, `actions`, optional `queries`, `observe`, and `sweep`.
- `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` exports `OPERATOR`, `SECOND_OPERATOR`, `START`, `DB`, `Clock`, `FakeWarehouse`, `World`, `WorldOptions`, `world`, `memory`, `receipt`, `emitted`.

## Contracts

- Contracts: sensitivity is ranked `number` <​ `identifier` <​ `text` and may only be tightened; creation rejects columns not in `ports.columns`, rejects a non-running `release` unless an operator tightens, reuses an existing `columnId` for the same column, otherwise assigns max + 1, and `release` rejects a `columnId` taken by another column. `disagreement` reports missing columns, type-family mismatches, undeclared live columns, and aggregate/operator views exposing declared or undeclared text columns; `liveColumns` returns `null` when no engine is configured and an empty map for an unknown Iceberg table.
- Receipts and expiry: a chunk is one hour, digested over canonical rows sorted by `receipt_id`; `sourceReceipts` throws `RangeError` above `MAX_CHUNK_ROWS` (20,000). Expiry requires a fresh plan digest, a verified archive per chunk, no dataset in `SUBSTRATE_LEGAL_HOLDS`, `before` at least one day old, approval by a non-server operator, and execution by a different operator surface; `finish` re-counts hot rows per chunk.
- Erasure: `begin` requires a committed `memory.forget-governed` ledger note from `server` or an operator surface whose digest matches, 1–`MAX_FORGET_ENTRIES` source rows, and at least one configured engine; `ERASED` requires `inspect` to find no current or snapshot rows in any configured engine, otherwise the record goes `RESIDUAL` with the latest lapse time across dirty engines.
- Periods: a window is 1 hour to 31 days, reserved under a feature-wide lock, first-requested wins among overlapping `REQUESTED` windows, a reservation lapses after 30 minutes unless committed, and `write` requires every hour in the window to be anchored.
- Orphans: only keys matching the written-object pattern, not referenced by any retained snapshot, and outside the ledger-archive prefix are candidates; quarantine requires 3 days since first sighting, deletion requires 7 days quarantined, a non-server operator, and a fresh unreferenced check performed after the store delete is issued inside the guard.
- Freshness: lag over `min(config.databendFreshnessS, 1800)` seconds is `STALE`, over half is `LAGGING`, and an unreadable warehouse or missing run yields run `unknown` and `STALE`; age is measured against the source database clock via `sourceNow` when SQL is configured.
- Parity: comparison is refused while the bucket is still within the 15-minute settle window or, for `tool_receipts`, after expiry; repair rebuilds the engine copy from source rows, then re-compares counts and digests.
- Drift: `compare` throws `Unavailable` when Superset is unconfigured; role drift flags any grant that is not `SELECT` on an aggregate/operator view and any readable view the role no longer holds; a record is created only when lines are non-empty and `liveSha256` matches.
- Scrub: a blob is damaged only when absent or when the store raises a `corrupt` `BlobStoreError`; other store errors become `Unavailable` and leave the record unchecked. Restore rejects supplied bytes whose SHA-256 differs from the key, caps input at 4 MiB, and re-reads after writing.
- Storage and sync: storage samples only the current hour, defaults budget to 10 GiB, and suppresses a repeated over-budget event via `previous`; sync checks `undeclaredColumns` before writing, deletes then inserts by key, writes a `wh_sync_runs` row, and only `save` advances `highWater`; a gap over 7 days blocks `resume` without `resync: true`.
- Shared guards: `guarded` converts thrown causes through `why`, which surfaces only `Unavailable` and `IcebergError` messages and otherwise returns `a dependency did not answer`.

## Connections

- Engine and catalogue types come from `packages/mcp-server/src/dataplane/engine/types.ts` (not shown) via relative imports `../../engine/types.ts` and `../../catalogue/lakehouse.ts`; planes code is imported from `packages/mcp-server/src/planes/` paths including `databend-rows.ts`, `iceberg-schema.ts`, `iceberg.ts`, `databend.ts`, `superset.ts`, `iceberg-format.ts`, `iceberg-ledger-periods.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` opens the lakehouse through `openLakehouse`, builds Databend and Superset clients, caches the Databend client per `FeatureDeps` in a `WeakMap`, and returns `null` from `warehouse`/`lake` when unconfigured while `requireWarehouse`/`requireLake` throw `Unavailable`; `writableLake` throws when the opened lakehouse has `commit` false.
- `packages/mcp-server/src/dataplane/features/lakehouse/drift.ts` imports `dashboardDrift` and `readAssets` from `scripts/superset-assets.ts` and `canonicalJson` from the event module; `packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts` reads artefact manifests from the filesystem and blob stores from `packages/mcp-server/src/blob-store.ts`.
- `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` doubles the boundaries with `bun:sqlite`, a fake Databend HTTP fetch, the Iceberg test catalog and memory bucket, and a stub ledger whose roots are computed with `@​substrate/ledger`.

## Review notes

- When columns change, check `CONTRACT_RELEASE` bumps, `RELEASED_COLUMNS` entries, sensitivity ranks, and that aggregate/operator view text exposure still blocks `release` and the sweep's `violate` path.
- Check clock choices per feature: source clock (`sourceNow`) for watermarks, lag, and parity settle versus server clock (`deps.now()`) for orphan grace/hold, period reservation, and storage hour.
- Check limit constants and truncation behaviour: contract and storage lists cap at 500, drift at 200, scrub reads 25 per sweep, sync batches 2,000 rows, and receipt chunks refuse rather than partially archive above the cap.
- Check sweep ordering and idempotence: receipts advance `seal`/`commit`/`verify` and refuse `replace` after expiry; parity creates then matches/diverges/repairs/rematches; contract sweep creates missing records for the running release before checking live state.
- Check that new guards use `guarded` where dependency failure should refuse rather than throw, that `memo` keys remain per-record objects, and that role checks (`isServer`, `isOperator`, second-operator in expiry, operator-only creation in most features) match the action's `role`.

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
