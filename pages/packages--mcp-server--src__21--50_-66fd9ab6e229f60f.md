<!-- openwiki:v1 {"module":"packages/mcp-server/src (21/50)","sourcesHash":"40fe0404767eda7b8b9ff02c5c60011a7cbf52c0d27d773fe2d3f4b5fcd850e7","sourceSha":"4ff4faecd308796fc8db05dcd9b6992a0aee28cc","sources":["packages/mcp-server/src/hindsight-fake.ts","packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/http-io.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-polaris.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts"]} -->
# packages/mcp-server/src (21/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides test doubles, read-only probes, operator runners, and pure state folds for Hindsight, HTIL, huddles, HTTP handling, the Iceberg lakehouse, and the index archive.

## Interface

- `packages/mcp-server/src/hindsight-fake.ts` exports `RecordedRequest`, `FakeBank`, and `HindsightFake` with `seed()`, injectable `fetch`, `recalls()`, and `retainBodies()`. It routes `/health`, `/version`, bank list/config/create/patch/delete, retain, recall, document get/patch/delete, and stats under `/v1/default/banks/`.
- `packages/mcp-server/src/hindsight-inventory.ts` exports gauge names, bounds, `loadInventoryConfig()`, `hindsightInventoryConfigWarnings()`, `safeBankName()`, `resolveInventoryBanks()`, report/health/gauge types, and `HindsightInventory` with `refresh()`, `start()`, `stop()`, `last()`, `health()`, and `gauges()`.
- `packages/mcp-server/src/htil-bus-run.ts` exports nothing; it parses `ask --file`, `sweep`, and `queue [--project]` and prints JSON. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv()`.
- `packages/mcp-server/src/http-io.ts` exports body caps, `BodyTooLargeError`, `stderrCause()`, `rememberClaim()`, `isProxied()`, `isLoopbackRemote()`, `readBody()`, `send()`, `sendJson()`, `sendBudgetRefusal()`, and `auditRest()`.
- `packages/mcp-server/src/huddle.ts` exports action and limit constants, `parseHuddleMode()`, `huddleSession()`, `foldHuddle()`, `huddleDue()`, `huddleAsOf()`, and `huddleCount()`. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open()`, `say()`, `close()`, and `status()`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` exports `openHours()` and `openLakehouse()`; `packages/mcp-server/src/iceberg-lakehouse-polaris.ts` exports `loadPolarisSettings()`, `createPolarisS3Client()`, and `PolarisTokenSource`; `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow()`, `writePeriod()`, `ledgerPeriodsPort()`, `exportRecallDay()`, `chainParity()`, and `restoreDrill()`. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports `chainEvents()` and `archiveOf()` for tests.
- `packages/mcp-server/src/index-archive-spec.ts` exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec()`, `exportedColumns()`, `schemaHash()`, `rowKey()`, and `coerceRow()`. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch` and `evaluateIndexArchiveSlo()`.

## Contracts

- `HindsightFake` records method, path, bearer presence, and parsed body for every request; unrouted requests return 500, unknown banks/documents 404, empty `items` or unkeyed items 400, and empty recall queries 400. Injected failure, delay, page-cap, shape, stats, and last-write fields alter only the next or named-bank responses.
- `HindsightInventory.refresh()` returns null when disabled, joins an in-flight probe, and reuses a report younger than `memoMs` unless forced. `probe()` returns `unconfigured` or `circuit-open` failures without listing, caps configured banks at 16, drift names at 20, sanitizes printed names, shares one `AbortSignal.timeout`, marks truncated-list banks `present: null` until stats settle them, and stops further per-bank calls after network, timeout, server, or rate-limit errors.
- `readBody()` throws `BodyTooLargeError` once the cap is exceeded. `auditRest()` returns the denial for key `"null"`; unexpected audit errors deny only when `auditMode(tool)` is `fail-closed` and record the taken decision.
- `HuddleRunner` serializes work per `graphId` through a promise lane. `open()`, `say()`, and first `close()` write their ledger note before posting or remembering; a null note returns 503 and no post follows in `say()`. `foldHuddle()` selects the newest valid opened note, deduplicates turns and wakes by turn number, derives `woken` only from non-opener, non-guest participant turn notes, and maps kernel state to `active`, `held`, or `landed`.
- `writePeriod()` appends events only after `verifyPeriod()` succeeds, then appends the period row. `exportRecallDay()` throws unless the UTC day has ended and writes nothing on a failed page. `chainParity()` rejects a non-identifier database or invalid day. `PolarisTokenSource.token()` shares one mint, caches until 30 seconds before expiry, and does not cache failures.
- `tableSpec()` throws for non-whitelisted tables. `exportedColumns()` excludes `withheld`; `coerceRow()` requires exact exported keys in order, non-null keys, and per-type values including microsecond timestamps. `IndexArchiveWatch.read()` never throws, memoizes failures, and counts a snapshot only when its manifest parses and every listed data file exists with the listed size.

## Connections

- Hindsight files depend on `packages/mcp-server/src/planes/hindsight.ts` and `packages/mcp-server/src/recall-snapshot.ts`. The HTIL runner depends on `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/greptime.ts`, `packages/mcp-server/src/loop-htil-bus.ts`, and `packages/mcp-server/src/service.ts`.
- `packages/mcp-server/src/http-io.ts` depends on `@​substrate/audit`, `packages/mcp-server/src/admission.ts`, `packages/mcp-server/src/observe.ts`, `packages/mcp-server/src/redact.ts`, and `packages/mcp-server/src/types.ts`. Huddle files depend on `@​continuum/kernel`, `packages/mcp-server/src/env-flag.ts`, `packages/mcp-server/src/room-wake.ts`, and `packages/mcp-server/src/types.ts`.
- Lakehouse files depend on `packages/mcp-server/src/blob-store-s3.ts`, `packages/mcp-server/src/ledger-period-archive.ts`, `packages/mcp-server/src/ledger-period-archive-s3.ts`, `packages/mcp-server/src/planes/iceberg.ts`, `packages/mcp-server/src/planes/iceberg-schema.ts`, `packages/mcp-server/src/planes/databend.ts`, `packages/mcp-server/src/r2.ts`, and `packages/mcp-server/src/event.ts`. The archive watch depends on `zod`, Node filesystem/promises, and `packages/mcp-server/src/index-archive-spec.ts`.

## Review notes

- Check fake route, status, shape, and pagination changes against the client shapes exercised through `fetch`; any new retain field must preserve the per-item `document_id` gate and stored-memory replacement by `document_id`.
- Check inventory changes for configured-name-only labels, the 16-bank and 200-bank truncation handling, single-flight/memo behavior, and halting-error handling.
- Check huddle changes for lane ordering, note-before-post sequencing, guest filtering in replies and wake receipts, participant/opener rules per state, and agreement between `HuddleRunner.say()` counting and `foldHuddle()`.
- Check HTTP changes for cap selection, proxy/loopback classification, and `auditRest()` behavior in both audit modes.
- Check lakehouse changes for verify-before-append, commit/shadow propagation, token caching and invalidation, and restore-drill read-only behavior. Check archive changes for whitelist, withheld columns and placeholders, `schemaHash()` inputs, strict row coercion, and manifest-plus-data-file completeness.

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
