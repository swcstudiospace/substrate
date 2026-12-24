# Backup inventory (Phase 96 U1 — per-store restorable state)

Wave 1, no hostname, no production access. Nothing below was measured
against live production; every number is either a bound read in code or a
clearly labeled historical observation. No live-token handling: env names
only, never values. Timing slots marked `TO-FILL` belong to the Wave 1 U2
drill (`docs/backup-drill-timings.md`, orchestrator merges).

Sources are `file:line` in this checkout. This file is the only new file;
all archive runners are read-only inputs, untouched.

## Stores

### 1. Timescale index PG (prod `substrate` DB)

Logical path **EXISTS**: `substrate index archive | verify-archive | restore`
(`packages/cli/src/index-archive.ts`, runner
`packages/mcp-server/src/index-run.ts`, spec
`packages/mcp-server/src/index-archive-spec.ts`, runbook
`docs/runbooks/index-archive.md`).

- Covers exactly 13 tables: `graph_index`, `graph_nodes`, `graph_edges`,
  `graph_steps`, `graph_bindings`, `memory_entries`, `memory_writes`,
  `memory_quarantine` (body/subject withheld), `memory_reviews`
  (body/subject withheld), `context_matrix_entries`, `corpus_documents`,
  `memory_banks`, `memory_bank_edges`. Withheld columns
  restore as `[withheld by index-archive]` / NULL — parked text is
  **not recoverable** from an archive by design.
- Restore is scratch-only and refuses the configured production URL in every
  `inet_aton` spelling (`packages/mcp-server/src/index-archive.ts`,
  `refusedScratchUrl`); failed restores roll back, leaving scratch empty.
- Health/SLO/report-only wiring exists (`/healthz.jobs.index`,
  `substrate.index.archive.age_seconds`, staged `infra/vps/substrate-index-archive.{service,timer}`
  daily 03:45 UTC — staged, not installed; operator mounts/prunes).
- Size: code bound `DEFAULT_ARCHIVE_MAX_BYTES` 1 GiB against a 500 MB
  production volume; page default 500 / max 5000 rows; deadline default 900 s.
  Historical only: runbook notes "45 live rows" (lease-bloat section);
  Oct 2026 cutover `pg_dump -Fc` was 317 KB (`.planning/STATE.md`).
- Timing: archive duration `TO-FILL`; verify duration `TO-FILL`;
  restore duration `TO-FILL`.
- **GAP (native authority):** `live_session_bindings` (incl. tombstones),
  historical `steering_sessions`, `planning_steering_audit`, `skills_registry`
  and all other non-listed tables are excluded. Runbook §"Live-session
  authority" requires an operator-owned **PostgreSQL-native backup with
  retained WAL/PITR** covering all authority records — no CLI certifies it,
  and the logical archive must never be pointed at live serving.
- Superseded predecessor (read-only, do not extend): the stale ad-hoc local
  `pg_dump` (96-CONTEXT: "documented read-only, replaced not extended").

### 2. GreptimeDB ledger plane (`agent_events`, `event_ingest`, anchor receipts)

Logical path **PARTIAL**: `substrate ledger archive | verify-archive`
(`packages/cli/src/ledger.ts`, runner
`packages/mcp-server/src/ledger-run.ts`, `ledger-archive.ts`) writes one
closed UTC day as NDJSON + manifest + anchor receipts to
`SUBSTRATE_LEDGER_ARCHIVE_DIR` (dedicated-mount guard, disk floor 5 GB,
`--until` defaults to yesterday). Offline `verify-archive` recomputes hashes,
chain links and hourly RFC 6962 roots; partial ingest hours reported, not
mismatched.
- **GAP: no ledger restore path exists** (CLI grammar is
  `coverage|archive|verify-archive` only). The archive is verify-only
  evidence today; it is what must exist *before* `SUBSTRATE_LEDGER_TTL` is
  switched on (`docs/greptime-ledger.md` retention), because TTL expiry
  removes the ability to recompute a root. Any restore story (replay into a
  scratch Greptime vs. verify-only retention) is Wave 2+ design work, not
  claimed here.
- Size: `DEFAULT_PAGE_SIZE` 500 rows/page. Historical only: Phase 94 H2 ran
  2101 seeded events; Timescale pooled p95 196 ms vs Greptime 282 ms.
- Timing: per-day archive duration `TO-FILL`; verify duration `TO-FILL`.

### 3. Collector state dirs (`SUBSTRATE_STATE_DIR`, default `/var/lib/substrate`)

**GAP: no archive runner — plain file copy only.** Files (all owner-only
0600 in a 0700 dir):

| File | Bound / note |
| --- | --- |
| `event-spool.jsonl` | Bounded (`DEFAULT_SPOOL_MAX` 5000 lines, `DEFAULT_SPOOL_MAX_BYTES` 8 MiB, TTL 48 h, 12 attempts); replay re-sends with the same idempotency key + `ts`, server dedupes (`packages/collectors/src/spool.ts`, `emit.ts`) |
| `refused-emits.jsonl` (+ rotated `.1`) | Permanent (4xx) refusals journal; diagnostic |
| `herdr-offsets.json`, `claude-offsets.json`, `grok-offsets.json` | Resume cursors read by `collectors:status` (`status.ts`); grok/herdr honor `SUBSTRATE_COLLECTOR_STATE` single-file override |
| `substrate-reanchor.lock` | Liveness lock — never back up (see exclusions) |

Backup method: copy the directory while collectors are quiesced (or accept a
torn last spool line — the reader ignores it and the next append starts on a
fresh line). Restore = copy back + replay; anything already stored answers
`deduplicated`. Loss window without backup: at most the spool caps above.
- Size: ≤ ~8 MiB spool + small JSONs per host (bounds, not measurements).
- Timing: copy duration `TO-FILL` (trivially `cp -a` scale).

### 4. Session checkpoints

Path **EXISTS for restore; backup is git mechanics**:

- Local checkpoints ARE the git refs `refs/substrate/checkpoints/<scope>/<id>`
  plus metadata trailers, sequenced under `<git dir>/substrate-checkpoint.lock`
  (`packages/cli/src/session/checkpoint.ts`); server notes
  (`session.checkpoint` ledger events) ride inside the ledger archive once
  emitted, with write-ahead pending records (`pending.ts`) for the gap.
- Restore path exists: `substrate session rollback|recover` with pre-restore
  checkpoint, drift plan and transcript port (`packages/cli/src/session/rollback.ts`,
  `packages/mcp-server/src/session-rollback.ts`).
- **GAP (narrow):** no runner copies the refs off-box; a plain `git clone`
  does not carry `refs/substrate/*` — backup means an explicit refspec
  (`git fetch origin '+refs/substrate/*:refs/substrate/*'`) or a filesystem
  copy of the git dir. Ledger notes for checkpoints are covered by store 2.
- Size: one pinned tree per checkpoint; count per worktree `TO-FILL` by
  operator (`git for-each-ref | wc -l` scale, not run here).
- Timing: n/a (no export step); rollback drill timing belongs to U2 only for
  the index path.

### 5. Corpus / docs plane / LightRAG state (Phase 94 standby)

Phase 94 verdict (`.planning/milestones/v1.11-phases/94-SUMMARY.md`): **Stage 1
EXECUTED 2026-11-29 ~19:23 UTC — `docker stop substrate-prod-lightrag`
(exit 0, ~12 s stop; restart serves ~30 s).** Recall fails open; observation
window one milestone; rollback is `docker start substrate-prod-lightrag`.
Stage 2 (Greptime demote) is pending its historical-rows data story — Greptime
stays live (see store 2). Per 96-CONTEXT: Wave 1 treats this as standby state
only; no LightRAG backup/restore work.

- LightRAG state location depends on server settings (runbook
  `docs/runbooks/lightrag-storage-topology.md`): recommended Postgres-only
  (`PGKVStorage`/`PGDocStatusStorage`/`PGVectorStorage`/`PGTableGraphStorage`)
  on a dedicated Postgres service; upstream default is file-based
  (`JsonKVStorage`, `JsonDocStatusStorage`, `NetworkXStorage`,
  `NanoVectorDBStorage`) — lost on redeploy without a volume.
- Existing snapshot tool, **not a backup**: `docs-archive.ts` (SOTA-02)
  checksums dataset/document inventory + ingest state + baseline citations for
  migration gating; **page bytes are not archived** (re-read from git at the
  recorded commit). `SUBSTRATE_LIGHTRAG_ARCHIVE_DIR` only feeds `docs-migrate
  --archive` gating.
- **GAP:** no scheduled backup of the LightRAG store (PG service or volume);
  standby today = stopped container with data retained on its volume
  (operator to confirm volume retention in Wave 2). Corpus re-ingest from
  `$XDG_STATE_HOME/substrate/corpus-mirrors` / `SUBSTRATE_CORPUS_ROOTS`
  (`docs/runbooks/corpus-ingest.md`) is the rebuild path, not a restore.
- Hindsight banks (remote 0.9.1 api/worker/control-plane) hold no local
  restorable state; the only local piece is the optional retain outbox file
  `SUBSTRATE_RETAIN_OUTBOX_PATH` (default memory-only, max 10000 entries,
  `retain-outbox.ts` / `outbox-file.ts`) — copy with the state dir if set,
  else nothing to back up.
- Size/timing: `TO-FILL` by operator only after the destination host is named
  (HITL gate); no local measurement possible or attempted.

### 6. Caches and derived state (no backup — by design, see exclusions)

Dragonfly (read-through cache; restart drops it, `cache.ts`), TEI
(stateless embedding service; re-pull image/model), `emb` embed cache class
(`SUBSTRATE_EMBED_CACHE`, TTL default 1 week — recomputable), `/healthz`
memoised archive reads (60 s), HNSW/vector indexes inside LightRAG/Hindsight
(rebuilt by re-ingest).

## Explicit DO-NOT-BACKUP list

| Path / class | Reason |
| --- | --- |
| Dragonfly contents / dump files | Ephemeral cache by owner decision (`docs/data-planes.md`, `cache.ts` header: nothing survives a restart); re-warms itself |
| TEI model data / embeddings served | Stateless; re-pulled from the image/registry, never operator state |
| `emb` embed-cache entries | Recomputable from source text; TTL'd (default 604800 s) |
| `*.lock` (`substrate-reanchor.lock`, `substrate-checkpoint.lock`, spool `O_EXCL` locks) | Liveness, not state; restoring a stale lock blocks the next run until stolen/expired |
| `*.part` files, unfinished `index-<stamp>/` dirs without `manifest.json` | By definition incomplete; the next archive run sweeps them (`STALE_SNAPSHOT_MS` 1 h) |
| `refused-emits.jsonl.1` (rotated) | Superseded diagnostic journal; live `refused-emits.jsonl` suffices for triage |
| `node_modules/`, build output, `releases/` trees | Rebuilt deterministically from git + `bun install`; never state |
| Collector/hook logs, `/tmp/*`, compaction temps (`event-spool.*.tmp`) | Observability scratch; no restore consumer |
| The stale ad-hoc local `pg_dump` | Superseded by the verified archive path; kept read-only as history, not extended |
| Plaintext `substrate.env` / API keys / keypairs in any backup | Owner-held custody (96-CONTEXT); backups carry them only inside Wave 2 owner-encrypted blobs, never plaintext, never in-repo |

## Baseline method (honest)

No production host is named until the Wave 2 HITL gate, so no live sizes or
durations were taken in U1. Above, "bounds" are constants read in code
(archive caps, spool caps, outbox max) and "historical" numbers carry their
provenance inline (runbook row counts, Oct 2026 dump size, Phase 94 eval
figures). Live baselines (archive/verify/restore wall-clock, byte sizes per
store, per-day ledger growth, checkpoint ref counts) are `TO-FILL` slots for
the supervised Wave 2 drill — the D-D3 lesson (drill must RUN, per
96-CONTEXT) forbids filling them from armchair estimates. U2 owns the local
scratch timings in `docs/backup-drill-timings.md`.
