<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/48)","sourcesHash":"55ef12ad476bb33ae44147a4cc90c0f094cb588c69d681c53c2fafcfc1d32a23","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts","packages/mcp-server/src/index-archive.ts"]} -->
# packages/mcp-server/src (21/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice provides optional Hindsight inventory probing, HTIL and huddle orchestration, Iceberg lakehouse operations, and verified Postgres index archiving in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts`: `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name constants, and `HindsightInventory` with `last()`, `refresh()`, `start()`, `stop()`, `health()`, and `gauges()`.
- `packages/mcp-server/src/htil-bus-run.ts`: operator executable with `ask --file`, `sweep`, and `queue [--project]`; it builds `Substrate`, runs `index.migrate()`, calls `index.htilBus()`, and emits bus records through `substrate.emit()`.
- `packages/mcp-server/src/htil-settings.ts`: `htilFromEnv()` returns `{ escalation, routing }`.
- `packages/mcp-server/src/huddle.ts`: `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, action constants, and limits.
- `packages/mcp-server/src/huddle-run.ts`: `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open()`, `say()`, `close()`, and `status()`; the service supplies the ports.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`: `openLakehouse()` returns `OpenedLakehouse`, an error string, or `null`.
- `packages/mcp-server/src/iceberg-lakehouse-support.ts`: test helpers `chainEvents()` and `archiveOf()`.
- `packages/mcp-server/src/iceberg-lakehouse.ts`: `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill`, and `DATABEND_LEDGER_EVENTS`.
- `packages/mcp-server/src/index-archive-spec.ts`: `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`.
- `packages/mcp-server/src/index-archive-watch.ts`: `IndexArchiveWatch.read()`/`peekCreatedAt()` and `evaluateIndexArchiveSlo()`.
- `packages/mcp-server/src/index-archive.ts`: `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `assertArchiveDir`, `sweepStaleSnapshots`, snapshot/manifest formatters, pending-note helpers, `normalizePgUrl`, `refusedScratchUrl`, and `parseIndexArgs`.

## Contracts

- Inventory is off unless parsed flag is exactly `on` (case-insensitive after trim); disabled `refresh()` returns `null` without probing. Probes are single-flight, memoised for 60s by default, capped at 16 configured banks, and `refresh()` never rejects. Gauge samples include only present banks and non-null values; drift names are bounded by `dedupeBounded` and `safeBankName`.
- `htilFromEnv` enables each switch only for trimmed, lowercased `on`; every other value is false.
- `HuddleRunner` serialises work per `graphId` through `lane()`. `open`, `say`, and first `close` write a ledger note before posting; note failure returns 503. `mine()` enforces current-huddle, participation, guest-override, and landed-state rules. Guest surfaces are filtered from wake receipts and status wake fields.
- `foldHuddle` selects the newest valid `huddle.opened` note, deduplicates turns and wake receipts by turn, and derives state through `createPhaseNode`. `huddleDue` holds only active huddles at deadline or turn limit.
- `writePeriod` calls `verifyPeriod` before any lake append. `exportRecallDay` rejects an unfinished UTC day and throws before appending if a ClickHouse page fails. `chainParity` rejects an invalid database identifier or day.
- `ARCHIVE_TABLES` is a closed whitelist: `tableSpec` throws for unknown names. `coerceRow` requires exactly the exported columns in order, rejects null keys, and validates each `ColumnType`.
- `IndexArchiveWatch.read()` memoises successes and failures, shares one in-flight read, and never throws. Completeness requires the snapshot name pattern, a parseable manifest within the size cap, and every archived table file present at the manifest-listed size.
- `archiveIndex` validates directory, mount, free-space, and page-size gates before creation; writes `.part` files, enforces time/byte bounds and exact row shape, renames data files before `manifest.json`, and removes incomplete output on failure. `restoreIndexArchive` verifies offline first, requires empty scratch tables, loads in table order inside one transaction, and throws `RestoreMismatch` on count/digest differences.

## Connections

- `packages/mcp-server/src/hindsight-inventory.ts` depends on `./planes/hindsight.ts` for `listBanks`, `bankStats`, `bankConfig`, and on `./recall-snapshot.ts` for timer/deadline seams.
- `packages/mcp-server/src/htil-bus-run.ts` depends on `./config.ts`, `./greptime.ts`, `./service.ts`, and types from `./loop-htil-bus.ts`.
- `packages/mcp-server/src/huddle-run.ts` and `packages/mcp-server/src/huddle.ts` depend on `./huddle.ts`, `./room-wake.ts`, `./types.ts`, and `@​continuum/kernel`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` depends on `./blob-store-s3.ts`, `./config.ts`, `./ledger-period-archive.ts`, `./ledger-period-archive-s3.ts`, `./planes/iceberg.ts`, and `./r2.ts`.
- `packages/mcp-server/src/iceberg-lakehouse.ts` depends on ClickHouse, Databend, Iceberg schema/format/ledger modules, `verifyPeriod`, `canonicalJson`, and recall telemetry constants.
- `packages/mcp-server/src/index-archive.ts` depends on `./index-store.ts` seams, `./index-archive-spec.ts`, `./ledger-archive.ts`, `./redact.ts`, `zod`, and Node filesystem APIs.

## Review notes

- Check inventory bounds, breaker/deadline handling, `skipped` versus halting errors, and that new plane fields cannot become gauge labels or unsanitised drift names.
- Check huddle changes against guest visibility, opener/participant authorisation, held/landed transitions, note-before-post ordering, and per-graph serialisation.
- Check any `ARCHIVE_TABLES` change against `IndexStore.migrate()`, foreign-key order, `schemaHash()`, withheld columns, placeholders, and identity handling.
- Check archive changes for manifest-last publication, cleanup after failure, private file modes, stale-snapshot sweeping, and scratch-URL canonicalisation before restore.
- Check lakehouse changes for verify-before-write, unfinished-day refusal, pagination termination, and digest comparison in `restoreDrill`.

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
