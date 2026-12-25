<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/48)","sourcesHash":"89a1465fe7272c88a724d4c05e94212b26570e3d97c99bf1d0394a0a92137260","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts","packages/mcp-server/src/index-archive.ts"]} -->
# packages/mcp-server/src (21/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements Hindsight inventory probing, HTIL and huddle operator flows, Iceberg lakehouse operations, and verified index archiving.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts`: exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name constants, bounds, and class `HindsightInventory` with `last`, `refresh`, `start`, `stop`, `health`, and `gauges`.
- `packages/mcp-server/src/htil-settings.ts`: exports `htilFromEnv` returning `HtilSettings`. `packages/mcp-server/src/htil-bus-run.ts` is a top-level executable dispatching `ask`, `sweep`, and `queue`; within the provided sources it is not imported.
- `packages/mcp-server/src/huddle.ts`: exports `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, action constants, and limits. `packages/mcp-server/src/huddle-run.ts` exports `HuddleRunner` with `open`, `say`, `close`, and `status`, calling those fold and due functions through its `HuddlePorts`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`: exports `openLakehouse`. `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill`, and `DATABEND_LEDGER_EVENTS`. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports test helpers `chainEvents` and `archiveOf`.
- `packages/mcp-server/src/index-archive-spec.ts`: exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, `coerceRow`, and `WITHHELD_PLACEHOLDER`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch` and `evaluateIndexArchiveSlo`. `packages/mcp-server/src/index-archive.ts` exports `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `normalizePgUrl`, `refusedScratchUrl`, `parseIndexArgs`, pending-note helpers, and formatting helpers.

## Contracts

- `loadInventoryConfig` enables inventory only for trimmed lowercase `on`; interval input must match digits, defaults to 60, clamps to 30..3600, and records warnings. `resolveInventoryBanks` deduplicates and caps at 16; drift name lists cap at 20 and names are sanitized by `safeBankName` to 64 characters.
- `HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, reuses a report younger than `memoMs` unless forced, and stores failures as reports via `probe` paths for `unconfigured`, `circuit-open`, and plane error kinds. `probe` uses one `AbortSignal.timeout(budgetMs)`, checks `breakerOpen` between per-bank calls, marks later banks `skipped` after halting kinds `network`, `timeout`, `server`, or `rate-limit`, and treats a truncated listing's absent bank as `present: null` until `bankStats` returns `not-found`.
- `htilFromEnv` enables each switch only when the trimmed lowercase value equals `on`.
- `foldHuddle` ignores opened notes failing its field checks, selects the latest valid opened note, counts distinct turn numbers, and derives state through the phase node. `HuddleRunner` serializes work per `graphId` via promise lanes, returns 503 when notes are unreadable or a note write returns `null`, 404 for a mismatched current huddle, 403 for non-participants or prohibited closers, and 409 for closed, held, or already-open conflicts in the branches shown.
- `openLakehouse` returns `null` when Iceberg mode is off or catalog URL is `null`, returns a string for missing bucket or R2 endpoint, and otherwise constructs catalog, lake, and archive ports. `writePeriod` returns the refusal from `verifyPeriod` without appending; `exportRecallDay` throws `IcebergError` for an unended day or a failed ClickHouse page; `chainParity` throws for an invalid database identifier or day.
- `tableSpec` throws for names outside `ARCHIVE_TABLES`. `coerceRow` requires exact exported-column keys in order, rejects `null` keys, and validates each `ColumnType`, including microsecond UTC timestamps and bigint string form. `archiveIndex` validates page size, directory, mount, and free-space gates before creation, verifies row counts against the snapshot, and removes partial output on failure. `verifyIndexArchive` returns mismatches instead of throwing on findings. `restoreIndexArchive` verifies first, requires empty scratch tables, and throws `RestoreMismatch` inside the transaction when counts or digests differ. `refusedScratchUrl` rejects unreadable URLs and a normalized target equal to production host, port, and database.
- `IndexArchiveWatch.read` shares one in-flight refresh, memoizes success and failure for the TTL, and recomputes age per call; `peekCreatedAt` may start a background refresh and returns the last seen archive time.

## Connections

- `packages/mcp-server/src/hindsight-inventory.ts` depends on `bankConfig`, `bankStats`, and `listBanks` from the Hindsight plane module and on timer seams from the recall snapshot module.
- `packages/mcp-server/src/htil-bus-run.ts` depends on `loadConfig`, `GreptimeClient`, and `Substrate`; `packages/mcp-server/src/huddle-run.ts` depends on `packages/mcp-server/src/huddle.ts` and surface helpers; `packages/mcp-server/src/huddle.ts` depends on `createPhaseNode` from `@​continuum/kernel`.
- The lakehouse files depend on S3/R2 blob stores, period-archive verification, Iceberg catalog and schema modules, ClickHouse and Databend planes, and event canonicalization.
- The index-archive files depend on each other, on `IndexStore` snapshot and restore seams, on ledger-archive mount and free-space helpers, on `redact`, and on `zod`.

## Review notes

- Check bound changes together: bank caps, drift caps, memo and budget values, page sizes, line limits, and manifest size limits are enforced in multiple places.
- Check any change to `ARCHIVE_TABLES`, column order, keys, withheld lists, or placeholders against `schemaHash`, `coerceRow`, manifest generation, restore comparison, and `IndexArchiveWatch.dataFilesPresent`, which uses the closed table list.
- Check `HindsightInventory.probe` ordering when adding plane calls: listing, presence resolution, `bankStats`, then `bankConfig`, with breaker, abort, and halting checks between stages.
- Check guest and participant branches in both `HuddleRunner.mine` and `close`, and lane cleanup when changing per-graph serialization.
- Check operator executables for exit behavior: `packages/mcp-server/src/htil-bus-run.ts` exits 2 for usage errors and 1 when emit failures were recorded; archive argument errors use `IndexUsageError` and `ArchiveRefused` paths shown.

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
