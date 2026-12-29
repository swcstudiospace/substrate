<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/lakehouse","sourcesHash":"7382c0719d58cf6de086612f6043cbe4af7224a54e51b5cc1798d60b5327918a","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts","packages/mcp-server/src/dataplane/features/lakehouse/drift.ts","packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts","packages/mcp-server/src/dataplane/features/lakehouse/expiry.ts","packages/mcp-server/src/dataplane/features/lakehouse/freshness.ts","packages/mcp-server/src/dataplane/features/lakehouse/index.ts","packages/mcp-server/src/dataplane/features/lakehouse/orphans.ts","packages/mcp-server/src/dataplane/features/lakehouse/parity.ts","packages/mcp-server/src/dataplane/features/lakehouse/periods.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts","packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts","packages/mcp-server/src/dataplane/features/lakehouse/released.ts","packages/mcp-server/src/dataplane/features/lakehouse/scrub.ts","packages/mcp-server/src/dataplane/features/lakehouse/shared.ts","packages/mcp-server/src/dataplane/features/lakehouse/storage.ts","packages/mcp-server/src/dataplane/features/lakehouse/sync.ts","packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/lakehouse

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements twelve lakehouse governance features for the data plane, each registered as an engine feature module with operator-gated creation, state actions, queries, and periodic sweeps.

## Interface

`packages/mcp-server/src/dataplane/features/lakehouse/index.ts` exports `lakehouseModules(options)` and `LAKEHOUSE_MODULES`, flattening `contractModules`, `receiptModules`, `expiryModules`, `orphanModules`, `periodModules`, `erasureModules`, `syncModules`, `freshnessModules`, `parityModules`, `scrubModules`, `driftModules`, and `storageModules`. `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` defines `createPorts`, `Ports`, `LakehouseOptions`, `Unavailable`, the feature IDs `F` (`CF-LAKEHOUSE-01` to `CF-LAKEHOUSE-12`), and helpers `sqlOf`, `sourceNow`, `quotedList`, `why`, `guarded`, `memo`, `HourStart`, `Digest`, `hourAfter`, and `hourOf`. `packages/mcp-server/src/dataplane/features/lakehouse/released.ts` exports `RELEASED_COLUMNS`, `CONTRACT_RELEASE`, `ICEBERG_PREFIX`, `ReleasedColumn`, and `ColumnFamily`. `packages/mcp-server/src/dataplane/features/lakehouse/receipt-rows.ts` exports `TOOL_RECEIPTS`, `receiptRow`, `rowsDigest`, `sourceReceipts`, `archivedReceipts`, and `holdsExactly`, reused by receipts, expiry, and parity. Other cross-feature exports are `liveColumns`, `disagreement`, and `undeclaredColumns` in `packages/mcp-server/src/dataplane/features/lakehouse/contracts.ts`, `erasedIds` in `packages/mcp-server/src/dataplane/features/lakehouse/erasure.ts`, and `chunksOfHour` and `anchorHolds` in `packages/mcp-server/src/dataplane/features/lakehouse/receipt-archive.ts`. Sweeps and observers call `context.features.create`, `act`, `list`, and `get` to drive records. `packages/mcp-server/src/dataplane/features/lakehouse/testkit.ts` exports `world`, `memory`, `receipt`, `emitted`, `OPERATOR`, `SECOND_OPERATOR`, `START`, and `DB` for tests.

## Contracts

Creation inputs are strict Zod schemas; invalid names, non-hour-aligned times, mismatched table/engine pairs, and out-of-range digests are rejected before data runs. `guarded` converts dependency exceptions into refusal strings using `why`, which exposes messages only from `Unavailable` and `IcebergError`. In `contracts.ts`, sensitivity can only tighten by rank (`number` <​ `identifier` <​ `text`), `columnId` reuse within a table blocks release, aggregate/operator views block exposed or undeclared text columns, and retire blocks while the release, live table, or a Superset chart still uses the column. `erasure.ts` requires a committed operator/server forget note, named entry IDs, and at least one configured engine; `ERASED` requires no current or snapshot rows in any configured engine checked. `expiry.ts` requires digest equality, hourly archived-and-verified chunks, no legal hold in `SUBSTRATE_LEGAL_HOLDS`, a distinct second operator to execute, and zero remaining hot rows to finish. `periods.ts` serializes reservation with a feature lock, rejects overlapping written/reserved hours, and expires reservations after 30 minutes. `receipt-archive.ts` seals only closed anchored hours whose source rows still match the recorded digest, and blocks replace after expiry. `freshness.ts` classifies lag against the minimum of config and 1800 seconds; unknown runs become `STALE`. `parity.ts` refuses open buckets and expired receipt buckets, compares counts and digests, and repairs by rebuilding the engine copy. `storage.ts` turns failed measurement into `Unavailable`, not zero; `scrub.ts` treats only missing bytes or `BlobStoreError` with rule `corrupt` as damage, other store failures as unchecked.

## Connections

Modules depend on the engine types in `packages/mcp-server/src/dataplane/features/lakehouse/shared.ts` consumers, catalogue types, `zod`, Node `crypto`/`fs`/`path`, Databend and Superset ports, Iceberg schema/tables, blob stores, `canonicalJson`, Superset role/view lists, ledger anchors through `deps.substrate.greptime`, source SQL through `deps.sql`, and `scripts/superset-assets.ts` for drift. `sync.ts` and `parity.ts` exclude erased IDs and undeclared columns before writing.

## Review notes

Check any change to `RELEASED_COLUMNS` together with `CONTRACT_RELEASE`, writers in `sync.ts`/`parity.ts`, and live-column family mapping in `contracts.ts`. Verify sweep limits and listing prefixes, since several paths cap at 200–500 records or fixed row/batch limits. Review clock choices: source time (`sourceNow`) versus `deps.now()`, especially freshness, receipts, expiry, and erasure retention. Check interpolated SQL table/database names versus `escapeSqlString`/`quotedList` use, `memo` sharing between guard and data within one record context, state fallthrough in sweeps, event names on transitions, and two-operator and legal-hold guards in `expiry.ts`.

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
