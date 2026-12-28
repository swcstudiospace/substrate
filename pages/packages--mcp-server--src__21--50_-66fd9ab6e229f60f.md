<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/50)","sourcesHash":"8ca061385fc76f05caef0263a01513890c1485290cd1a8203746355b0fb58bdc","sourceSha":"9684c8ff4d6b394254d0a4a457d02a68fdc0f925","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (21/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` covers read-only inventory and health probes, HTTP helpers, huddle and HTIL execution, Iceberg lakehouse operations, and index-archive definitions and freshness checks.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name and limit constants, the `Inventory*`/`BankGaugeSample` types, and `HindsightInventory` with `last`, `refresh`, `start`, `stop`, `health`, and `gauges`.
- `packages/mcp-server/src/htil-bus-run.ts` exports nothing; its top-level code parses `ask`, `sweep`, or `queue`, builds the service, migrates the index, and prints JSON.
- `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`.
- `packages/mcp-server/src/http-io.ts` exports `MAX_BODY_BYTES`, `DOCS_MAX_BODY_BYTES`, `BodyTooLargeError`, `stderrCause`, `rememberClaim`, `PUBLIC_EDGE_HEADER`, `isProxied`, `isLoopbackRemote`, `readBody`, `send`, `sendJson`, `sendBudgetRefusal`, and `auditRest`.
- `packages/mcp-server/src/huddle-run.ts` exports `HuddleReply`, `HuddlePorts`, and `HuddleRunner` with `open`, `say`, `close`, and `status`; `packages/mcp-server/src/huddle.ts` exports huddle constants and `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, and `huddleCount`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `loadPolarisSettings`, `createPolarisS3Client`, and `PolarisTokenSource`; `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents` and `archiveOf`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `DATABEND_LEDGER_EVENTS`, and `restoreDrill`.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`; `packages/mcp-server/src/index-archive-watch.ts` exports `INDEX_ARCHIVE_MEMO_MS`, `IndexArchiveWatch`, and `evaluateIndexArchiveSlo`.

## Contracts

- `HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, reuses a report younger than `memoMs` unless `force` is set, and catches probe rejection by returning the previous report. Its probe returns `unconfigured` or `circuit-open` reports before listing, uses one `AbortSignal.timeout(budgetMs)` for listing, stats, and config calls, caps configured banks at 16 via `resolveInventoryBanks`, marks truncated-listing absences as `present: null` until stats settle them, stops further per-bank calls after `network`/`timeout`/`server`/`rate-limit` errors or breaker/abort, and bounds drift lists to 20 sanitized names of at most 64 characters. `gauges` emits points only for present banks in a successful report and skips null values; `health` maps the stored report without calling out.
- `loadInventoryConfig` never throws in the shown code: an unrecognized flag stays off with a warning, and a non-integer interval falls back to 60 while numeric values clamp to 30–3600 with a warning.
- `readBody` throws `BodyTooLargeError` once accumulated bytes exceed the supplied cap. `auditRest` returns the denial for key `"null"`; on unexpected audit exceptions it records `denied` or `allowed` according to `auditMode(tool)` and returns a denial map only for fail-closed tools.
- `HuddleRunner` serializes work per `graphId` through `lane`, reads notes before each move, returns 503 when notes are unreadable or a note is not stored, and checks huddle identity, participation, landed state, held state, and guest/opener rules before noting a turn or close. `foldHuddle` ignores malformed opened notes, selects the newest valid opened note, deduplicates turns and wake receipts by turn number, and excludes the opener and guest surfaces from `turned_by`.
- `writePeriod` returns the verification refusal without appending when `verifyPeriod` fails, then appends events before the period row. `exportRecallDay` throws unless the day has ended and throws without appending a partial export when a page fails. `chainParity` throws for a non-identifier database or invalid day and returns `null` if any count is not a safe integer.
- `PolarisTokenSource.token` reuses a cached token until 30 seconds before expiry, shares one in-flight mint, and does not cache mint failures; `#mint` throws `IcebergError` on fetch failure, non-OK status, or a missing token.
- `tableSpec` throws for any name outside `ARCHIVE_TABLES`. `coerceRow` rejects non-objects, records whose keys differ exactly from `exportedColumns(spec)`, null keys, and values not matching the column type, including the microsecond ISO pattern for timestamps. `IndexArchiveWatch.read` memoizes successes and failures for the TTL, shares one refresh, tries at most five snapshot manifests, rejects manifests over 4 MiB, and requires each listed table file to exist with the listed size via `dataFilesPresent`.

## Connections

- Inventory depends on `./planes/hindsight.ts` for `listBanks`, `bankStats`, and `bankConfig`, and on `./recall-snapshot.ts` for timers and `withDeadline`.
- `htil-bus-run.ts` depends on `./config.ts`, `./greptime.ts`, `./service.ts`, and the index's `htilBus`; `htil-settings.ts` and `huddle.ts` depend on `./env-flag.ts`, and `huddle.ts` also depends on `@​continuum/kernel` and `./types.ts`.
- `http-io.ts` depends on `@​substrate/audit`, `./admission.ts`, `./observe.ts`, `./redact.ts`, and `./types.ts`.
- Lakehouse files depend on `./config.ts`, `./greptime.ts`, `./blob-store-s3.ts`, `./ledger-period-archive*.ts`, `./planes/iceberg*.ts`, `./planes/plane-kit.ts`, `./r2.ts`, and `./event.ts`.
- Archive watch depends on `zod` and `ARCHIVE_TABLE_NAMES` from `./index-archive-spec.ts`; the spec depends only on `node:crypto` in the shown source.

## Review notes

- Check any change to caps, memo/budget values, halting kinds, or `present: null` handling against probe call counts and drift reporting.
- Check `auditRest` changes for the fail-closed versus fail-open branch and for the recorded decision matching the returned denial.
- Check huddle changes for lane ordering, note-before-post ordering, guest filtering in receipts and status, and fold/reply agreement on `turned_by`.
- Check lakehouse changes for verification-before-append, page-failure atomicity in `exportRecallDay`, identifier validation in `chainParity`, and token-cache invalidation behavior.
- Check archive changes for whitelist membership, withheld columns and placeholders, `schemaHash` inputs, strict `coerceRow` key order, and the watch's manifest/data-file completeness test.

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
