# Backup drill timings (local, scratch only)

Measured 2026-12-16T10:24:46.560Z on loopback Postgres (127.0.0.1:55434 (throwaway cluster, trust auth)). Archive path: existing `substrate index archive` path via `archiveIndex` (read-only import).
Source and scratch databases were throwaway names on the scratch server; the prod mount
`/mnt/index-archive` was never read or written. Full cycle ran green twice (D-D3: the drill RUNS).

## Per-step timings (ms)

| step | run 1 | run 2 |
| --- | --- | --- |
| prepare/out-dir | 1 | 1 |
| prepare/source-db | 217 | 218 |
| seed/record-drill-fact | 1053 | 1310 |
| archive | 24 | 52 |
| seal/unseal-fixture-key | 18 | 18 |
| verify | 1 | 2 |
| sabotage/staging-copy | 7 | 5 |
| guard/prod-refusal-proof | 0 | 1 |
| restore/scratch | 1309 | 947 |
| smoke/counts-and-known-query | 18 | 23 |
| restore/scratch-after-loss | 804 | 890 |
| sabotage/scratch-row-loss-and-recovery | 1429 | 1315 |
| total | 4881 | 4782 |

## Restored row counts (run 2)

| table | rows |
| --- | --- |
| graph_index | 0 |
| graph_nodes | 0 |
| graph_edges | 0 |
| graph_steps | 0 |
| graph_bindings | 0 |
| memory_entries | 1 |
| memory_writes | 1 |
| memory_quarantine | 0 |
| memory_reviews | 0 |
| corpus_documents | 0 |
| context_matrix_entries | 0 |

## Proofs

- Prod-URL refusal fires before any connection: restoring into the source database is refused
  (`refusing to restore into localhost:55434/drill_src_rmxpzhasp0: it is the configured production database`), and restoring with no production URL set is refused
  (`SUBSTRATE_PG_URL is not set, so the production database cannot be told from the scratch one; refusing to restore without that comparison`). Refusal messages carry host:port/database only, never the password.
- Sabotage evidence: a staging copy with one `memory_entries` row deleted fails `verify-archive`
  (rowcount/hash mismatch); the pristine snapshot still verifies. A drill row deleted from the
  scratch database reads back null until a second restore brings it back.
- Smoke test: every restored table count equals its manifest count and the known drill row
  (`readMemoryText(tag) === tag`) reads back.

## Encryption (TEST-ONLY fixture key)

- The drill seals a staging copy with AES-256-GCM under `generateFixtureKey()` (in-memory,
  never written to disk, never read from an owner key path). Seal leaves no plaintext behind;
  unseal reproduces byte-identical files and the copy verifies.
- Wave 2 plug-in: pass the owner-held key as the `key` parameter of `sealSnapshot` /
  `unsealSnapshot` on the destination host. The owner names the env/file the key comes from;
  this repo never holds it. Never-touch paths: `~/.ssh`, `/etc/substrate`, `$SUBSTRATE_BACKUP_KEY_FILE`.

Snapshots in these runs: index-20261216T102436Z, index-20261216T102442Z.
