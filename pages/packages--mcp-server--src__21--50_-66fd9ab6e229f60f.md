<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/50)","sourcesHash":"f122d41f3401fde4d12f4874b40ac3b2ce729822cc4b743e173e7620d97c3b34","sourceSha":"d3f293e1375f4b40c5a20a1c6fab7135ff6bc0c8","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (21/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides Hindsight inventory probing, HTIL and huddle operation, shared HTTP helpers, Iceberg lakehouse tooling, and index-archive definitions and freshness checks.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name and bound constants, and `HindsightInventory` with `enabled`, `last()`, `refresh()`, `start()`, `stop()`, `health()`, and `gauges()`.
- `packages/mcp-server/src/htil-bus-run.ts` is a top-level executable with no exports; it dispatches `ask`, `sweep`, and `queue`, constructs `Substrate` and `index.htilBus(...)`, and writes JSON results to stdout.
- `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`, returning the `escalation` and `routing` booleans.
- `packages/mcp-server/src/http-io.ts` exports `MAX_BODY_BYTES`, `DOCS_MAX_BODY_BYTES`, `BodyTooLargeError`, `stderrCause`, `rememberClaim`, `PUBLIC_EDGE_HEADER`, `isProxied`, `isLoopbackRemote`, `readBody`, `send`, `sendJson`, `sendBudgetRefusal`, and `auditRest`.
- `packages/mcp-server/src/huddle-run.ts` exports `HuddleReply`, `HuddlePorts`, and `HuddleRunner` with `open()`, `say()`, `close()`, and `status()`; callers supply all storage, delivery, thread, and memory operations through `HuddlePorts`.
- `packages/mcp-server/src/huddle.ts` exports action constants, limits, `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, and the `Huddle`, `HuddleNote`, `HuddleWake`, and `HeldReason` types.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `loadPolarisSettings`, `createPolarisS3Client`, and `PolarisTokenSource.token()`.
- `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `DATABEND_LEDGER_EVENTS`, and `restoreDrill`.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`.
- `packages/mcp-server/src/index-archive-watch.ts` exports `INDEX_ARCHIVE_MEMO_MS`, `IndexArchiveWatch` with `read()` and `peekCreatedAt()`, and `evaluateIndexArchiveSlo`.

## Contracts

- `HindsightInventory.refresh()` returns `null` when disabled, joins an in-flight probe, reuses a report younger than `memoMs` unless `force` is set, and resolves to the previous report if `probe()` throws. `probe()` returns a failed report for missing Hindsight config, an open breaker, or a failed `listBanks` call; per-bank `network`, `timeout`, `server`, and `rate-limit` errors set `halted`, and later banks receive `error: "skipped"`.
- In `packages/mcp-server/src/hindsight-inventory.ts`, `resolveInventoryBanks` deduplicates configured names and truncates to `MAX_INVENTORY_BANKS`; drift lists are deduplicated, reduced through `safeBankName`, and truncated to `MAX_DRIFT_NAMES`, with omitted counts accumulated in `drift.more`.
- `loadInventoryConfig` enables the inventory only for the trimmed, lower-cased value `on`; a non-integer interval uses the default, and integer intervals are clamped to `MIN_INVENTORY_INTERVAL_S..3600`, with adjustments recorded in `warnings`.
- `readBody` in `packages/mcp-server/src/http-io.ts` throws `BodyTooLargeError` when accumulated bytes exceed the supplied cap. `auditRest` returns `outcome.denials.get("null") ?? null`; on an unexpected audit exception it records `denied` or `allowed` according to `auditMode(tool)` and returns a denial map only when that mode is `fail-closed`.
- `HuddleRunner` serializes work per `graphId` through `lane()`. `open()` and `say()` await `ports.note(...)` before `ports.post(...)` and return `unrecorded()` when the note returns `null`; unknown, non-participant, closed, and held cases return 404, 403, or 409 replies as coded in `mine()`, `open()`, `say()`, and `close()`.
- `foldHuddle` in `packages/mcp-server/src/huddle.ts` returns `null` when no valid `HUDDLE_OPENED_ACTION` note is present; turn counts use a `Set` of turn numbers, and `woken`/`turned_by` include only non-opener, non-guest participants.
- `writePeriod` in `packages/mcp-server/src/iceberg-lakehouse.ts` returns the `verifyPeriod` refusal unchanged when verification fails and otherwise appends events before the period row. `exportRecallDay` throws `IcebergError` when the UTC day has not ended or a ClickHouse page fails. `chainParity` throws for an invalid database identifier or day and returns `null` if any of its five counts is not a safe integer.
- `loadPolarisSettings` returns `null` when `SUBSTRATE_ICEBERG_CLIENT_ID` is empty and throws `PlaneConfigError` when a required companion value is empty. `PolarisTokenSource.token()` shares one in-flight mint via `#minting`, returns the cache only before `expiresAtMs - REFRESH_MARGIN_MS`, and assigns `#cached` only after a token is extracted.
- `tableSpec` in `packages/mcp-server/src/index-archive-spec.ts` throws for names absent from `ARCHIVE_TABLES`; `exportedColumns` excludes each spec's `withheld` columns; `coerceRow` rejects non-object records, key-order mismatches, null key values, and values not matching the declared column type checks.
- `IndexArchiveWatch.read()` memoizes successful and failed readings for `ttlMs`, shares `inFlight`, and recomputes `ageSeconds` at call time; `newestArchive` tries at most five snapshot directories and requires each manifest-listed table entry to be named `${name}.ndjson` from `ARCHIVE_TABLE_NAMES` with a matching on-disk size.

## Connections

- `packages/mcp-server/src/hindsight-inventory.ts` depends on `bankConfig`, `bankStats`, and `listBanks` from `packages/mcp-server/src/planes/hindsight.ts` and on `SYSTEM_TIMERS`, `withDeadline`, and timer types from `packages/mcp-server/src/recall-snapshot.ts`.
- `packages/mcp-server/src/htil-bus-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, and HTIL bus types; `packages/mcp-server/src/htil-settings.ts` depends only on `envFlag` from `packages/mcp-server/src/env-flag.ts`.
- `packages/mcp-server/src/http-io.ts` depends on `auditMode` from `@​substrate/audit`, `budgetBody` from `packages/mcp-server/src/admission.ts`, `auditToolCalls` from `packages/mcp-server/src/observe.ts`, `redact`, and `SURFACES`/`Surface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/huddle-run.ts` depends on fold/action helpers from `packages/mcp-server/src/huddle.ts`, wake types from `packages/mcp-server/src/room-wake.ts`, and `isGuestSurface`; `packages/mcp-server/src/huddle.ts` depends on `createPhaseNode` from `@​continuum/kernel`, `envFlag`, wake types, and `isGuestSurface`.
- The Iceberg files depend on `packages/mcp-server/src/planes/iceberg.ts`, `packages/mcp-server/src/planes/iceberg-schema.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, S3/blob-store modules, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, and `packages/mcp-server/src/r2.ts`; `packages/mcp-server/src/index-archive-watch.ts` depends on `node:fs/promises`, `node:path`, `zod`, and `ARCHIVE_TABLE_NAMES`.

## Review notes

- Check changes to bank bounds, gauge emission, and drift construction in `packages/mcp-server/src/hindsight-inventory.ts` against label sources: gauges and `InventoryBank.bank` are built from the configured list, while drift names pass through `safeBankName`.
- Check `packages/mcp-server/src/http-io.ts` changes for cap selection by callers, denial propagation from `auditRest`, and `isLoopbackRemote` handling of `::ffff:`-mapped and `::1` addresses.
- Check `packages/mcp-server/src/huddle-run.ts` and `packages/mcp-server/src/huddle.ts` together for guest filtering in receipts, status output, `turned_by`, and for note-before-post ordering on every new move.
- Check `packages/mcp-server/src/index-archive-spec.ts` changes for column order, `key`, `withheld`, `placeholders`, and `identity`, since `schemaHash()` and `coerceRow` derive directly from those fields; check `packages/mcp-server/src/index-archive-watch.ts` when table names or manifest layout change.
- Check `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` token changes for cache invalidation on failed mints and concurrent `token()` calls, and `packages/mcp-server/src/iceberg-lakehouse.ts` for append ordering in `writePeriod` and early termination in `exportRecallDay` paging.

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
- `packages/mcp-server/src/http-io.ts`
- `packages/mcp-server/src/huddle-run.ts`
- `packages/mcp-server/src/huddle.ts`
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`
- `packages/mcp-server/src/iceberg-lakehouse-polaris.ts`
- `packages/mcp-server/src/iceberg-lakehouse-support.ts`
- `packages/mcp-server/src/iceberg-lakehouse.ts`
- `packages/mcp-server/src/index-archive-spec.ts`
- `packages/mcp-server/src/index-archive-watch.ts`
