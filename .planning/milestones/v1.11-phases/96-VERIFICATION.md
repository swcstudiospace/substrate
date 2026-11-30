# Phase 96 VERIFICATION — Backup and a tested restore

Branch `gsd/v1-11-96-backup` (stacked on 95). Commit 8c39668 (+1387).

## What shipped

- `docs/backup-inventory.md`: per-store restorable state with honest GAPs (Greptime: no restore path, verify-only; collector state dirs: plain copy, no runner; checkpoint refspec mechanics; LightRAG: no scheduled backup in standby; caches: no backup by design; DO-NOT-BACKUP table).
- `scripts/local-backup-drill.ts` + test: archive→seal→verify→sabotage→prod-refusal→restore→smoke, green twice on throwaway PG; fixture-key AES-256-GCM; owner-key plug-in documented.
- `scripts/offbox-backup.ts` + test: nightly job (archive→tar→seal via `$SUBSTRATE_BACKUP_KEY_FILE`→scp→sha256→7+4 prune delete-oldest-first); staged service+timer disabled-by-default.
- `docs/runbooks/backup-restore.md`: destination, custody, per-store restore, owner enable checklist, drill evidence, TO-FILL slots.

## Verification

- `tsc --noEmit`: clean. New tests: 13/13. `docs-lint`: 23/23.
- Real off-box drill vs 187.77.130.10 (reachable+authed, host key pinned, nothing blindly accepted): 12 steps green, 5.2s; remote drill blob removed, dir verified empty 0700; scratch wiped.
- Retention bug found by the suite (same-day dupes resurrected by weekly scan) and fixed in source (dedupe to newest-per-day first); foreign names stay kept-never-deleted.
- Probe auth used existing owner-side key; no key material created, handled, or stored; no passwords attempted.

## Integrity notes

- One corrective redispatch (my tsc catch) + one retention fix (suite catch): both verified line-by-line, not trusted on report.
- Schedule stays DISABLED until owner completes the enable checklist (key file path, fingerprint confirm, first supervised nightly observed).
- D-D3 lesson honored: the drill RAN (twice local + once off-box), not just written.
