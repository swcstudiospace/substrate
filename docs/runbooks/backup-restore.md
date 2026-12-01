# Backup & restore runbook (off-box, encrypted)

Wave 2 real-drill branch (2a): the SSH probe reached the box and
authenticated, so the nightly job below is wired and the drill RAN
(per-step evidence at the bottom). No live key material was handled:
the drill sealed with an ephemeral in-memory key; the owner key path
was never read.

## Destination

- Host: `root@187.77.130.10:22` (owner HITL 2026-11-30).
- Remote dir: `/srv/backups/substrate` (chosen by Wave 2; created
  `2026-11-30`, mode `0700`, owner `root`; the owner corrects it if wrong).
- Transport: batch-mode SSH/SCP only (`BatchMode=yes`,
  `StrictHostKeyChecking=yes` — the host key is pinned via known_hosts,
  never bypassed). A `BatchMode=yes` probe returned `PROBE_OK` / host
  `vps` on 2026-11-30.
- Host key fingerprints (for the owner's known_hosts check):
  - `SHA256:aj6Y1KRuKX7tR8DIGJzNiYK5T7yag/zo/hR5Im36gik` (ED25519)
  - `SHA256:d43nWvSW+QlR1/PBJEacVkhgq41sSk+nnnRgNz4pEOs` (RSA)
  - `SHA256:2MaVBtxzHnj5EBrfQmbdLVHnKjB0L1EtkwvrAH6KaOc` (ECDSA)

## Key custody

The AES-256-GCM key is owner-held. The job reads it once at runtime from
the file named by `$SUBSTRATE_BACKUP_KEY_FILE` (exactly 32 raw bytes).
Failures name the env var/path only, never key bytes. This repo, the
units, and the logs never hold the key. Never-touch paths:
`~/.ssh`, `/etc/substrate`.

## Nightly job (`scripts/offbox-backup.ts`)

`run` archives the index (read-only reuse of `index archive`), tars the
snapshot, seals it (`nonce|body|tag`, byte-compatible with the local-drill
envelope), `scp`s `index-<stamp>Z.tar.gz.enc` to the remote dir, checks
the remote `sha256sum` against local (mismatch = not backed up, local
work dir kept), then prunes the remote dir to retention and cleans up.

- `bun scripts/offbox-backup.ts run` — the timer entry point.
  Refuses when `SUBSTRATE_PG_URL` or `$SUBSTRATE_BACKUP_KEY_FILE`
  is unset, the key file is unreadable, or it is not 32 bytes.
- `bun scripts/offbox-backup.ts print-units` — emits the staged units.
- Retention: 7 daily (newest blob per UTC day, last 7 days) + 4 weekly
  (newest blob per ISO week, up to 4 older weeks); anything else is
  deleted **oldest first**. Foreign filenames are never deleted.
- Schedule: staged text only (`OFFBOX_SERVICE_TEXT`,
  `OFFBOX_TIMER_TEXT`: daily 04:15 UTC, after the 03:45 index archive).
  Installed **disabled**; the owner enables explicitly (checklist below).

## Restore, per store

Per-store sources: `docs/backup-inventory.md`. Local scratch timings:
`docs/backup-drill-timings.md` (full index cycle green 2x: 8507/5198 ms).

### 1. Index (Timescale `substrate` DB) — full restore path exists

1. Fetch: `scp root@187.77.130.10:/srv/backups/substrate/<blob> .`
   and confirm `sha256sum` (record it; mismatch = stop).
2. Unseal + untar on a scratch host (owner key via
   `$SUBSTRATE_BACKUP_KEY_FILE`; the `unsealFile` inverse of the nightly
   seal — see the drill steps below for the exact call order).
3. `verify-archive` the snapshot dir (must be ok before any restore).
4. `restore --scratch` into a fresh scratch database — the runner
   refuses the production URL in every spelling; the drill proved the
   refusal fires before any connection and never leaks the password.
5. Smoke: every restored table count equals its manifest count and the
   known row reads back.

### 2. Ledger (GreptimeDB) — verify-only, no restore path

The off-box blob carries the index archive only. Ledger archives
(`SUBSTRATE_LEDGER_ARCHIVE_DIR`, NDJSON + manifest + anchor receipts)
are verify-only evidence; replay-into-scratch is Wave 2+ design work
(inventory §2). Keep the ledger archive running (03:30) before the
off-box ship (04:15) so coverage windows line up; do NOT switch on
`SUBSTRATE_LEDGER_TTL` until a restore story exists.

### 3. Collector state dirs — plain file copy

Quiesce collectors, copy `SUBSTRATE_STATE_DIR` (spool ≤8 MiB + offsets +
`refused-emits.jsonl`; never `*.lock`), restore = copy back + replay
(server dedupes by idempotency key). Loss window without backup: the
spool caps. Copy duration: `TO-FILL` (trivially `cp -a` scale).

### 4. Session checkpoints — git refspec, not clone

Local checkpoints are `refs/substrate/checkpoints/*`; a plain clone
does not carry them. Back up with
`git fetch origin '+refs/substrate/*:refs/substrate/*'` or a filesystem
copy of the git dir. Restore: `session rollback|recover` (pre-restore
checkpoint, drift plan, transcript port). Ledger notes ride the ledger
archive (store 2).

### 5. Corpus / LightRAG — standby, rebuild by re-ingest

No backup scheduled (inventory §5): standby is the stopped container
with data retained on its volume. Rebuild path is corpus re-ingest from
`$XDG_STATE_HOME/substrate/corpus-mirrors` / `SUBSTRATE_CORPUS_ROOTS`,
not a restore. `SUBSTRATE_RETAIN_OUTBOX_PATH`, if set, rides with the
state-dir copy (store 3); else nothing to back up.

## Owner setup checklist (explicit enable)
+
+Nothing here enables itself. The units in `infra/vps/` are inert files
+until the owner runs this checklist: installed but disabled, they never
+start and no timer fires until `systemctl enable` says so.
+
+1. Key file (PROPOSED DEFAULT, pending owner confirm): place exactly
+   32 raw random bytes at `/etc/substrate/backup.key`, root-only:
+   `head -c 32 /dev/urandom > /etc/substrate/backup.key &&
+   chmod 600 /etc/substrate/backup.key && chown root:root
+   /etc/substrate/backup.key`. The owner confirms the path at install;
+   until then `/etc/substrate/backup.key` is a proposal, not a fact.
+   Never commit, print, or log the key. The job reads it once at
+   runtime via `$SUBSTRATE_BACKUP_KEY_FILE`; failures name the env
+   var/path only, never key bytes.
+2. Confirm the remote dir `/srv/backups/substrate` exists (`0700`,
+   created 2026-11-30) and correct it if wrong.
+3. Confirm the `187.77.130.10` host-key fingerprints against the list
+   above (`ssh-keygen -F` / known_hosts) before the first connect.
+   Never bypass with `StrictHostKeyChecking=no`.
+4. Install the units to `/etc/systemd/system` (nightly
+   `substrate-offbox-backup.service` + `.timer` mirror
+   `OFFBOX_SERVICE_TEXT` / `OFFBOX_TIMER_TEXT` byte-for-byte; monthly
+   `substrate-offline-restore-drill.service` + `.timer` is separate):
+   add the owner drop-ins with `SUBSTRATE_BACKUP_KEY_FILE`
+   (proposed default `/etc/substrate/backup.key`) and
+   `SUBSTRATE_PG_URL`, then `systemctl daemon-reload`.
+5. Explicit enable (nothing else does this):
+   `systemctl enable --now substrate-offbox-backup.timer` and,
+   for the monthly drill,
+   `systemctl enable --now substrate-offline-restore-drill.timer`.
+6. Watch the first supervised run in the journal; confirm the blob
+   `index-<stamp>Z.tar.gz.enc` lands and the remote `sha256sum`
+   matches local. The nightly ships at 04:15 UTC; the drill runs
+   `OnCalendar=monthly` (`Persistent=true`) and its failure is
+   advisory only — it never blocks the nightly backup.
+7. Rollback: `systemctl disable --now substrate-offbox-backup.timer
+   substrate-offline-restore-drill.timer`. Disabling the timers
+   returns the units to inert files; remove the installed units and
+   `daemon-reload` to fully unwind.

## Real-drill evidence (2026-11-30, branch 2a, GREEN)

Probe verbatim: `PROBE_OK` + `vps` + `root`,
`ssh -o BatchMode=yes -o ConnectTimeout=10 -o PasswordAuthentication=no
-o KbdInteractiveAuthentication=no -o StrictHostKeyChecking=yes -p 22
root@187.77.130.10` exit 0. Host-key state: already pinned in
known_hosts (`ssh-keygen -F` hit); keyscan offers match it — nothing was
blindly accepted, no key created, no password attempted.

Cycle (throwaway PG 127.0.0.1:55435, one seeded fact `p96offbox1`,
ephemeral in-memory drill key, blob `DRILL-<stamp>.tar.gz.enc`,
removed afterwards — host dir verified empty, `0700`):

| step | ms | evidence |
| --- | --- | --- |
| prepare/pg-cluster | 1326 | throwaway cluster 127.0.0.1:55435 trust auth |
| seed/source-db | 720 | db=drill_src_offbox fact=p96offbox1 |
| archive/index | 33 | existing `archiveIndex` path, read-only import |
| seal/ephemeral-drill-key | 12 | AES-256-GCM, key in-memory only, seal leaves no plaintext |
| push/host-mkdir | 400 | `root@187.77.130.10:/srv/backups/substrate` mode=700 |
| push/scp-blob | 397 | local sha256=`661bd3cb1eea98c8…` |
| push/remote-sha256-match | 369 | remote==local `661bd3cb…` |
| fetch/scp-back | 408 | retrieved bytes identical to pushed bytes |
| restore/unseal-untar-verify | 30 | unseal reproduces tarball, `verify-archive` ok |
| sabotage/staging-copy-fails-verify | 15 | one `memory_entries` row dropped → verify !ok |
| restore/scratch-and-smoke | 615 | `readMemoryText(p96offbox1)===p96offbox1` |
| cleanup/remote-blob-removed | 886 | drill blob gone, remote dir empty |
| TOTAL (12 steps) | 5211 | REAL drill GREEN |

Timing slots still `TO-FILL`: per-day ledger archive/verify, state-dir
copy, checkpoint refspec fetch, and the first production-size nightly
run (drill snapshot held one fact row; production volume bound is
500 MB / 1 GiB cap per inventory §1).
