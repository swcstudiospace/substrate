<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/51)","sourcesHash":"b5c84f6991cd5a0130c4a320a04f3c4d774d11c5011d3c99e1cf5b7d1285be7b","sourceSha":"f08d6acf3d689eec58253644c50ab724690e9178","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (23/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides Postgres index archiving, verification and scratch-restore, the index's ordered boot DDL, and pure conversion of index rows into substrate types.

## Interface

`packages/mcp-server/src/index-archive.ts` exports constants `INDEX_ARCHIVE_VERSION` (`1`), `MANIFEST_FILE`, `PRIVATE_FILE_MODE` (`0o600`), `PRIVATE_DIR_MODE` (`0o700`), `DEFAULT_ARCHIVE_PAGE_ROWS`, `MAX_ARCHIVE_PAGE_ROWS_CLI`, `DEFAULT_ARCHIVE_MAX_SECONDS`, `DEFAULT_ARCHIVE_MAX_BYTES`, `STALE_SNAPSHOT_MS`, and `INDEX_ROOTFS_ENV`. It exports `SetDigest`, `TableDigests`, `TableManifest`, `IndexArchiveManifest`, `snapshotName`, `completeSnapshots`, `assertArchiveDir`, `sweepStaleSnapshots`, `archiveIndex`, `resolveSnapshotDir`, `verifyIndexArchive`, `INDEX_MISMATCH_KINDS`, `IndexVerifyMismatch`, `IndexVerifyReport`, `INDEX_MISMATCH_SENTENCE`, `formatIndexVerifyReport`, and `formatIndexManifest`. For restore it exports `RestoreRefused`, `PgTarget`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `RestoreTarget`, `RestoreTableResult`, `RestoreMismatch`, `restoreIndexArchive`, and `formatRestoreResults`. For ledger notes it exports `indexArchiveNote`, `PendingIndexNote`, `pendingIndexNoteFile`, `pendingIndexNotes`, `readPendingIndexNote`, `IndexNoteOutcome`, `recordIndexArchiveNote`, and `retryPendingIndexNotes`. Its CLI surface is `IndexUsageError`, `IndexCommand`, `INDEX_ARCHIVE_USAGE`, and `parseIndexArgs`. Internally, `restoreIndexArchive` calls `verifyIndexArchive` and `resolveSnapshotDir`; `recordIndexArchiveNote` calls `indexArchiveNote`, `readPendingIndexNote`, and its marker helpers; no external caller is shown in the given source.

`packages/mcp-server/src/index-migrations.ts` exports `MigrationStep`, `FIRST_REVERSIBLE_VERSION` (`33`), `MigrationOptIn`, `MigrationOptIns`, `MIGRATION_STEPS`, `applicableMigrationSteps`, and `migrationStatements`.

`packages/mcp-server/src/index-row-mappers.ts` exports `isoOrNull`, `toNode`, `LinearNodeMatch`, `toLinearNodeMatch`, `FileProvenanceClass`, `FileProvenance`, `instantOf`, `toFileProvenance`, `leaseSnapshot`, `optional`, `timestamp`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, and `toMemoryEntry`.

## Contracts

In `packages/mcp-server/src/index-archive.ts`, `archiveIndex` checks page-size bounds and calls `assertArchiveDir` before creating output. It writes each table to a `.part` file, checks each row with `coerceRow`, advances by `rowKey`, rejects a non-advancing cursor, compares exported rows to `reader.count`, enforces deadline and byte limits via `IndexArchiveFailed`, commits `.part` files, then renames the manifest part last. On error it removes the manifest, data and part files, and the snapshot directory with failures suppressed by `quietly`. `sweepStaleSnapshots` only removes directories matching the snapshot pattern, older than the given age, without `manifest.json`, and containing only known archive filenames. `verifyIndexArchive` returns mismatches rather than throwing for missing files, manifest parse or version failure, schema-hash or column differences, size, hash, row-count and parse differences; paths are built from the table spec, not from manifest file names. `restoreIndexArchive` refuses when verification fails, parses the manifest, requires every scratch table to be empty, inserts rows in chunks of 1000, then compares counts and `SetDigest` values and throws `RestoreMismatch` inside the restore transaction on any difference. `normalizePgUrl` returns `null` for non-Postgres protocols, invalid ports or empty database, and for query keys `host`, `hostaddr`, `port`, `dbname`, or `service`; `refusedScratchUrl` refuses when the production URL is unset or unreadable, when the scratch URL is unreadable, or when canonical host, port and database match. `recordIndexArchiveNote` writes the pending marker before calling `emit`, clears it only when the outcome is stored, otherwise rewrites it with incremented `attempts` and `lastError`; send and marker errors are returned in the outcome rather than thrown.

In `packages/mcp-server/src/index-migrations.ts`, `applicableMigrationSteps` filters out steps whose `optIn` is not enabled, preserving array order. `migrationStatements` splits on semicolons outside single-quoted literals and dollar-quoted bodies, trims statements, and drops empty ones. From version 33 onward the shown steps carry `phase` and `down`; step 48 sets `transactional: false` and `recoverInvalidIndex`.

In `packages/mcp-server/src/index-row-mappers.ts`, `isoOrNull` and `instantOf` return `null` for absent or invalid dates. `toNode` coerces `lease_epoch` with `Number(... ?? 0)`. `toFileProvenance` treats any `prov_class` other than `verified`, `legacy`, or `drifted` as `legacy`, truncates non-negative finite `manifest_seq`, and falls back from `ingested_at` to `updated_at`. `toMemoryEntry` maps `actor` to `human` only when the row value is exactly `human`, otherwise `agent`; defaults `version` to `1` and `entry_hash` to `""`; and derives `needs_reverification` by calling `needsReverification`.

## Connections

`packages/mcp-server/src/index-archive.ts` depends on Node `fs` and `path`, `zod`, `Bun.CryptoHasher`, table specs and row helpers from `packages/mcp-server/src/index-archive-spec.ts`, refusal and disk helpers from `packages/mcp-server/src/ledger-archive.ts`, `redact` from `packages/mcp-server/src/redact.ts`, `EventInput` from `packages/mcp-server/src/types.ts`, and transaction/reader types from `packages/mcp-server/src/index-store.ts`. `packages/mcp-server/src/index-migrations.ts` imports SQL constants from `packages/mcp-server/src/dataplane/engine/migration.ts`, `packages/mcp-server/src/dataplane/receipts-migration.ts`, and `packages/mcp-server/src/dataplane/features/swarm/migration.ts`. `packages/mcp-server/src/index-row-mappers.ts` imports types and helpers from `packages/mcp-server/src/context-matrix-gate.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/skills/registry.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

When `packages/mcp-server/src/index-archive.ts` changes, check manifest-last publication, cleanup on every failure path, file and directory modes, stale-sweep eligibility, page cursor advancement, and that verify and restore recompute digests from the same serialized row form. Check `canonicalHost`, `ipv4Value`, and `ipv6Groups` against new URL spellings, and check marker write/clear ordering in the note functions. When `packages/mcp-server/src/index-migrations.ts` changes, check version ordering and contiguity in the shown list, `down` and `phase` on steps from 33 onward, opt-in filtering, and that `migrationStatements` keeps dollar-quoted blocks whole for non-transactional steps. When `packages/mcp-server/src/index-row-mappers.ts` changes, check null/invalid date handling, numeric coercions, omitted-versus-present optional fields, and the `legacy` fallback in `toFileProvenance`.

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
