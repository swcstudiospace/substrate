<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/49)","sourcesHash":"a6c2d0593098193a0786cc529a1e9f0823df012ade520fdd16ea6ac76184aeda","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts","packages/mcp-server/src/index-archive.ts"]} -->
# packages/mcp-server/src (21/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Hindsight inventory probing, HTIL and huddle operation, Iceberg lakehouse maintenance, and Postgres index archiving.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, constants for gauges and bounds, types including `InventoryConfig`, `InventoryBank`, `InventoryReport`, and `InventoryHealth`, and `HindsightInventory` with `last`, `refresh`, `start`, `stop`, `health`, and `gauges`. Its probe calls `listBanks`, `bankStats`, and `bankConfig`.
- `packages/mcp-server/src/htil-bus-run.ts` exports nothing; it parses `ask`, `sweep`, and `queue`, builds the service, and calls the HTIL bus obtained from the index. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`.
- `packages/mcp-server/src/huddle.ts` exports `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, action and limit constants, and huddle types. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open`, `say`, `close`, and `status`; the runner calls the fold functions through its supplied ports.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `DATABEND_LEDGER_EVENTS`, and `restoreDrill`. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch` and `evaluateIndexArchiveSlo`. `packages/mcp-server/src/index-archive.ts` exports archive, verification, restore, URL-normalisation, pending-note, formatting, and argument-parsing functions including `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `normalizePgUrl`, `refusedScratchUrl`, and `parseIndexArgs`.

## Contracts

- `HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, and reuses a report younger than `memoMs` unless forced. Probe failure produces `ok: false` reports for unconfigured, breaker-open, or listed error kinds; truncated listings leave presence as `null` until stats resolve it. Per-bank iteration stops issuing further calls after halting error kinds, breaker opening, or signal abort, marking entries `skipped`.
- `htilFromEnv` enables a setting only when the trimmed, lowercased value is exactly `on`.
- `HuddleRunner` serialises work per `graphId` through a promise lane. `open`, `say`, and `close` return refusal objects for unreadable state, unknown huddles, non-participants, and closed or held huddles; required notes returning `null` produce `503` refusals before delivery in `open` and `say`. Guest surfaces are filtered from wake receipts and status wake fields in the shown code paths.
- `foldHuddle` ignores malformed opened notes, selects the latest valid opened note, deduplicates turns and wake receipts by turn number, and derives state through the phase node.
- `writePeriod` returns the verification refusal without appending when `verifyPeriod` fails. `exportRecallDay` throws for a day that has not ended and writes only after all pages are collected. `restoreDrill` supplies an object store whose `write` throws.
- Index archive table, column, key, and withheld lists are fixed in `ARCHIVE_TABLES`; `tableSpec` throws for other names. `coerceRow` requires exact exported-key order and type checks. `archiveIndex` writes `.part` files, renames data files before the manifest, and removes the manifest, parts, manifest part, and snapshot directory on failure. `restoreIndexArchive` verifies before migrating or inserting and throws inside the transaction on digest or count mismatch.

## Connections

- Inventory depends on `packages/mcp-server/src/planes/hindsight.ts` and timer utilities from `packages/mcp-server/src/recall-snapshot.ts`.
- The HTIL runner depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-htil-bus.ts`, and `packages/mcp-server/src/service.ts`.
- Huddle code depends on `@​continuum/kernel`, `packages/mcp-server/src/room-wake.ts`, and `packages/mcp-server/src/types.ts`.
- Lakehouse code depends on config, Greptime, S3/R2 stores, period-archive modules, and Iceberg, ClickHouse, and Databend plane modules named in the imports.
- Index archive code depends on `packages/mcp-server/src/index-store.ts` types, `packages/mcp-server/src/ledger-archive.ts`, `packages/mcp-server/src/redact.ts`, Node filesystem and crypto APIs, and `zod`.

## Review notes

- Check inventory bounds, single-flight clearing, breaker and abort handling, drift deduplication, and that gauge and health output uses configured bank names.
- Check huddle lane cleanup, note-before-post ordering, participant and guest branches, held-state handling, and consistency between reply counts and `foldHuddle`.
- Check lakehouse verification before appends, page termination, identifier validation, and duplicate or missing period handling in the drill.
- Check archive whitelist changes against `schemaHash`, withheld columns and placeholders, manifest-last publication, stale-snapshot sweeping, scratch URL canonicalisation, and pending-note marker ordering.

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
