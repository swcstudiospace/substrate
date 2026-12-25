<!-- openwiki:v1 {"module":"packages/mcp-server/src (20/47)","sourcesHash":"89a1465fe7272c88a724d4c05e94212b26570e3d97c99bf1d0394a0a92137260","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/hindsight-inventory.ts","packages/mcp-server/src/htil-bus-run.ts","packages/mcp-server/src/htil-settings.ts","packages/mcp-server/src/huddle-run.ts","packages/mcp-server/src/huddle.ts","packages/mcp-server/src/iceberg-lakehouse-open.ts","packages/mcp-server/src/iceberg-lakehouse-support.ts","packages/mcp-server/src/iceberg-lakehouse.ts","packages/mcp-server/src/index-archive-spec.ts","packages/mcp-server/src/index-archive-watch.ts","packages/mcp-server/src/index-archive.ts"]} -->
# packages/mcp-server/src (20/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides read-only inventory and operator tooling for Hindsight, HTIL, huddles, the Iceberg lakehouse, and Postgres index archives.

## Interface

- `packages/mcp-server/src/hindsight-inventory.ts`: exports `loadInventoryConfig`, `hindsightInventoryConfigWarnings`, `safeBankName`, `resolveInventoryBanks`, `HindsightInventory` (`enabled`, `last`, `refresh`, `start`, `stop`, `health`, `gauges`), gauge-name constants, timing/bound constants, and the `InventoryConfig`, `InventoryBank`, `InventoryDrift`, `InventoryReport`, `InventoryHealth`, and `BankGaugeSample` types.
- `packages/mcp-server/src/htil-bus-run.ts`: executable with no exports; it parses `ask --file`, `sweep`, and `queue [--project]` and prints JSON results. `packages/mcp-server/src/htil-settings.ts` exports `HtilSettings` and `htilFromEnv`.
- `packages/mcp-server/src/huddle.ts`: exports `parseHuddleMode`, `huddleSession`, `foldHuddle`, `huddleDue`, `huddleAsOf`, `huddleCount`, action/limit constants, and `Huddle`, `HuddleNote`, `HeldReason`, `HuddleMode`. `packages/mcp-server/src/huddle-run.ts` exports `HuddlePorts`, `HuddleReply`, and `HuddleRunner` with `open`, `say`, `close`, and `status`, calling only the supplied ports.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts`: exports `openLakehouse`, `LakehouseSeams`, and `OpenedLakehouse`. `packages/mcp-server/src/iceberg-lakehouse.ts` exports `manifestRow`, `writePeriod`, `ledgerPeriodsPort`, `exportRecallDay`, `chainParity`, `restoreDrill`, `DATABEND_LEDGER_EVENTS`, and related outcome types. `packages/mcp-server/src/iceberg-lakehouse-support.ts` exports the test helpers `chainEvents` and `archiveOf`.
- `packages/mcp-server/src/index-archive-spec.ts`: exports `ARCHIVE_TABLES`, `ARCHIVE_TABLE_NAMES`, `WITHHELD_PLACEHOLDER`, `tableSpec`, `exportedColumns`, `schemaHash`, `rowKey`, `coerceRow`, and archive row/table types. `packages/mcp-server/src/index-archive-watch.ts` exports `IndexArchiveWatch`, `evaluateIndexArchiveSlo`, `INDEX_ARCHIVE_MEMO_MS`, and status/SLO types. `packages/mcp-server/src/index-archive.ts` exports archive, verify, restore, formatting, pending-note, and argument-parsing functions including `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, `normalizePgUrl`, `refusedScratchUrl`, and `parseIndexArgs`, plus `SetDigest`, `TableDigests`, error classes, and format constants.

## Contracts

- Inventory is enabled only when the trimmed, lowercased flag is exactly `on`; interval parsing falls back to 60 or clamps to 30..3600 and records warnings instead of throwing. Configured banks are deduplicated and capped at 16; drift names are sanitized to `[A-Za-z0-9._:-]`, truncated to 64 characters, and capped at 20 per list. `HindsightInventory.refresh` is single-flight, memoizes for 60s unless forced, uses one 10s `AbortSignal` for a probe, stops further per-bank calls after `network`, `timeout`, `server`, or `rate-limit` errors, and returns the previous report on probe rejection. A truncated bank listing leaves unlisted banks `present: null` until a stats call settles them. Gauges are emitted only for a successful report and banks with `present === true`.
- HTIL switches are true only for exact `on` after trimming and lowercasing. `htil-bus-run.ts` exits 2 for bad usage or missing `SUBSTRATE_PG_URL`/`GREPTIME_URL`, runs migrations before dispatch, tracks emit failures separately from emitted records, and exits 1 if any emit failed.
- `foldHuddle` ignores malformed opened notes, selects the newest valid opened note, counts distinct turn numbers, derives state through `createPhaseNode` transitions, and treats an unrecognized held reason as `deadline`. `huddleDue` applies only to `active` huddles. `HuddleRunner` serializes work per `graphId`, returns 503 when notes cannot be read or a required note is not stored, 404 for a non-current huddle, 403 for non-participants or forbidden guest/closer combinations, and 409 for open, held, or already-closed conflicts. `say` writes its turn note before posting; `close` reuses an existing closing event when present and converts `remember` failures to `"failed"`.
- `writePeriod` verifies a period before appending events and then its period row. `exportRecallDay` throws for a day that has not ended and writes nothing if any 5,000-row page query fails. `chainParity` rejects a non-identifier database or invalid day and returns `null` when any count is not a safe integer. `restoreDrill` rebuilds manifests only from `grain === "day"` rows, records duplicate periods as failures, verifies each period from bucket blobs, compares event digests, and its synthetic object store throws on write.
- `tableSpec` throws for any table outside `ARCHIVE_TABLES`. `coerceRow` requires exactly the exported columns in order, rejects null keys, and enforces per-type checks including safe integers, finite floats, bigint string shape, and microsecond UTC timestamps for `timestamptz`. Withheld columns are excluded from exported columns.
- `IndexArchiveWatch.read` memoizes successful and failed reads for 60s, shares one in-flight refresh, tries at most five newest manifest candidates, rejects manifests over 4 MiB, checks data-file presence using names from `ARCHIVE_TABLE_NAMES` with manifest-listed sizes, and on directory failure records only the error code in the reason. `peekCreatedAt` retains the newest archive time seen across later failed reads.
- `archiveIndex` validates page size 1..5000 and directory gates before creating output, sweeps only stale manifest-less snapshot directories containing known archive files, enforces deadline and byte limits, requires each row to pass `coerceRow`, checks cursor advancement and row counts, renames data files before the manifest, and on failure removes the manifest, partial files, and snapshot directory. `verifyIndexArchive` reports mismatches rather than throwing for findings and rebuilds paths from the spec rather than manifest file names. `restoreIndexArchive` verifies before touching the target, requires every scratch table to be empty, loads tables in `ARCHIVE_TABLES` order inside one restore transaction, and throws `RestoreMismatch` when counts or digests differ. `normalizePgUrl` returns `null` for non-Postgres URLs or URLs whose query contains `host`, `hostaddr`, `port`, `dbname`, or `service`; `refusedScratchUrl` refuses when production is unset/unreadable or when canonical host, port, and database match.

## Connections

- `packages/mcp-server/src/hindsight-inventory.ts` depends on `bankConfig`, `bankStats`, and `listBanks` from `packages/mcp-server/src/planes/hindsight.ts` and on timer/deadline helpers from `packages/mcp-server/src/recall-snapshot.ts`. `packages/mcp-server/src/htil-bus-run.ts` depends on `loadConfig`, `GreptimeClient`, `Substrate`, and the HTIL bus types. `packages/mcp-server/src/huddle-run.ts` depends on the fold/state helpers in `packages/mcp-server/src/huddle.ts`, which depends on `createPhaseNode` from `@​continuum/kernel`; `huddle-run.ts` also uses `isGuestSurface` from `packages/mcp-server/src/types.ts`.
- `packages/mcp-server/src/iceberg-lakehouse-open.ts` composes `S3BlobStore`, archive stores, fabric settings, and the Iceberg REST catalog. `packages/mcp-server/src/iceberg-lakehouse.ts` depends on ClickHouse, Databend, Iceberg format/schema modules, period verification, and recall telemetry constants.
- `packages/mcp-server/src/index-archive-watch.ts` depends on `ARCHIVE_TABLE_NAMES`; `packages/mcp-server/src/index-archive.ts` depends on the spec module, `IndexStore` snapshot/restore seams, ledger-archive refusal helpers, and `redact`.

## Review notes

- Check any change to bank caps, name sanitization, memo/single-flight state, halting error kinds, or `present: null` handling, since these determine label cardinality and whether absence is reported as drift. Check guest/participant/closer branches in `HuddleRunner` against state transitions in `foldHuddle`, especially replacement of an active huddle and re-closing by the original closer.
- Check `ARCHIVE_TABLES` changes together with `schemaHash`, withheld columns/placeholders, foreign-key load order, and `coerceRow` strictness; a spec/migration mismatch changes archive compatibility. Check manifest-last publication, cleanup on failure, snapshot-name parsing, and restore URL canonicalization before accepting changes. Check lakehouse write ordering so verification still precedes appends and the period row remains last.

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
