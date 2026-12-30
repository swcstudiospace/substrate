<!-- openwiki:v1 {"module":"packages/mcp-server/src (23/52)","sourcesHash":"95d390f0da8233a0d4f3c92e43b979e4ee56dc3f5b95ee6fc5ed0319082b0c75","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/index-archive.ts","packages/mcp-server/src/index-migrations.ts","packages/mcp-server/src/index-row-mappers.ts"]} -->
# packages/mcp-server/src (23/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines the Postgres index archive, verification and scratch-restore tooling, the ordered boot migrations for the index schema, and pure mappers from database rows to substrate types.

## Interface

- In `packages/mcp-server/src/index-archive.ts`: `archiveIndex(source, options)` exports whitelisted tables through `IndexArchiveSource.withExportSnapshot`; `verifyIndexArchive(dir)` and `resolveSnapshotDir(dir)` check a snapshot from files alone; `restoreIndexArchive(target, {dir})` loads into a `RestoreTarget` via `migrate()` and `withRestoreTransaction`. Also exported: `SetDigest`, `TableDigests`, `LineTally`, `snapshotName`, `completeSnapshots`, `sweepStaleSnapshots`, `assertArchiveDir`, `normalizePgUrl`, `describePgUrl`, `refusedScratchUrl`, `indexArchiveNote`, `readPendingIndexNote`, `recordIndexArchiveNote`, `retryPendingIndexNotes`, `pendingIndexNotes`, `pendingIndexNoteFile`, `parseIndexArgs`, formatters `formatIndexVerifyReport`, `formatIndexManifest`, `formatRestoreResults`, error classes `ArchiveRefused`, `IndexArchiveFailed`, `RestoreRefused`, `RestoreMismatch`, `IndexUsageError`, and constants including `INDEX_ARCHIVE_VERSION`, `MANIFEST_FILE`, `PRIVATE_FILE_MODE` (`0o600`), `PRIVATE_DIR_MODE` (`0o700`), `DEFAULT_ARCHIVE_PAGE_ROWS`, `MAX_ARCHIVE_PAGE_ROWS_CLI`, `STALE_SNAPSHOT_MS`, `INDEX_MISMATCH_KINDS`, `INDEX_MISMATCH_SENTENCE`, `INDEX_ARCHIVE_USAGE`.
- In `packages/mcp-server/src/index-migrations.ts`: `MIGRATION_STEPS` (versions 1–82), `MigrationStep`, `MigrationOptIn`, `MigrationOptIns`, `FIRST_REVERSIBLE_VERSION` (33), `applicableMigrationSteps(optIns)`, and `migrationStatements(sql)`.
- In `packages/mcp-server/src/index-row-mappers.ts`: `isoOrNull`, `instantOf`, `optional`, `timestamp`, `toNode`, `toLinearNodeMatch`, `leaseSnapshot`, `toFileProvenance`, `toQueueRow`, `toSkillRow`, `toContextCandidate`, `toMemoryEntry`, plus types `LinearNodeMatch`, `FileProvenance`, `FileProvenanceClass`.

## Contracts

- `archiveIndex` rejects a page size outside 1..5000 and runs `assertArchiveDir` path, mount, and free-space gates before creating anything. Rows are checked with `coerceRow` against the table spec, cursor advance and per-table row counts against the snapshot count are verified, and deadline or byte-limit excess raises `IndexArchiveFailed`. Data files are written as `.part`, renamed before `manifest.json`; on failure the manifest, parts, and snapshot directory are removed best-effort. `sweepStaleSnapshots` only removes manifest-less `index-<​stamp>` directories older than the threshold containing only known archive filenames.
- `verifyIndexArchive` returns a report instead of throwing on findings, recording mismatches of kind `missing-file`, `size`, `hash`, `rowcount`, `parse`, `schema`, or `manifest`; it checks manifest version and `schemaHash()`, table/column/withheld lists, file size and SHA-256, exact re-serialisation of each row, line counts, and row and `entry_hash` set digests. Paths are built from the spec, not from manifest file names.
- `restoreIndexArchive` refuses with `RestoreRefused` when verification fails, when a scratch table is non-empty, or when a line fails to coerce; count or digest differences raise `RestoreMismatch` inside the transaction callback. `refusedScratchUrl` refuses when the production URL is unset or unparseable, when either URL is not a plain `postgres:`/`postgresql:` URL without redirecting query keys, or when canonical host, port and database match production; `normalizePgUrl` canonicalises loopback spellings, brackets, case, trailing dots, IPv4/IPv6 forms, default port 5432, and percent-decoded database names.
- Pending-note markers are written before emit and removed only after a stored outcome; emit failures are returned as outcomes with incremented `attempts`, not thrown from `recordIndexArchiveNote`.
- `parseIndexArgs` throws `IndexUsageError` for unknown subcommands, unknown flags, missing or empty `--out`/`--scratch`/directory values, extra positionals, and out-of-range `--page-size`.
- `applicableMigrationSteps` excludes steps whose `optIn` is falsy in the supplied map; `migrationStatements` splits on `;` only outside single-quoted literals and `$tag$…$tag$` bodies.
- Mappers coerce `lease_epoch` and skill `version` with `Number`, convert `Date` values to ISO strings (invalid dates become `null` via `isoOrNull`/`instantOf`), default `version` to 1 and `entry_hash` to `""`, treat only exact `"human"` as a human actor, omit undefined optional fields, and map any `prov_class` outside `verified`/`legacy`/`drifted` to `"legacy"`.

## Connections

- `packages/mcp-server/src/index-archive.ts` depends on `ARCHIVE_TABLES`, `coerceRow`, `exportedColumns`, `rowKey`, `schemaHash` from `packages/mcp-server/src/index-archive-spec.ts`; reader/transaction types from `packages/mcp-server/src/index-store.ts`; `ArchiveRefused`, mount/free-space helpers and `MarkerNoteSchema` from `packages/mcp-server/src/ledger-archive.ts`; `redact` from `packages/mcp-server/src/redact.ts`; `EventInput` from `packages/mcp-server/src/types.ts`; and `zod` plus Node `fs`/`path`.
- `packages/mcp-server/src/index-migrations.ts` imports table SQL from `packages/mcp-server/src/dataplane/engine/migration.ts`, `packages/mcp-server/src/dataplane/receipts-migration.ts`, `packages/mcp-server/src/dataplane/live-facts-migration.ts`, and `packages/mcp-server/src/dataplane/features/swarm/migration.ts`.
- `packages/mcp-server/src/index-row-mappers.ts` imports types from `packages/mcp-server/src/context-matrix-gate.ts`, `packages/mcp-server/src/lease.ts`, `packages/mcp-server/src/skills/registry.ts`, `packages/mcp-server/src/types.ts`, and `needsReverification` from `packages/mcp-server/src/memory-policy.ts`.

## Review notes

- Adding or renaming an archived table or column: check `ARCHIVE_TABLES`, withheld columns, manifest `columns`/`withheld`, and digest behaviour together, since verify compares all of them against the running code.
- Changing a migration: do not renumber existing versions; steps from 33 onward carry `down` and `phase` in the data; check `optIn` gating, `transactional: false` handling, and `recoverInvalidIndex` for concurrent index builds.
- Changing `migrationStatements`: test semicolons inside quoted literals and dollar-quoted bodies.
- Changing URL canonicalisation: test loopback aliases (`127.1`, `0x7f.0.0.1`, `::ffff:127.0.0.1`), credential-free error messages, and query-string refusal.
- Changing a mapper: check numeric-string coercion, invalid-date handling, omitted-vs-empty optional fields, and the `legacy` fallback for unknown provenance classes.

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
