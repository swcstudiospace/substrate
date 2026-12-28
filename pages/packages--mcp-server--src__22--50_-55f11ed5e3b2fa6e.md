<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/50)","sourcesHash":"5b0f164881ef97c8080c9a6e5fb2d1c90880148056a884e39b136cee50b8f052","sourceSha":"a8918ef7bdc15c9877e98e843889f508f05c2a76","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (22/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This section defines the Postgres index schema, maps its rows to substrate types, and exports, verifies, and restores index archives.

## Interface

`packages/mcp-server/src/index-migrations.ts` exports `MigrationStep`, `MigrationOptIn`, `MigrationOptIns`, `MIGRATION_STEPS` (versions 1–73), `FIRST_REVERSIBLE_VERSION` (33), `applicableMigrationSteps(optIns)`, and `migrationStatements(sql)`.

`packages/mcp-server/src/index-row-mappers.ts` exports pure converters `isoOrNull`, `toNode`, `toLinearNodeMatch`, `toFileProvenance`, `leaseSnapshot`, `optional`, `timestamp`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, and `toMemoryEntry`, plus types `LinearNodeMatch`, `FileProvenanceClass`, and `FileProvenance`.

`packages/mcp-server/src/index-archive.ts` exports constants including `INDEX_ARCHIVE_VERSION`, `MANIFEST_FILE`, `PRIVATE_FILE_MODE`, `PRIVATE_DIR_MODE`, page/time/byte defaults, and `STALE_SNAPSHOT_MS`; digest types `SetDigest` and `TableDigests`; errors `ArchiveRefused`, `IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, and `IndexUsageError`; and functions `snapshotName`, `completeSnapshots`, `assertArchiveDir`, `sweepStaleSnapshots`, `archiveIndex`, `resolveSnapshotDir`, `verifyIndexArchive`, `formatIndexVerifyReport`, `formatIndexManifest`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `restoreIndexArchive`, `formatRestoreResults`, `indexArchiveNote`, `pendingIndexNoteFile`, `pendingIndexNotes`, `readPendingIndexNote`, `recordIndexArchiveNote`, `retryPendingIndexNotes`, and `parseIndexArgs`. Within the shown code, `restoreIndexArchive` calls `verifyIndexArchive` and `resolveSnapshotDir`; `archiveIndex` calls `assertArchiveDir` and `sweepStaleSnapshots`.

## Contracts

`archiveIndex` validates page size as 1..5000, checks directory, mount, and free-space gates before creation, creates mode `0700` directories and mode `0600` files, writes each table to `<​table>.ndjson.part`, and renames data files then `manifest.json` last. It checks deadlines, total bytes, per-table expected counts, cursor advancement, and `coerceRow` shape; on failure it removes the manifest, data and `.part` files, and the snapshot directory without replacing the original error.

`verifyIndexArchive` returns an `IndexVerifyReport` rather than throwing for mismatches. It validates manifest version and `schemaHash()`, table names, file names built from specs rather than manifest paths, columns and withheld lists, file existence, byte size, SHA-256, line count, exact exported JSON form, and recomputed row and `entry_hash` digests.

`restoreIndexArchive` refuses an unverified archive before calling `migrate()`. Inside one restore transaction it refuses non-empty tables, inserts in chunks of 1000, reads back in pages of 500, compares counts and digests, and throws `RestoreMismatch` on disagreement.

`normalizePgUrl` accepts only `postgres:`/`postgresql:` URLs, rejects query keys `host`, `hostaddr`, `port`, `dbname`, and `service`, canonicalizes loopback spellings, applies port 5432, and falls back from empty database path to username. `refusedScratchUrl` refuses unset/unreadable production URLs, unreadable scratch URLs, and scratch targets equal in host, port, and database.

Migrations from version 33 in `MIGRATION_STEPS` carry `phase` and `down`; `applicableMigrationSteps` omits a step whose `optIn` is falsy. `migrationStatements` splits on `;` outside single-quoted literals and `$tag$...$tag$` bodies.

Row mappers omit empty optional fields, convert `Date` values to ISO strings, coerce `lease_epoch` and `version` with `Number` (version defaulting to 1), map unknown `actor` to `agent`, and map unknown or absent provenance class to `legacy`.

## Connections

`packages/mcp-server/src/index-archive.ts` depends on `node:fs`, `node:path`, `zod`, `./index-archive-spec.ts`, `./index-store.ts` types, `./ledger-archive.ts`, `./redact.ts`, and `./types.ts`. `packages/mcp-server/src/index-row-mappers.ts` depends on types from `./context-matrix-gate.ts`, `./lease.ts`, `./skills/registry.ts`, and `./types.ts`, plus `needsReverification` from `./memory-policy.ts`. `packages/mcp-server/src/index-migrations.ts` has no imports in the shown source.

## Review notes

Check migration changes for contiguous, unrenumbered versions; `down`/`phase` presence from version 33; opt-in gating; and `transactional: false` handling for concurrent index steps. Check archive changes against `ARCHIVE_TABLES`, exported/withheld columns, manifest version, digest inputs, cleanup ordering, and private file modes. Check URL changes against alternate loopback, IPv4, IPv6, percent-encoding, and query-redirection spellings. Check mapper changes against Postgres driver representations such as `Date` objects and string BIGINTs.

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
