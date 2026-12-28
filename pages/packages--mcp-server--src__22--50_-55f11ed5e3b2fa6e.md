<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/50)","sourcesHash":"2f6a8c9d19131e10025038a54512359b732772cda07762c18fe9e8611f68a9ff","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (22/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides the Postgres index archive, offline verification and scratch-restore tooling, the ordered boot-migration catalogue, and pure mappers from database rows to substrate types.

## Interface

- `packages/mcp-server/src/index-archive.ts` exports `archiveIndex`, `verifyIndexArchive`, `restoreIndexArchive`, and `parseIndexArgs`, plus supporting types (`IndexArchiveManifest`, `TableManifest`, `IndexArchiveOptions`, `RestoreTarget`, `RestoreTableResult`, `PgTarget`, `IndexCommand`), errors (`ArchiveRefused`, `IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, `IndexUsageError`), constants (`INDEX_ARCHIVE_VERSION`, `MANIFEST_FILE`, `PRIVATE_FILE_MODE`, `PRIVATE_DIR_MODE`, page/time/byte limits), digest helpers (`SetDigest`, `TableDigests`, `LineTally`), snapshot helpers (`snapshotName`, `completeSnapshots`, `resolveSnapshotDir`, `sweepStaleSnapshots`, `assertArchiveDir`), formatters (`formatIndexVerifyReport`, `formatIndexManifest`, `formatRestoreResults`), URL helpers (`normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`), and ledger-note helpers (`indexArchiveNote`, `pendingIndexNotes`, `readPendingIndexNote`, `recordIndexArchiveNote`, `retryPendingIndexNotes`).
- `packages/mcp-server/src/index-migrations.ts` exports `MIGRATION_STEPS` (versions 1–74), `MigrationStep`, `MigrationOptIn`, `MigrationOptIns`, `FIRST_REVERSIBLE_VERSION`, `applicableMigrationSteps`, and `migrationStatements`.
- `packages/mcp-server/src/index-row-mappers.ts` exports `isoOrNull`, `instantOf`, `optional`, `timestamp`, `toNode`, `toLinearNodeMatch`, `toFileProvenance`, `leaseSnapshot`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, and `toMemoryEntry`.

Within the shown code, `restoreIndexArchive` calls `verifyIndexArchive`; `archiveIndex` calls `assertArchiveDir` and `sweepStaleSnapshots`; the note-retry path calls `pendingIndexNotes` and `readPendingIndexNote`. External callers are not shown.

## Contracts

- `archiveIndex` validates page size (1 to `MAX_ARCHIVE_PAGE_ROWS_CLI`) and runs `assertArchiveDir` before creating the snapshot directory. It writes each table to a `.part` file, commits data files by rename, and writes `manifest.json` last by rename. On any failure it removes the manifest, data and `.part` files, and the snapshot directory, suppressing cleanup errors. It enforces a deadline, a total byte bound, cursor advancement, per-table row count equality with the snapshot count, and `coerceRow` acceptance for every row. Exported files and directories are chmodded to `0o600`/`0o700`.
- `verifyIndexArchive` does not throw for archive findings; it returns `IndexVerifyReport` with `ok` derived from `mismatches`. It checks manifest parse/version/schema hash, table/column/withheld lists against the spec, file presence/size/SHA-256, exact NDJSON line form, line counts, and recomputed row and `entry_hash` digests. File paths are built from the spec table name, not from the manifest.
- `restoreIndexArchive` refuses with `RestoreRefused` when offline verification fails, when any scratch table is non-empty, or when a line fails `coerceRow`; it loads in chunks of 1000 inside `withRestoreTransaction` and throws `RestoreMismatch` inside that transaction when counts or digests differ. `refusedScratchUrl` returns a refusal string when the production URL is unset/unparseable, the scratch URL is unparseable, or normalized host/port/database match production.
- `normalizePgUrl` returns `null` for non-`postgres:`/`postgresql:` URLs, invalid ports, empty database, and URLs with `host`, `hostaddr`, `port`, `dbname`, or `service` query keys.
- `sweepStaleSnapshots` only removes manifest-less `index-<​stamp>` directories older than the age floor whose entries are exclusively known archive files; anything else is left.
- In `packages/mcp-server/src/index-migrations.ts`, `applicableMigrationSteps` filters out steps whose `optIn` is not enabled, preserving version order. `migrationStatements` splits on `;` only outside single-quoted literals and dollar-quoted bodies.
- In `packages/mcp-server/src/index-row-mappers.ts`, mappers coerce `Date`/string timestamps to ISO or `null`, `lease_epoch` and version fields to `Number`, absent/empty optionals to `undefined`, unknown provenance classes to `"legacy"`, and non-`"human"` actors to `"agent"`.

## Connections

- `packages/mcp-server/src/index-archive.ts` depends on `index-archive-spec.ts` (`ARCHIVE_TABLES`, `coerceRow`, `exportedColumns`, `rowKey`, `schemaHash`), `ledger-archive.ts` (refusal, disk and marker helpers), `redact.ts`, `index-store.ts` types, `types.ts`, `zod`, `node:fs`, `node:path`, and `Bun.CryptoHasher`.
- `packages/mcp-server/src/index-migrations.ts` depends only on `TOOL_RECEIPTS_TABLE_SQL` from `dataplane/receipts-migration.ts`.
- `packages/mcp-server/src/index-row-mappers.ts` depends on types from `context-matrix-gate.ts`, `lease.ts`, `skills/registry.ts`, and `types.ts`, plus `needsReverification` from `memory-policy.ts`.

## Review notes

- Check any new table or column against both `MIGRATION_STEPS` and the archive spec's exported/withheld columns; the archive refuses rows carrying columns outside the spec.
- Check migration edits for version contiguity, `optIn` gating, `phase`/`down` presence from version 33 onward, and `transactional: false`/`recoverInvalidIndex` handling for concurrent index builds; several step SQL texts are described in-source as digest-pinned.
- Check URL-normalization changes for alternate loopback/IPv4/IPv6 spellings and query-string redirects, since scratch-restore safety rests on `normalizePgUrl` equality.
- Check mapper changes for silent defaulting (`legacy`, `agent`, version `1`, empty `entry_hash`) that could mask malformed rows.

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
