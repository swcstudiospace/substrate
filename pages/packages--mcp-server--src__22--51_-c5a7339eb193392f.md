<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/51)","sourcesHash":"40fe0404767eda7b8b9ff02c5c60011a7cbf52c0d27d773fe2d3f4b5fcd850e7","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/hindsight-fake.ts","packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (22/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides a Hindsight test fake and inventory probe, HTIL and huddle helpers, shared HTTP I/O, Iceberg lakehouse tooling, and the index-archive specification and watch.

## Interface

- `packages/mcp-server/src/hindsight-fake.ts` exports `RecordedRequest`, `FakeBank`, and `HindsightFake` with `requests`, `banks`, fault/latency/shape controls, `seed()`, injected `fetch`, `recalls()`, and `retainBodies()`.
- `packages/mcp-server/src/hindsight-inventory.ts` exports inventory constants, `InventoryConfig`, `loadInventoryConfig()`, `hindsightInventoryConfigWarnings()`, `safeBankName()`, `InventoryBank`, `InventoryDrift`, `InventoryReport`, `InventoryHealth`, `BankGaugeSample`, `resolveInventoryBanks()`, `HindsightInventoryDeps`, and `HindsightInventory` (`enabled`, `last()`, `refresh()`, `start()`, `stop()`, `health()`, `gauges()`).
- `packages/mcp-server/src/htil-bus-run.ts` exports nothing; it executes `ask`, `sweep`, or `queue` from argv. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv()`.
- `packages/mcp-server/src/http-io.ts` exports `MAX_BODY_BYTES`, `DOCS_MAX_BODY_BYTES`, `BodyTooLargeError`, `stderrCause()`, `rememberClaim()`, `PUBLIC_EDGE_HEADER`, `isProxied()`, `isLoopbackRemote()`, `readBody()`, `send()`, `sendJson()`, `sendBudgetRefusal()`, and `auditRest()`.
- `packages/mcp-server/src/huddle.ts` exports huddle actions and limits, `parseHuddleMode()`, `huddleSession()`, `Huddle`, `HuddleNote`, `foldHuddle()`, `huddleDue()`, `huddleAsOf()`, and `huddleCount()`. `packages/mcp-server/src/huddle-run.ts` exports `HuddleReply`, `HuddlePorts`, and `HuddleRunner` (`open()`, `say()`, `close()`, `status()`).
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `LakehouseSeams`, `ObjectLister`, `HoursReader`, `OpenedHours`, `openHours()`, `OpenedLakehouse`, and `openLakehouse()`. `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `PolarisSettings`, `loadPolarisSettings()`, `createPolarisS3Client()`, and `PolarisTokenSource`. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents()` and `archiveOf()`.
- `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow()`, `WritePeriodOutcome`, `writePeriod()`, `ledgerPeriodsPort()`, `exportRecallDay()`, `DATABEND_LEDGER_EVENTS`, `ChainParity`, `chainParity()`, `DrillReport`, and `restoreDrill()`.
- `packages/mcp-server/src/index-archive-spec.ts` exports archive types, `WITHHELD_PLACEHOLDER`, `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `tableSpec()`, `exportedColumns()`, `schemaHash()`, `ArchiveRow`, `rowKey()`, `CoercedRow`, and `coerceRow()`. `packages/mcp-server/src/index-archive-watch.ts` exports `INDEX_ARCHIVE_MEMO_MS`, status/reading types, `IndexArchiveWatch`, SLO types, and `evaluateIndexArchiveSlo()`.

## Contracts

- `HindsightFake.fetch` records method, pathname, authorization presence, and parsed-or-raw body before routing; unrouted requests return 500. Recall requires a non-empty `query`; retain requires non-empty `items` where every item has a non-empty string `document_id`, otherwise 400. Unknown banks/documents return 404 where coded. Fault fields return their configured status once per corresponding call path in the shown code; delay fields use `sleep()`, with recall caller-abort honoured only for `recallDelayMs`.
- `HindsightInventory.refresh()` returns `null` when disabled, joins an in-flight probe, serves a report younger than `memoMs` unless forced, and does not reject. `probe()` returns failed reports for missing config (`unconfigured`), open breaker (`circuit-open`), or a failed bank listing; per-bank stats/config stop after kinds in `HALTING_KINDS`, breaker opening, or shared-signal abort, marking later entries `skipped`. Configured banks are deduplicated and capped at 16; drift names are deduplicated, reduced by `safeBankName()`, and capped at 20 per list.
- `loadInventoryConfig()` never throws in the shown code: unknown flag values leave inventory off, non-whole intervals fall back to 60, and out-of-range intervals clamp to 30..3600, each with a warning.
- `readBody()` throws `BodyTooLargeError` when accumulated bytes exceed the supplied cap. `auditRest()` returns the denial for key `"null"`; on unexpected audit exceptions it writes a redacted one-line cause to stderr and denies only when `auditMode(tool)` is `"fail-closed"`.
- `HuddleRunner` serializes work per `graphId` through `lane()`. `mine()` returns 503 when notes are `null`, 404 for a non-current huddle, 403 for a non-participant except the coded guest-close exception, and 409 for a landed huddle except re-close by its closer. `open()`, `say()`, and first `close()` return 503 when the required note returns `null`. `foldHuddle()` selects the newest valid opened note, deduplicates turns and wake receipts by turn number, and derives state through the phase node.
- `openLakehouse()` returns `null` when Iceberg is off or has no catalog URL, and a string naming the missing bucket/R2 setting when those are absent; missing Polaris companions throw `PlaneConfigError` from `loadPolarisSettings()`. `PolarisTokenSource.token()` reuses a cached token until 30 seconds before expiry, shares one in-flight mint, and does not cache a failed mint. `writePeriod()` returns the verification refusal without appending when `verifyPeriod()` fails. `exportRecallDay()` throws `IcebergError` for a day not yet ended or a failed ClickHouse page. `chainParity()` throws for an invalid database identifier or day. `restoreDrill()` supplies an object store whose `write` throws.
- `tableSpec()` throws for any name not in `ARCHIVE_TABLES`. `coerceRow()` requires exactly the exported column keys in order, rejects null keys, and type-checks each column including microsecond UTC timestamps. `IndexArchiveWatch.read()` never throws in the shown code, memoises successes and failures for the TTL, shares one refresh, and tries at most five newest snapshot manifests whose listed data files must match `ARCHIVE_TABLE_NAMES` file names and sizes.

## Connections

- Hindsight files depend on `packages/mcp-server/src/planes/hindsight.ts` and, for inventory timers/deadlines, `packages/mcp-server/src/recall-snapshot.ts`.
- HTIL runner code depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-htil-bus.ts`, and `packages/mcp-server/src/service.ts`; settings depend on `packages/mcp-server/src/env-flag.ts`.
- HTTP helpers depend on `@​substrate/audit`, `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/observe.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`.
- Huddle code depends on `@​continuum/kernel`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/room-wake.ts`, and `packages/mcp-server/src/types.ts`; the runner receives all ledger, room, thread, and memory effects through `HuddlePorts`.
- Lakehouse code depends on `packages/mcp-server/src/blob-store-s3.ts`, `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/ledger-period-archive-s3.ts`, `packages/mcp-server/src/planes/iceberg.ts`, `packages/mcp-server/src/planes/iceberg-format.ts`, `packages/mcp-server/src/planes/iceberg-ledger-periods.ts`, `packages/mcp-server/src/planes/iceberg-schema.ts`, `packages/mcp-server/src/planes/clickhouse.ts`, `packages/mcp-server/src/planes/databend.ts`, `packages/mcp-server/src/planes/plane-kit.ts`, `packages/mcp-server/src/r2.ts`, `packages/mcp-server/src/event.ts`, and `packages/mcp-server/src/recall-telemetry.ts`.
- Index-archive watch depends on `zod` and `packages/mcp-server/src/index-archive-spec.ts`.

## Review notes

- Check any change to fake routes, status codes, request recording, or retain/recall validation against the exact pathname and method dispatch in `fetch`.
- Check inventory changes for the single-flight/memo interaction, the shared `AbortSignal.timeout`, halting kinds, truncated-list handling, and caps on banks, drift names, and name length.
- Check `http-io.ts` changes for body caps, proxy-header and loopback parsing, claim bounding to `SURFACES`/`none`/`unrecognised`, and the fail-closed versus fail-open audit catch path.
- Check huddle changes for per-graph ordering, note-before-post ordering, guest/participant/closer branches, held-state handling, and guest filtering in `receipt()`, `status()`, and `foldHuddle()`.
- Check lakehouse changes for settings precedence between Polaris and R2, token cache/invalidation, verification-before-append, page termination in `exportRecallDay()`, and identifier validation in `chainParity()`.
- Check archive changes for additions to `ARCHIVE_TABLES`, `withheld`/`placeholders`, key order, `schemaHash()` inputs, and the watch's manifest/data-file checks.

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

- `packages/mcp-server/src/hindsight-fake.ts`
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
