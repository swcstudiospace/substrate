<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/49)","sourcesHash":"ac350817a07fcc1a06e033d1275a8f8f7ff42f136be23125ab0ff7697a5e5adf","sourceSha":"911a366021bced02490f8ee00aadeae907880b09","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts","packages/mcp-server/src/index-archive.ts"]} -->
# packages/mcp-server/src (21/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` covers read-only Hindsight inventory, HTIL operator tooling, task huddles, Iceberg lakehouse operations, and verified index archiving, verification and restore.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, `HindsightInventory` with `refresh`, `start`, `stop`, `last`, `health` and `gauges`, plus interval, bank-count, drift and gauge-name constants and the `InventoryConfig`, `InventoryBank`, `InventoryDrift`, `InventoryReport`, `InventoryHealth` and `BankGaugeSample` types.
- `packages/mcp-server/src/htil-bus-run.ts` exports nothing; it parses `ask`, `sweep` and `queue` arguments and writes JSON results to stdout. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`.
- `packages/mcp-server/src/huddle.ts` exports `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, huddle action and limit constants, and the `Huddle`, `HuddleNote` and `HuddleWake` types. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply` and `HuddleRunner` with `open`, `say`, `close` and `status`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill` and related outcome types.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey` and `coerceRow`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch` and `evaluateIndexArchiveSlo`. `packages/mcp-server/src/index-archive.ts` exports `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `snapshotName`, `completeSnapshots`, `sweepStaleSnapshots`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `indexArchiveNote`, pending-note helpers, `parseIndexArgs`, digest classes and error classes. No caller outside these files is shown in the provided source except imports between them.

## Contracts

- `HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, reuses a report younger than `memoMs` unless forced, and its promise chain falls back to the previous report on rejection. `health` and `gauges` read only the stored report; `gauges` returns no samples after a failed probe. A probe returns a failed report for missing Hindsight configuration, an open breaker or a failed bank listing, stops per-bank calls after `network`, `timeout`, `server` or `rate-limit` errors, and marks later banks `skipped`.
- `HuddleRunner` serialises work per `graphId` through `lane`. `open`, `say` and `close` return 503 when notes cannot be read or a required note is not stored; unknown huddles return 404, non-participants 403 and closed or held huddles 409 in the cases coded. `foldHuddle` ignores malformed opened notes, deduplicates turns and wake receipts by turn number, and derives `turns`, `woken` and `turned_by` from turn notes.
- `writePeriod` returns the verification refusal without appending when `verifyPeriod` fails, otherwise appends event rows before the period row. `exportRecallDay` throws `IcebergError` when the day has not ended or a ClickHouse page fails. `chainParity` throws for an invalid database identifier or day.
- `tableSpec` throws for any table outside `ARCHIVE_TABLES`. `coerceRow` rejects records whose keys do not exactly match the exported columns in order, null key values and values failing the column-type checks. `archiveIndex` throws `ArchiveRefused` or `IndexArchiveFailed` for page-size, directory, deadline, byte, row-shape and row-count failures and removes the manifest and partial files on failure. `verifyIndexArchive` records mismatches in its report rather than throwing on findings. `restoreIndexArchive` refuses an unverified archive or non-empty scratch tables, and throws `RestoreMismatch` when restored counts or digests differ. `normalizePgUrl` returns `null` for non-Postgres URLs and URLs with `host`, `hostaddr`, `port`, `dbname` or `service` query keys.

## Connections

- `packages/mcp-server/src/hindsight-inventory.ts` depends on `bankConfig`, `bankStats` and `listBanks` from `./planes/hindsight.ts` and timer helpers from `./recall-snapshot.ts`. `packages/mcp-server/src/htil-bus-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate` and the HTIL bus types. `packages/mcp-server/src/huddle-run.ts` and `packages/mcp-server/src/huddle.ts` depend on each other’s huddle types and helpers, `./room-wake.ts`, `./types.ts`, `./env-flag.ts` and `@​continuum/kernel`.
- The lakehouse files depend on `./config.ts`, `./greptime.ts`, `./blob-store-s3.ts`, `./ledger-period-archive.ts`, `./ledger-period-archive-s3.ts`, `./r2.ts` and the Iceberg, ClickHouse and Databend plane modules. The index-archive files depend on `./index-archive-spec.ts`, `./index-store.ts` seams, `./ledger-archive.ts`, `./redact.ts`, `zod` and Node filesystem, path and crypto APIs.

## Review notes

- Check changes to inventory bounds, memoisation, breaker checks and error-kind handling against every early return in `probe`, and check that gauge and health output still derive only from stored reports.
- Check huddle changes for consistency between `HuddleRunner.receipt`, `foldHuddle` and `status` in filtering guest surfaces, and between the runner’s reply calculations and `foldHuddle`’s turn counting.
- Check any `ARCHIVE_TABLES` column, key, withheld-column or order change against `coerceRow`, `schemaHash`, manifest generation, verification and restore read-back, since all compare exact names, order or digests.
- Check archive path, snapshot-name and manifest handling so file paths remain built from spec names, and check `normalizePgUrl` and `refusedScratchUrl` together for host, port and database canonicalisation.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/hindsight-inventory.ts`
- `packages/mcp-server/src/htil-bus-run.ts`
- `packages/mcp-server/src/htil-settings.ts`
- `packages/mcp-server/src/huddle-run.ts`
- `packages/mcp-server/src/huddle.ts`
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`
- `packages/mcp-server/src/iceberg-lakehouse-support.ts`
- `packages/mcp-server/src/iceberg-lakehouse.ts`
- `packages/mcp-server/src/index-archive-spec.ts`
- `packages/mcp-server/src/index-archive-watch.ts`
- `packages/mcp-server/src/index-archive.ts`
