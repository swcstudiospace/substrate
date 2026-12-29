<!-- openwiki:v1 {"module":"packages/mcp-server/src (22/50)","sourcesHash":"b5c84f6991cd5a0130c4a320a04f3c4d774d11c5011d3c99e1cf5b7d1285be7b","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (22/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the Postgres index schema, maps its rows to domain types, and exports, verifies, and restores a complete index archive.

## Interface

- `packages/mcp-server/src/index-migrations.ts` exports `MIGRATION_STEPS` (versions 1–81), `MigrationStep`, `FIRST_REVERSIBLE_VERSION` (`33`), `MigrationOptIn`/`MigrationOptIns`, `applicableMigrationSteps(optIns)`, and `migrationStatements(sql)`.
- `packages/mcp-server/src/index-row-mappers.ts` exports pure converters `toNode`, `toLinearNodeMatch`, `toFileProvenance`, `leaseSnapshot`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, `toMemoryEntry`, plus helpers `isoOrNull`, `instantOf`, `optional`, and `timestamp`; it runs no queries.
- `packages/mcp-server/src/index-archive.ts` exports `archiveIndex(source, options)`, `verifyIndexArchive(dir)`, `restoreIndexArchive(target, {dir})`, `assertArchiveDir`, `sweepStaleSnapshots`, `completeSnapshots`, `resolveSnapshotDir`, `snapshotName`, URL helpers `normalizePgUrl`/`describePgUrl`/`refusedScratchUrl`, digest classes `SetDigest`/`TableDigests`, formatters `formatIndexVerifyReport`/`formatIndexManifest`/`formatRestoreResults`, note functions `indexArchiveNote`/`recordIndexArchiveNote`/`retryPendingIndexNotes`/`pendingIndexNotes`/`readPendingIndexNote`, `parseIndexArgs`/`INDEX_ARCHIVE_USAGE`, manifest types, and error classes `IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, `IndexUsageError`, re-exported `ArchiveRefused`.

## Contracts

- `archiveIndex` in `packages/mcp-server/src/index-archive.ts` rejects page sizes outside 1–`MAX_ARCHIVE_PAGE_ROWS_CLI` (5000) with `ArchiveRefused`, then applies `refusedOutDir`, the mount gate (with `SUBSTRATE_LEDGER_ARCHIVE_ALLOW_ROOTFS` rewritten to `SUBSTRATE_INDEX_ARCHIVE_ALLOW_ROOTFS`), and the free-space floor before creating anything. Inside `withExportSnapshot`, each table in `ARCHIVE_TABLES` is paged by `rowKey`; a row failing `coerceRow`, a non-advancing cursor, a count differing from `reader.count`, exceeding the deadline (`withDeadline`/loop check) or `maxBytes` (default 1 GiB, 900 s) throws `IndexArchiveFailed`. Data files are written as `.part`, `chmod`ded `PRIVATE_FILE_MODE` (0o600; dirs 0o700), renamed, and `manifest.json` is renamed last; on any error the manifest, parts, and snapshot directory are removed best-effort. `sweepStaleSnapshots` deletes only manifest-less `index-<​stamp>` directories older than the given age containing only whitelisted filenames.
- `verifyIndexArchive` returns an `IndexVerifyReport` of `IndexVerifyMismatch` values (kinds in `INDEX_MISMATCH_KINDS`) instead of throwing on findings: it checks manifest version `INDEX_ARCHIVE_VERSION` (1), `schemaHash()`, table/column/withheld lists against the spec, per-file size and SHA-256, exact re-serialisation of each `coerceRow`-parsed line, line counts, and `SetDigest` row/`entry_hash` digests. Lines over 16 MiB are yielded as `null` and tallied, with at most `TALLY_EXAMPLES` (3) example line numbers kept.
- `restoreIndexArchive` verifies first and throws `RestoreRefused` before touching the target if verification fails; after `migrate()` it refuses any non-empty table, loads NDJSON in 1000-row chunks inside `withRestoreTransaction`, re-reads via keyset pages, and throws `RestoreMismatch` inside the transaction if counts or digests differ. `normalizePgUrl` returns `null` for non-`postgres:`/`postgresql:` URLs, URLs with `host`/`hostaddr`/`port`/`dbname`/`service` query keys, bad ports, or empty database; `refusedScratchUrl` refuses unset/unreadable production URLs and any scratch target whose canonical host (all `127.0.0.0/8`, `0.0.0.0`, `::1`, IPv4-mapped and `inet_aton` spellings collapse to `loopback`), port, and database equal production's.
- In `packages/mcp-server/src/index-migrations.ts`, `applicableMigrationSteps` omits steps whose `optIn` is unset/false in the given map; `migrationStatements` splits on `;` only outside single-quoted literals and `$tag$…$tag$` bodies.
- In `packages/mcp-server/src/index-row-mappers.ts`, `toNode`/`leaseSnapshot` coerce `lease_epoch` with `Number(... ?? 0)` and timestamps via `isoOrNull`; `toMemoryEntry` defaults `version` to 1, maps `actor` to `"human"` only when exactly `"human"`, and derives `needs_reverification` from `needsReverification(reverifyAfter, now)`; `toFileProvenance` falls back to class `"legacy"` for any stored class outside `verified`/`legacy`/`drifted`.

## Connections

- `packages/mcp-server/src/index-archive.ts` depends on `packages/mcp-server/src/index-archive-spec.ts` (`ARCHIVE_TABLES`, `coerceRow`, `exportedColumns`, `rowKey`, `schemaHash`), `packages/mcp-server/src/ledger-archive.ts` (refusal, `df`, mount helpers, `MarkerNoteSchema`), `packages/mcp-server/src/redact.ts`, `packages/mcp-server/src/index-store.ts` types (`IndexSnapshotReader`, `IndexRestoreTx`), `packages/mcp-server/src/types.ts` (`EventInput`), `zod`, `node:fs`/`node:path`, and `Bun.CryptoHasher`.
- `packages/mcp-server/src/index-migrations.ts` imports DDL strings from `packages/mcp-server/src/dataplane/engine/migration.ts`, `packages/mcp-server/src/dataplane/receipts-migration.ts`, and `packages/mcp-server/src/dataplane/features/swarm/migration.ts`.
- `packages/mcp-server/src/index-row-mappers.ts` imports types and `needsReverification` from `packages/mcp-server/src/context-matrix-gate.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/memory-policy.ts`, `packages/mcp-server/src/skills/registry.ts`, and `packages/mcp-server/src/types.ts`.

## Review notes

- Adding or renaming a table or column: check `ARCHIVE_TABLES`/`schemaHash()` coupling, since `verifyIndexArchive` rejects archives whose schema hash, columns, or withheld lists differ from the running code; check withheld columns never reach `coerceRow`-accepted rows.
- Adding a migration: keep versions contiguous and unrenumbered, declare `down`/`phase` at or after version 33, set `optIn`/`transactional`/`recoverInvalidIndex` deliberately, and ensure `migrationStatements` keeps any `do $$…$$` block whole.
- Changing URL canonicalisation: test alternate loopback spellings and query-string redirects, since `refusedScratchUrl` is the only guard shown against restoring into production.
- Changing mappers: test string BIGINTs, `Date` vs string timestamps, empty-string optionals, and pre-step-53 provenance rows, which must keep reading as `legacy`.
- Changing archive I/O: preserve manifest-last publication, 0o600/0o700 modes, the `.part` cleanup order, and the stale-sweep filename whitelist.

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
