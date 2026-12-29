<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/50)","sourcesHash":"57ee6b5df1e994c28dcafbf682c057d6f7155e18544afc44ee25b0763b963017","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (22/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides the Postgres index schema migrations, row-to-domain mappers, and the verified NDJSON archive export, offline verification, scratch restore, and ledger-note machinery for the MCP server index.

## Interface

`packages/mcp-server/src/index-archive.ts` exports constants `INDEX_ARCHIVE_VERSION`, `MANIFEST_FILE`, `PRIVATE_FILE_MODE`, `PRIVATE_DIR_MODE`, `DEFAULT_ARCHIVE_PAGE_ROWS`, `MAX_ARCHIVE_PAGE_ROWS_CLI`, `DEFAULT_ARCHIVE_MAX_SECONDS`, `DEFAULT_ARCHIVE_MAX_BYTES`, `INDEX_ROOTFS_ENV`, and `STALE_SNAPSHOT_MS`; digest classes `SetDigest` and `TableDigests`; errors `ArchiveRefused` (re-exported), `IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, and `IndexUsageError`; functions `snapshotName`, `completeSnapshots`, `assertArchiveDir`, `sweepStaleSnapshots`, `archiveIndex`, `resolveSnapshotDir`, `verifyIndexArchive`, `formatIndexVerifyReport`, `formatIndexManifest`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `restoreIndexArchive`, `formatRestoreResults`, `indexArchiveNote`, `pendingIndexNoteFile`, `pendingIndexNotes`, `readPendingIndexNote`, `recordIndexArchiveNote`, `retryPendingIndexNotes`, and `parseIndexArgs`; and types including `TableManifest`, `IndexArchiveManifest`, `IndexArchiveSource`, `IndexArchiveOptions`, `IndexVerifyReport`, `PgTarget`, `RestoreTarget`, `RestoreTableResult`, `PendingIndexNote`, and `IndexCommand`. Within the shown source, `restoreIndexArchive` calls `verifyIndexArchive` and `resolveSnapshotDir`; no other external callers are shown.

`packages/mcp-server/src/index-migrations.ts` exports `MigrationStep`, `FIRST_REVERSIBLE_VERSION` (33), `MigrationOptIn`, `MigrationOptIns`, `MIGRATION_STEPS` (versions 1–78), `applicableMigrationSteps`, and `migrationStatements`.

`packages/mcp-server/src/index-row-mappers.ts` exports `isoOrNull`, `toNode`, `toLinearNodeMatch`, `instantOf`, `toFileProvenance`, `leaseSnapshot`, `optional`, `timestamp`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, and `toMemoryEntry`, plus provenance types.

## Contracts

In `packages/mcp-server/src/index-archive.ts`, `archiveIndex` validates page size, runs `assertArchiveDir` before creating anything, writes each table to a `.part` file, commits data files before renaming `manifest.json` into place last, and on any error removes the manifest first, then discards parts and the snapshot directory. It fails with `IndexArchiveFailed` on deadline, byte bound, cursor non-advance, row-count mismatch with the snapshot count, or a row rejected by `coerceRow`. `SetDigest` is order-independent (count, sum, and xor of SHA-256 prefixes mod 2^64). `verifyIndexArchive` returns an `IndexVerifyReport` of mismatches rather than throwing on findings, checking manifest version and `schemaHash()`, per-table size, SHA-256, line count, exact re-serialised row form, and row and `entry_hash` digests; file paths are built from the spec, not the manifest. `restoreIndexArchive` refuses via `RestoreRefused` when verification fails, the scratch target is not empty, or a line does not coerce; it throws `RestoreMismatch` inside the restore transaction when counts or digests differ. `refusedScratchUrl` refuses unset or unparsable production URLs, unparsable scratch URLs, and URLs whose canonical host, port, and database equal production. Pending-note markers are written before emit and cleared only after a stored outcome; failures increment `attempts` without failing the archive.

In `packages/mcp-server/src/index-migrations.ts`, `applicableMigrationSteps` filters out steps whose `optIn` is set and false in the given opt-ins, preserving version order. `migrationStatements` splits on `;` only outside single-quoted literals and `$tag$…$tag$` bodies.

In `packages/mcp-server/src/index-row-mappers.ts`, `toNode` converts timestamps via `isoOrNull` and `lease_epoch` via `Number(… ?? 0)`. `toFileProvenance` maps any `prov_class` outside `verified`/`legacy`/`drifted` to `legacy`. `toMemoryEntry` defaults `actor` to `agent` unless `human`, `version` to 1, and derives `needs_reverification` from `needsReverification`.

## Connections

`packages/mcp-server/src/index-archive.ts` depends on `node:fs`, `node:path`, `zod`, `Bun.CryptoHasher`, types from `packages/mcp-server/src/index-store.ts`, the spec (`ARCHIVE_TABLES`, `coerceRow`, `exportedColumns`, `rowKey`, `schemaHash`) from `packages/mcp-server/src/index-archive-spec.ts`, helpers from `packages/mcp-server/src/ledger-archive.ts`, `redact` from `packages/mcp-server/src/redact.ts`, and `EventInput` from `packages/mcp-server/src/types.ts`.

`packages/mcp-server/src/index-migrations.ts` imports SQL constants from `packages/mcp-server/src/dataplane/engine/migration.ts`, `packages/mcp-server/src/dataplane/receipts-migration.ts`, and `packages/mcp-server/src/dataplane/features/swarm/migration.ts`.

`packages/mcp-server/src/index-row-mappers.ts` imports types from `packages/mcp-server/src/context-matrix-gate.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/skills/registry.ts`, and `packages/mcp-server/src/types.ts`, and `needsReverification` from `packages/mcp-server/src/memory-policy.ts`.

## Review notes

Check that any new archived table or column is reflected in the archive spec, manifest, verify, and restore paths together, and that `coerceRow` rejection still blocks rows outside the spec. Check migration additions for contiguous, non-renumbered versions, `down` and `phase` on steps at or after `FIRST_REVERSIBLE_VERSION`, correct `optIn` gating, and `transactional: false` with `recoverInvalidIndex` where concurrent index builds are used. Check `normalizePgUrl` and `canonicalHost` changes against alternate loopback spellings and query-string redirect keys, since restore safety rests on that comparison. Check changes to `ndjsonLines` for the `MAX_LINE_BYTES` bound, unterminated-line handling, and bounded-memory tallies. Check mapper changes for silent defaulting (`legacy` class, `agent` actor, version 1) masking stored values, and for `optional` dropping empty strings that callers may treat as set.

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
