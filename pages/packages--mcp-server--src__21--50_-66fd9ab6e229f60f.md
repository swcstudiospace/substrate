<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/50)","sourcesHash":"2f3dff35d30e9bcd51f9d76da99690494ae894c1f08968253887f77c7ee5867b","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (21/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read-only inventory and health probes, operator-run HTIL and lakehouse commands, shared HTTP helpers, huddle lifecycle logic, and the index-archive specification and age watch.

## Interface

`packages/mcp-server/src/hindsight-inventory.ts` exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, gauge-name constants, and `HindsightInventory` with `last()`, `refresh()`, `start()`, `stop()`, `health()`, and `gauges()`. `packages/mcp-server/src/htil-bus-run.ts` is an executable with `ask --file`, `sweep`, and `queue [--project]` subcommands and no exports. `packages/mcp-server/src/htil-settings.ts` exports `htilFromEnv`. `packages/mcp-server/src/http-io.ts` exports `readBody`, `send`, `sendJson`, `sendBudgetRefusal`, `auditRest`, `isProxied`, `isLoopbackRemote`, `rememberClaim`, `stderrCause`, `BodyTooLargeError`, and body-cap constants. `packages/mcp-server/src/huddle-run.ts` exports `HuddleRunner` (`open`, `say`, `close`, `status`) over a caller-supplied `HuddlePorts`. `packages/mcp-server/src/huddle.ts` exports `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, action constants, and limits. `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours` and `openLakehouse`; `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `loadPolarisSettings`, `createPolarisS3Client`, and `PolarisTokenSource`. `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill`, and `DATABEND_LEDGER_EVENTS`. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports test helpers `chainEvents` and `archiveOf`. `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, and `coerceRow`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch` (`read`, `peekCreatedAt`) and `evaluateIndexArchiveSlo`.

## Contracts

`HindsightInventory.refresh` returns `null` when disabled, joins an in-flight probe, serves a probe younger than `memoMs` unless forced, and never rejects; `start` returns `false` when disabled or already running, and `stop` clears the interval and waits at most 2000 ms for the in-flight probe. Its probe returns a failed report for missing Hindsight config, an open breaker, or a failed bank listing, marks per-bank entries `skipped` after halting error kinds (`network`, `timeout`, `server`, `rate-limit`), breaker opening, or deadline abort, and treats a bank absent from a truncated listing as `present: null` until `bankStats` returns `not-found`. `gauges` emits points only for present banks in a successful report with non-null values. `loadInventoryConfig` never throws on the shown paths: an unrecognised flag leaves the inventory off and a non-whole-number interval falls back to 60, with clamping to 30..3600, each producing a warning. `readBody` throws `BodyTooLargeError` once accumulated bytes exceed the cap. `auditRest` returns the denial for key `"null"` and, on an unexpected audit exception, returns a denial only when `auditMode(tool)` is `"fail-closed"`. `HuddleRunner` serialises work per `graphId` through a promise lane, returns 503 when notes cannot be read or a required note is not stored, and enforces participant, closed, held, and guest-opener checks in `mine`, `open`, `say`, and `close` with 403/404/409 replies. `foldHuddle` picks the newest valid opened note, ignores notes for other huddle ids, deduplicates turns and wake receipts by turn number, and counts `turned_by` only for non-opener, non-guest participants. `tableSpec` throws for any name outside `ARCHIVE_TABLES`; `coerceRow` rejects non-objects, key mismatches, null keys, and values failing the per-type checks. `IndexArchiveWatch.read` never throws, memoises successes and failures for `ttlMs`, shares one in-flight refresh, and `evaluateIndexArchiveSlo` distinguishes `report-only`, `ok`, `breached`, and `insufficient-data` from the reading and optional ceiling. `PolarisTokenSource.token` reuses a cached token until 30 s before expiry, shares one in-flight mint, and does not cache a failed mint; `loadPolarisSettings` returns `null` without a client id and throws `PlaneConfigError` naming only the missing variable when a companion is absent. `writePeriod` returns the verification refusal without appending when `verifyPeriod` fails; `exportRecallDay` throws for a day that has not ended and writes nothing if a page query fails; `chainParity` throws on a non-identifier database or invalid day and returns `null` when any count query does not answer with a safe integer.

## Connections

`packages/mcp-server/src/hindsight-inventory.ts` depends on `bankConfig`, `bankStats`, and `listBanks` from `packages/mcp-server/src/planes/hindsight.ts` and on `SYSTEM_TIMERS`, `withDeadline`, and timer types from `packages/mcp-server/src/recall-snapshot.ts`. `packages/mcp-server/src/htil-bus-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, and the index's `htilBus`. `packages/mcp-server/src/http-io.ts` depends on `budgetBody`/`AdmissionVerdict`, `auditToolCalls`, `redact`, `SURFACES`, and `auditMode` from `@​substrate/audit`. `packages/mcp-server/src/huddle-run.ts` and `packages/mcp-server/src/huddle.ts` depend on each other, on `room-wake.ts` types, on `isGuestSurface`, and, for the fold, on `createPhaseNode` from `@​continuum/kernel`. The lakehouse files depend on `planes/iceberg.ts`, `planes/iceberg-format.ts`, `planes/iceberg-ledger-periods.ts`, `planes/iceberg-schema.ts`, `ledger-period-archive.ts` and its S3 store, `blob-store-s3.ts`, `config.ts`, `greptime.ts`, and `r2.ts`. `packages/mcp-server/src/index-archive-watch.ts` depends on `ARCHIVE_TABLE_NAMES` and `zod`; `packages/mcp-server/src/index-archive-spec.ts` depends only on `node:crypto` in the shown source.

## Review notes

Check that any new Hindsight bank label still comes from the configured list, that drift names still pass through `safeBankName` and the 20-name bound, and that a truncated listing never produces a `missing` entry without a `not-found` stats result. Check that huddle changes keep note-before-post ordering in each lane and keep guest surfaces out of wake receipts, `turned_by`, and status output. Check that archive changes update `ARCHIVE_TABLES`, `schemaHash` inputs, withheld columns, and placeholders together, and that manifest file names in the watch still come from `ARCHIVE_TABLE_NAMES`, not manifest content. Check that Polaris errors and required-variable messages still name no URL, bucket, or credential value, and that lakehouse writes still verify before appending.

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
