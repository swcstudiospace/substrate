<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/51)","sourcesHash":"95d390f0da8233a0d4f3c92e43b979e4ee56dc3f5b95ee6fc5ed0319082b0c75","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (23/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the Postgres index schema, maps its rows into substrate types, and exports, verifies, and restores verified archives of that index.

## Interface

`packages/mcp-server/src/index-migrations.ts` exports `MigrationStep`, `MigrationOptIn`, `MigrationOptIns`, `FIRST_REVERSIBLE_VERSION` (`33`), the ordered `MIGRATION_STEPS` array (versions 1–82), `applicableMigrationSteps(optIns)`, and `migrationStatements(sql)`. Its header names `IndexStore.migrate()` in `index-store.ts` as the runner.

`packages/mcp-server/src/index-row-mappers.ts` exports pure row converters with no queries: `isoOrNull`, `instantOf`, `optional`, `timestamp`, `toNode`, `toLinearNodeMatch` (with type `LinearNodeMatch`), `leaseSnapshot`, `toFileProvenance` (with `FileProvenance` and `FileProvenanceClass`), `toQueueRow`, `toSkillRow`, `toContextCandidate`, and `toMemoryEntry`.

`packages/mcp-server/src/index-archive.ts` exports constants (`INDEX_ARCHIVE_VERSION`, `MANIFEST_FILE`, `PRIVATE_FILE_MODE` `0o600`, `PRIVATE_DIR_MODE` `0o700`, page, deadline, and byte defaults, `STALE_SNAPSHOT_MS`, `TALLY_EXAMPLES`), error classes (`IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, `IndexUsageError`, re-exported `ArchiveRefused`), digest classes (`SetDigest`, `TableDigests`, `LineTally`), manifest and report types, `snapshotName`, `completeSnapshots`, `resolveSnapshotDir`, `assertArchiveDir`, `sweepStaleSnapshots`, `archiveIndex(source, options)`, `verifyIndexArchive(dir)`, `formatIndexVerifyReport`, `formatIndexManifest`, `INDEX_MISMATCH_KINDS` and `INDEX_MISMATCH_SENTENCE`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `restoreIndexArchive(target, options)`, `formatRestoreResults`, `indexArchiveNote`, pending-note helpers (`pendingIndexNoteFile`, `pendingIndexNotes`, `readPendingIndexNote`, `recordIndexArchiveNote`, `retryPendingIndexNotes`), and the CLI grammar `parseIndexArgs` with `INDEX_ARCHIVE_USAGE` and `IndexCommand`. `archiveIndex` consumes the `IndexArchiveSource.withExportSnapshot` seam; `restoreIndexArchive` consumes `RestoreTarget.migrate()` and `withRestoreTransaction`.

## Contracts

In `packages/mcp-server/src/index-archive.ts`, `archiveIndex` validates page size (1 to `MAX_ARCHIVE_PAGE_ROWS_CLI`) and runs `assertArchiveDir` path, mount, and free-space gates before creating anything. It exports each table in `ARCHIVE_TABLES` in keyset pages, rejects any row where `coerceRow` fails, a non-advancing cursor, a row count differing from `reader.count`, deadline expiry, or exceeding `maxBytes`. Data is appended to `.part` files; files are renamed into place and `manifest.json` is renamed last. On any failure it removes the manifest, every `.part` and renamed data file, and the snapshot directory. `sweepStaleSnapshots` only removes manifest-less `index-<​stamp>` directories older than the threshold whose entries are exclusively known archive files.

`verifyIndexArchive` returns an `IndexVerifyReport` rather than throwing on findings: it checks manifest parseability and version, `schemaHash()` equality, table and column/withheld lists against the spec, file existence, size, SHA-256, exact re-serialisation of each parsed line, line counts, and recomputed row and `entry_hash` `SetDigest` values. Paths are built from the spec, not from manifest file names. `ndjsonLines` streams in 1 MiB reads and flags lines over 16 MiB, blank handling, and missing final newline through tallies holding at most three example line numbers.

`restoreIndexArchive` runs `verifyIndexArchive` first and throws `RestoreRefused` before touching the target on any mismatch. Inside one transaction it refuses any non-empty table, inserts in 1,000-row chunks, reads back in 500-row pages, and throws `RestoreMismatch` when counts or digests differ. `refusedScratchUrl` refuses an unset or unparsable production URL, an unparsable scratch URL, and a scratch target whose canonicalised host, port, and database equal production; `normalizePgUrl` rejects non-`postgres:`/`postgresql:` URLs and query keys `host`, `hostaddr`, `port`, `dbname`, `service`, canonicalises loopback spellings including IPv4 `inet_aton` forms and IPv6 mapped forms, and defaults the port to 5432.

In `packages/mcp-server/src/index-migrations.ts`, `applicableMigrationSteps` omits steps whose `optIn` is set and false in the supplied map. `migrationStatements` splits on `;` outside single-quoted literals and `$tag$…$tag$` bodies. Steps from version 33 onward in the array carry `down` and `phase`; step 48 carries `transactional: false` and `recoverInvalidIndex`; step 73 is the sole `phase: "contract"` step shown and raises before dropping `causal_recall_items` or `retrieval_evals` when either holds rows.

In `packages/mcp-server/src/index-row-mappers.ts`, `toNode` converts timestamp fields via `isoOrNull` and `lease_epoch` via `Number(... ?? 0)`; `leaseSnapshot` does the same for `epoch`. `optional` maps null, undefined, and empty string to `undefined`. `toFileProvenance` maps any `prov_class` outside `verified`/`legacy`/`drifted` to `legacy`, falls back from `ingested_at` to `updated_at`, and truncates a finite non-negative `manifest_seq`. `toMemoryEntry` defaults `version` to 1, maps `actor` to `human` only when the row value is exactly `"human"`, and derives `needs_reverification` from `needsReverification(reverify_after, now)`.

## Connections

`packages/mcp-server/src/index-archive.ts` depends on `ARCHIVE_TABLES`, `coerceRow`, `exportedColumns`, `rowKey`, and `schemaHash` from `index-archive-spec.ts`; on `ArchiveRefused`, `dfRunner`, `existingAncestor`, `freeKbOf`, `MarkerNoteSchema`, `realish`, `refusedMount`, and `refusedOutDir` from `ledger-archive.ts`; on `redact` from `redact.ts`; on `IndexSnapshotReader` and `IndexRestoreTx` types from `index-store.ts`; on `EventInput` from `types.ts`; and on `node:fs`, `node:path`, `zod`, and `Bun.CryptoHasher`.

`packages/mcp-server/src/index-migrations.ts` imports SQL constants from `dataplane/engine/migration.ts`, `dataplane/receipts-migration.ts`, `dataplane/live-facts-migration.ts`, and `dataplane/features/swarm/migration.ts` for steps 74, 75, 77, and 82.

`packages/mcp-server/src/index-row-mappers.ts` imports types from `context-matrix-gate.ts`, `lease.ts`, `skills/registry.ts`, and `types.ts`, and `needsReverification` from `memory-policy.ts`.

## Review notes

Check that any new archived table or column is reflected in `ARCHIVE_TABLES`, `exportedColumns`, `withheld`, and `schemaHash`, since verify compares all of them against the running code. Check that manifest publication stays last and that failure paths still remove the manifest before data files. Check `normalizePgUrl` and `canonicalHost` against new URL spellings before changing restore gating, and keep credentials out of `describePgUrl` output and mismatch details.

Check that migration changes append new versions without renumbering existing ones, that steps at or above `FIRST_REVERSIBLE_VERSION` carry `down` and `phase`, and that opt-in steps remain excluded from `applicableMigrationSteps` while their opt-in is off. Check `migrationStatements` against any new SQL containing semicolons inside literals or dollar-quoted bodies.

Check mapper changes against driver-returned `Date` objects and BIGINT-as-string values, and confirm optional fields stay omitted rather than serialised as empty strings.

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

- `packages/mcp-server/src/index-archive.ts`
- `packages/mcp-server/src/index-migrations.ts`
- `packages/mcp-server/src/index-row-mappers.ts`
