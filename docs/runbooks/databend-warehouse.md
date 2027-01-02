# Runbook: Databend derived warehouse

**Status:** Live container (Phase 107 W1). Databend is a **derived warehouse only** —
the authoritative stores (GreptimeDB ledger, TimescaleDB index, Hindsight,
LightRAG, TEI, Dragonfly) are unchanged by anything in this runbook. Every
warehouse row can be rebuilt from those stores. Fail-open everywhere: if
Databend is down or unconfigured, the substrate answers from the authoritative
planes exactly as before.

**Contract:** database `substrate_warehouse` (ADR
[0016-databend-derived-warehouse](../adr/0016-databend-derived-warehouse.md)).

## 1. Live estate (verified shape)

| Item | Value |
|---|---|
| Image | `datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8` (Databend v1.2.881) |
| HTTP query API | `127.0.0.1:18000` → container `8000` (`POST /v1/query/`) |
| MySQL-compatible | `127.0.0.1:13307` → container `3307` |
| Admin / other | `127.0.0.1:18080` → container `8080` |
| Volume | `databend-data` → `/var/lib/databend` |
| Memory cap | 3 GiB (`--memory=3g`) |
| Binding | loopback only (`127.0.0.1:` on every published port) |

HTTP query shape: `POST {"sql":"SELECT ..."}` answers
`{state:"Succeeded", schema:[{name,type}], data:[[..]], error:null}` with basic
auth (user from `DATABEND_USER`, default `root`; password by env name only —
see §7).

## 2. Spin-up

```bash
docker volume create databend-data
docker run -d --name databend --memory=3g --restart unless-stopped \
  -v databend-data:/var/lib/databend \
  -p 127.0.0.1:18000:8000 \
  -p 127.0.0.1:13307:3307 \
  -p 127.0.0.1:18080:8080 \
  datafuselabs/databend@sha256:847b20b0cfbadaa8dd87fc5c023db1d07042e9be6231dfc8303e75feefd94bf8
```

Start-up waits for the meta-service leader (see section 10). Do not publish any port on
a non-loopback interface; exposure requires a root password first (section 9).

## 3. Verify

```bash
PW=${DATABEND_PASSWORD-}
curl -s -u "root:$PW" -H 'content-type: application/json' \
  -d '{"sql":"SELECT version()"}' \
  http://127.0.0.1:18000/v1/query/
```

Expected: `state` is `Succeeded` and the row names the v1.2.881 build.
Then list the warehouse tables:

```sql
SELECT table_name FROM information_schema.tables
WHERE table_schema = 'substrate_warehouse' ORDER BY table_name;
```

Expected tables (every row carries `content_hash STRING` and
`ingested_at TIMESTAMP`):

| Table | Key columns besides `content_hash`, `ingested_at` |
|---|---|
| `wh_events` | `event_id STRING, ts TIMESTAMP, kind STRING, surface STRING, repo STRING, graph_id STRING, summary STRING, payload STRING` |
| `wh_memory` | `entry_id STRING, subject STRING, body STRING, scope STRING, kind STRING, surface STRING, created_at TIMESTAMP` |
| `wh_graph_nodes` | `graph_id STRING, node_id STRING, title STRING, status STRING, surface STRING, updated_at TIMESTAMP` |
| `wh_resources` | `resource_kind STRING, resource_id STRING, name STRING, body STRING, source_path STRING, updated_at TIMESTAMP` |
| `wh_docs` | `dataset STRING, doc_id STRING, title STRING, body STRING, source_path STRING, commit STRING, updated_at TIMESTAMP` |
| `wh_anchors` | `hour_start TIMESTAMP, merkle_root STRING, tx_ref STRING` |
| `wh_sync_runs` | `run_id STRING, started_at TIMESTAMP, finished_at TIMESTAMP, source STRING, rows_seen BIGINT, rows_written BIGINT, rows_skipped BIGINT, status STRING` (plus the standard `content_hash`, `ingested_at`) |

## 4. Sync (ETL from the authoritative stores)

The sync reads the authoritative stores, redacts first, dedupes by
`content_hash`, and records one `wh_sync_runs` row per run
(`rows_seen` / `rows_written` / `rows_skipped` / `status`). It never writes
back to a source store.

Dry-run first — reads sources, computes hashes and counts, writes nothing:

```bash
substrate warehouse sync --dry-run
```

Run:

```bash
substrate warehouse sync
```

> The CLI names above are the Phase 107 W3 entry points. If W3 lands a
> different command name, this runbook is updated in the same wave — the
> dry-run/run semantics (no writes on dry-run; one `wh_sync_runs` row per
> real run) are the contract, not the spelling.

## 5. Coverage check

```sql
SELECT 'wh_events' AS table_name, count(*) AS rows, max(ingested_at) AS newest_ingested_at FROM substrate_warehouse.wh_events
UNION ALL SELECT 'wh_memory', count(*), max(ingested_at) FROM substrate_warehouse.wh_memory
UNION ALL SELECT 'wh_graph_nodes', count(*), max(ingested_at) FROM substrate_warehouse.wh_graph_nodes
UNION ALL SELECT 'wh_resources', count(*), max(ingested_at) FROM substrate_warehouse.wh_resources
UNION ALL SELECT 'wh_docs', count(*), max(ingested_at) FROM substrate_warehouse.wh_docs
UNION ALL SELECT 'wh_anchors', count(*), max(ingested_at) FROM substrate_warehouse.wh_anchors
UNION ALL SELECT 'wh_sync_runs', count(*), max(ingested_at) FROM substrate_warehouse.wh_sync_runs;
```

A coverage answer of zero rows on a table that has a source is a sync gap,
not a warehouse truth — check the latest `wh_sync_runs.status` and re-run
§4 before trusting the table. The plane-side equivalent is
`DatabendClient.coverage()` / the `warehouse_coverage` MCP tool.

## 6. Backup and restore

The warehouse is derived, so backup is a convenience (fast restore), never
the recovery of record — rebuild (section 7) is. Still back up before any volume
work:

```bash
docker stop databend
docker run --rm -v databend-data:/data:ro -v "$PWD":/backup alpine \
  tar czf /backup/databend-data-$(date +%Y%m%d).tar.gz -C /data .
sha256sum databend-data-*.tar.gz
docker start databend
```

Copy the tarball **off-box** (the volume and its backup on the same disk
protect against nothing). Record the digest with the backup.

Restore:

```bash
docker stop databend
docker run --rm -v databend-data:/data -v "$PWD":/backup alpine \
  sh -c 'rm -rf /data/* && tar xzf /backup/databend-data-DATE.tar.gz -C /data'
docker start databend
```

Verify with section 3 (version probe) and section 5 (coverage counts)
before trusting the restored copy. If the tarball digest does not match
the digest recorded at backup time, do not restore from it: rebuild
from the authoritative stores instead (section 7).

## 7. Rebuild from the authoritative stores

The warehouse is derived, so dropping and re-syncing it loses no truth.
This is the recovery procedure of record; backup/restore is only a shortcut.

```sql
DROP DATABASE IF EXISTS substrate_warehouse;
```

Then re-run the sync (section 4, dry-run first, then the real run) so the
database and tables are recreated from GreptimeDB, the TimescaleDB index,
Hindsight, and LightRAG. Finish with the coverage check (section 5) and
compare counts against the source stores; a table at zero rows with a
non-empty source is a failed sync, not an empty truth. Only the derived
`substrate_warehouse` database may be dropped by this procedure.

## 8. Rollback

Unset `DATABEND_URL` and restart `substrate-mcp`. `databendFromEnv()`
answers null, the plane reports `not-configured`, and every answer falls
back to the authoritative planes. Optionally stop the container
(`docker stop databend`); the volume may stay for a later re-enable.
Zero truth loss: nothing authoritative was ever written to Databend.

## 9. Security and disk guard

Security:

- Every published port binds loopback only (`127.0.0.1:18000`, `127.0.0.1:13307`, `127.0.0.1:18080`). Never publish on a public interface with the empty loopback root password.
- Set a root password before any exposure beyond loopback, and read the password by env-var name (`DATABEND_USER`, default `root`; `DATABEND_PASSWORD`, may be empty on loopback) at the call site. Never log URLs with credentials, tokens, or passwords; errors name the variable, never its value.
- The redactor runs before every sync write; secrets and transcripts never enter the warehouse.

Disk guard:

- Warn at 92% disk full on the volume's filesystem (`df -h`); the warehouse is a second copy of the estate and is the first thing to relieve.
- Prune procedure: list first (`docker volume ls`, `docker system df`), remove only dangling volumes and old backup tarballs, and never prune `databend-data` without a fresh backup (section 6) or a deliberate rebuild (section 7).
- Memory is capped at 3 GiB (`--memory=3g`); do not raise it on this VPS without a capacity decision.

## 10. Troubleshooting

- **Leader wait on first start:** a fresh Databend may spend time electing its meta-service leader before queries succeed. Wait, watch `docker logs databend`, and retry the section 3 version probe until `state` is `Succeeded`; do not recreate the container over a slow first boot.
- **Breaker open:** repeated plane failures open the circuit breaker (`breaker-open` error kind, with a retry-after). The substrate falls back to the authoritative planes while it is open; wait for the half-open probe rather than restarting the server to force it closed.
- **Auth errors:** `DATABEND_PASSWORD` by name only; a wrong or rotated password answers the closed `auth` kind. Fix the env file (0600), restart, and never paste the value into a log, event, or ticket.
- **DLQ / skipped rows:** rows the sync cannot redact, validate, or dedupe safely are counted in `wh_sync_runs.rows_skipped` with `status` naming the run; repair is a re-sync from the authoritative source after the cause is fixed, never a hand-edit inside the warehouse. If skipped rows persist across runs, treat the affected table as a sync gap (section 5), not as truth.

## 11. v1.13 additions (Phase 108: Databend & Anda enhancements)

Phase 108 (ADR [0017](../adr/0017-databend-anda-warehouse-enhancements.md);
plan `.planning/phases/108-databend-anda-enhancements/PLAN.md`; Linear
SPE-47816, waves SPE-47817..SPE-47821) extends the warehouse. Everything in
sections 1-10 still holds; this section adds to it. Column projections below
are **confirm at join** — the code lanes confirm the actual columns/kinds
against the synced sources and may adapt projections; the table, view,
flag, and option **names** in this section are the contract and do not
change without a CONTEXT+ADR update.

### 11.1 New tables

Every new table carries `content_hash STRING` and `ingested_at TIMESTAMP`
and dedupes by `content_hash`, exactly like the v1.12 tables:

| Table | Source of truth | Notes |
|---|---|---|
| `wh_graph_edges` | TimescaleDB index (`graph_edges`) | edges beside `wh_graph_nodes` (D1) |
| `wh_graph_steps` | TimescaleDB index (`graph_steps`) | step history beside nodes/edges (D2) |
| `wh_phase_state` | planning/phase state, read-only | current phase state per graph (D3) |
| `wh_anda_decisions` | Anda, **direct read-only source** | via the Anda plane client only (A1) |
| `wh_anda_recall_runs` | Anda, direct read-only source | query text redacted or hashed, redactor first (A2) |
| `wh_anda_formation` | Anda, direct read-only source | formations in the synced scope (A3) |

### 11.2 New views

Views are created by the sync after their source tables land, and are
derived twice over (a cheaper read, never new truth):

| View | Reads |
|---|---|
| `wh_v_memory_recent` | newest `wh_memory` rows, bounded (D4) |
| `wh_v_graph_open_leases` | nodes with a live, unexpired claim (D4) |
| `wh_v_steering` | current steering state from synced steering rows (G1) |
| `wh_v_loop_coverage` | per-loop warehouse-vs-source coverage; names gaps (G2) |
| `wh_v_anda_formation_health` | per-formation latest state, age, anchored-or-not (A3) |

### 11.3 Anda direct read-only contract + fallback honesty rule

- **Read-only, always.** The Anda leg reads through the existing Anda plane
  client (`planes/anda.ts`). No lane calls an Anda write endpoint or
  mutates nexus state; there is no Anda write path in the sync, published
  or otherwise (ADR 0017, rejected alternatives).
- **Anda unconfigured or down is a labelled state, not a failure of the
  sync as a whole:** the three `wh_anda_*` tables sync zero rows for that
  run and `wh_sync_runs` records the honest status. Other sources still
  sync. Never fabricate a success row.
- **Fallback honesty (A4):** when Anda is unavailable, Anda-derived reads
  degrade to the warehouse tables/views and are labelled
  derived-from-warehouse with their `ingested_at` — in answer text and in
  the fabric row. A warehouse answer is never presented as a live Anda
  answer. If a read ever claims "live Anda" while served from
  `substrate_warehouse`, that is the bug to file, not a cosmetic issue.

### 11.4 Freshness flag

`SUBSTRATE_DATABEND_FRESHNESS_S` (D5; registry row owned by Lane 2 — listed
in the code lanes' reports) bounds how old a table's newest `ingested_at`
may be before `warehouse_status` / `warehouse_coverage` / the fabric
`databend` row report that table **stale** (per table, never a blanket ok).
Unset keeps the v1.12 behaviour (freshness stated by `ingested_at` alone).
Before this flag is read in production config, its registry row must exist;
unset or invalid must never crash boot.

### 11.5 Surface filter

`warehouse_search` accepts opts `{surface}` (G3). When set, hits are
restricted to rows whose `surface` column equals the value (tables with no
surface column follow the documented-at-join rule in CONTEXT.md G3). Unset
is byte-identical to the v1.12 unfiltered search. The value passes through
the existing pure escaping builders only — never raw-interpolated into SQL.

### 11.6 Rebuild including the new tables

Section 7's procedure is unchanged in shape and now covers the full estate:
drop **only** `substrate_warehouse`, re-run the sync (dry-run first), and
confirm all **13 tables** (`wh_events`, `wh_memory`, `wh_graph_nodes`,
`wh_resources`, `wh_docs`, `wh_anchors`, `wh_sync_runs`, `wh_graph_edges`,
`wh_graph_steps`, `wh_phase_state`, `wh_anda_decisions`,
`wh_anda_recall_runs`, `wh_anda_formation`) plus the **five views**
(`wh_v_memory_recent`, `wh_v_graph_open_leases`, `wh_v_steering`,
`wh_v_loop_coverage`, `wh_v_anda_formation_health`) are recreated. The Anda
leg of a rebuild is read-only; with Anda down the rebuild still succeeds
with the three `wh_anda_*` tables empty and honestly labelled (section
11.3), and a later sync fills them. Finish with section 5's coverage check
extended to the new tables and compare against source counts; a zero-row
table with a non-empty source is a sync gap (and the G4 reconcile pair
should name it), not an empty truth.

**Status of this section:** docs landed with Phase 108 planning; live
container proof (sync + view SELECTs + rebuild drill against
`127.0.0.1:18000`) is run later by the orchestrator (`container-proof` HITL)
— until that record exists, treat v1.13 live behaviour as pending proof,
not passed. Rollback is unchanged: unset `DATABEND_URL`, restart
`substrate-mcp` (section 8); zero truth loss, Anda included, because
nothing authoritative was ever written to the warehouse.

### 11.7 Deploy proof (2026-12-12)

`substrate-mcp` was deployed at `release-20261212-7d25c561` with `DATABEND_URL=http://127.0.0.1:18000` set in `/etc/substrate/substrate.env` (env file backed up before the edit; deploy via `infra/vps/deploy-release.sh`, preflight pass, atomic `current` swap, health-checked). Observed live afterwards:

- `/healthz` → `databend: {configured:true, ok:true, version:"Databend Query v1.2.881…", latencyMs:58, breaker closed}`.
- MCP `fabric_status` → databend row `state:"ok"`, `endpointClass:"loopback"`, detail `{version, database:"substrate_warehouse", latencyMs:74}`.
- MCP `warehouse_status` → `state:"ok"`, latencyMs 19; `fabric_compliance` → `databend-endpoint-private` PASS, `resource-state.databend` PASS, `warehouse-freshness` PASS (lag 184s within 86400s).

Section 11's "pending proof" status is superseded by this record for the deployed server. Rollback: `deploy-release.sh rollback` (previous release) plus restoring the env backup, or simply unset `DATABEND_URL` and restart (plane reads `unconfigured`, zero truth loss).

### 11.8 Units installed (2026-12-13)

The staged units are installed on this host: `substrate-prod-databend.service`, `substrate-databend-sync.service`, `substrate-databend-sync.timer`, plus both `30-sandbox.conf` drop-ins (the repo `.example` files installed verbatim), all under `/etc/systemd/system/`; `systemd-analyze verify` clean. `enable --now substrate-prod-databend` replaced the detached container with the systemd-managed one (identical image/volumes/ports; data verified intact — wh_events count unchanged across the swap, docker health healthy). `enable --now substrate-databend-sync.timer` arms the 15-minute sync; a manual `systemctl start substrate-databend-sync.service` pass under the sandbox exited 0 (`seen=2902 written=789 failed=0`). Post-install, MCP `fabric_status` still reads databend `state:"ok"` (loopback, 51ms) and `/healthz` `databend.ok=true`. To uninstall: `systemctl disable --now substrate-databend-sync.timer substrate-prod-databend` (the `databend-data` volume is untouched either way).

### 11.9 Root password (bootstrap env, 2026-12-13)

Databend `root` is a built-in config user: `ALTER USER root IDENTIFIED BY …` is refused (error 2218, "Can not alter built-in user `root`"). Set the password through the image bootstrap instead: put `QUERY_DEFAULT_USER=root` and `QUERY_DEFAULT_PASSWORD=<secret>` in `/etc/substrate/substrate.env` (0600, backed up before editing; the value is never printed, committed, or stored in the warehouse volume as plaintext — the bootstrap derives a double-SHA1 `auth_string` into the container's generated `query.toml` at each start). The unit passes both names through with `docker --env QUERY_DEFAULT_USER --env QUERY_DEFAULT_PASSWORD` (names only in the unit file), and its health-cmd authenticates with the same env var inside the container. Set `DATABEND_PASSWORD` to the same value so `substrate-mcp` and the sync service authenticate. Restart order: `systemctl restart substrate-prod-databend`, verify the new password SELECTs and empty/wrong passwords get HTTP 401, then `systemctl restart substrate-mcp` and re-check `fabric_status` (databend `ok`) and `/healthz`. Rotation = change both env values (backup first) and repeat the two restarts. Rollback: remove both `QUERY_DEFAULT_*` lines, restore empty `DATABEND_PASSWORD` from backup, restart both services (bootstrap falls back to no-password root).
## 12. v1.14 additions (Phase 109: Databend & Anda features)

Phase 109 (ADR [0018](../adr/0018-databend-anda-features-v114.md);
plan `.planning/phases/109-databend-anda-features/PLAN.md`; Linear
SPE-47878, waves SPE-47879..SPE-47883) extends the warehouse with
eighteen features (F1–F18). Everything in sections 1–11 still holds;
this section adds to it. Table, view, flag, option, CLI and unit
**names** in this section are the contract; exact column projections,
CLI subcommand spelling beyond `substrate warehouse`, and prune scope
are **confirm-at-join** — the code lanes confirm the actuals against the
synced sources and may adapt projections, and this runbook is corrected
in the same wave where they do.

### 12.1 New tables (F1, F4)

Every new table carries `content_hash STRING` and `ingested_at TIMESTAMP`
and dedupes by `content_hash`, exactly like the v1.12/v1.13 tables:

| Table | Source of truth | Notes |
|---|---|---|
| `wh_hindsight_bank_stats` | Hindsight, read-only via its plane client | per-bank stats for the configured banks (F1) |
| `wh_anda_settlements` | Anda, direct read-only source via its plane client | Anda settlement records in the synced scope (F4) |

Either source unconfigured/down ⇒ its table syncs zero rows for that run
and `wh_sync_runs` records the honest status; other sources still sync.
Never fabricate a success row (the §11.3 honesty rule, extended).

### 12.2 New views (F5–F9)

Views are created by the sync after their source tables land, and are
derived twice over (a cheaper read, never new truth):

| View | Reads |
|---|---|
| `wh_v_anda_recall_trend` | per-window Anda recall runs/hits trend over `wh_anda_recall_runs` (F5) |
| `wh_v_anchor_coverage` | anchor hours present vs expected over `wh_anchors`; names missing hours (F6) |
| `wh_v_error_burn` | error/failure counts per window over the synced error rows (F7) |
| `wh_v_resource_usage` | per-kind counts/newest update over `wh_resources` (F8) |
| `wh_v_graph_blocked` | graphs whose synced state says blocked (F9) |

Exact projections are confirm-at-join (CONTEXT.md F5–F9); the view names
do not change without a CONTEXT+ADR update. Empty source table ⇒ empty
view, not an error.

### 12.3 Warehouse read flags (F2, F3, F17) — default off, shadow first

Two warehouse-plane flags, mode `off|shadow|enforce`, **default `off`**:

| Flag | Effect under `enforce` |
|---|---|
| `SUBSTRATE_WAREHOUSE_BRIEF` | the brief gains a warehouse-derived section (F2) |
| `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` | `memory_search` merges warehouse-only hits (F3) |

- **`off` (default, and unset/invalid):** served bytes are byte-identical
  to v1.13. This is the rollback position for F2/F3: unset the flag (or
  any invalid value, which names the variable at boot and falls back to
  `off`) and restart — no flush, no migration.
- **`shadow`:** the warehouse read runs and the would-include /
  would-merge counters move (F17); served bytes do not change. Run
  shadow for a few days and read the counters before considering
  `enforce`.
- **`enforce`:** warehouse lines are served once (deduped against
  authoritative hits by entry id), each labelled derived-from-warehouse
  with its `ingested_at` — in brief/search text, never presented as an
  authoritative-plane answer. Any warehouse error degrades fail-open to
  today's answer.

Registry rows for both flags are owned by the registry lane
(`flag-registry.ts` + `.env.example`); unset or invalid must never crash
boot and never change a byte. Setting either flag to `enforce` in
production is an operator decision taken on shadow evidence, not a lane
decision (ADR 0018 operator gates).

### 12.4 Search `kind` + coverage `docsStale` (F10, F11)

`warehouse_search` opts are now
`{surface?: string, kind?: "memory"|"event"|"resource"|"doc"}` (F10).
`kind` restricts hits to its warehouse table family (`wh_memory`,
`wh_events`, `wh_resources`, `wh_docs`); both opts unset is
byte-identical to the v1.13 `{surface}` search. An unknown `kind` is
refused by the tool schema; values pass through the pure escaping
builders only.

The coverage answer gains optional `docsStale?: number` (F11): the
count of `wh_docs` rows older than the D5 freshness bound
(`SUBSTRATE_DATABEND_FRESHNESS_S`; fallback behaviour when the flag is
unset is confirm-at-join). The field is absent when it cannot be
computed honestly — never a fabricated zero — and pre-F11 callers
ignoring it see no shape break.

### 12.5 CLI: `substrate warehouse` (F13)

Operator surface under `substrate warehouse` (spelling confirm-at-join;
semantics are the contract, per §4's note):

```bash
substrate warehouse sync --dry-run   # reads sources, writes nothing
substrate warehouse sync             # one wh_sync_runs row per real run
substrate warehouse status           # per-table counts + freshness verdicts
substrate warehouse coverage         # §5 counts (+ docsStale when computable)
substrate warehouse prune --dry-run  # F14: list candidates, delete nothing
substrate warehouse prune            # delete only the listed derived artefacts
```

The CLI delegates to the databend plane client — there is no second SQL
path. Errors name variables, never values; an unconfigured plane answers
fail-open with the plane's closed reason labels, exactly as the MCP
tools do.

### 12.6 Prune procedure (F14)

Prune is the first relief path for warehouse weight (ahead of §9's manual
tarball cleanup and §7's drop-and-rebuild):

1. `substrate warehouse prune --dry-run` — lists candidates (old backup
   tarballs and/or unreachable derived rows; exact scope confirm-at-join)
   and deletes nothing.
2. Confirm the list contains no live table and no volume content.
3. `substrate warehouse prune` — deletes only the listed artefacts and
   reports counts.

Guard rails: never prune `databend-data` or live tables without a fresh
§6/§12.7 backup; if the procedure cannot prove that precondition it
refuses (confirm-at-join: refusal shape) rather than deleting. Source
stores are never touched — counts before/after are the proof.

### 12.7 Backup units (F12) — staged in-wave, installed live post-merge

`substrate-databend-backup.service` + `substrate-databend-backup.timer`
(staged under the infra units tree, confirm-at-join) automate §6: tar the
`databend-data` volume, record the sha256, keep the tarball off-box
rules from §6. The service touches the volume only; credentials appear
by env-var name only, never in the unit or its output.

**Install posture (HITL):** code lanes stage the units and verify them
(`systemd-analyze verify` clean); only the orchestrator installs them
live, **post-merge** — `daemon-reload`, enable the timer, one manual
pass, digest recorded in STATE.md. Until that install record exists F12
is `pending post-merge install`, not passed. Manual §6 remains valid
whether or not the timer is installed.

### 12.8 Parity procedure (F15)

Warehouse↔source parity, report-only, run after any sync you intend to
trust (and as the post-merge fabric re-proof in PLAN.md W5):

1. Per table: compare the warehouse count against the source count and
   the newest `ingested_at` against the last sync time (§5 query,
   extended to all 15 tables — §12.9).
2. Spot-check `content_hash` on a few ids per table against the source.
3. Where the v1.13 G4 reconcile pair covers the table, it is the engine;
   gaps it does not cover are named by the direct queries above
   (confirm-at-join).

Expected on a clean sync: every table `match`. A deliberately partial
sync must be named as drift (table + both counts) — a parity run that
reports full match on an unchecked table is itself a finding. The
procedure writes nothing to any source store or to the warehouse;
repair is always a re-sync (§4), never a hand-edit.

### 12.9 Rebuild including the v1.14 estate (F18)

Section 7/§11.6's procedure is unchanged in shape and now covers the
full estate: drop **only** `substrate_warehouse`, re-run the sync
(dry-run first) so all **15 tables** (`wh_events`, `wh_memory`,
`wh_graph_nodes`, `wh_resources`, `wh_docs`, `wh_anchors`, `wh_sync_runs`,
`wh_graph_edges`, `wh_graph_steps`, `wh_phase_state`, `wh_anda_decisions`,
`wh_anda_recall_runs`, `wh_anda_formation`, `wh_hindsight_bank_stats`,
`wh_anda_settlements`) plus all **10 views** (the five §11.2 views and
`wh_v_anda_recall_trend`, `wh_v_anchor_coverage`, `wh_v_error_burn`,
`wh_v_resource_usage`, `wh_v_graph_blocked`) are recreated. The Anda and
Hindsight legs are read-only; with either source down the rebuild still
succeeds with its tables empty and honestly labelled, and a later sync
fills them. Finish with §5's coverage check extended to the new tables
(`docsStale` included when computable) and the §12.8 parity run; a
zero-row table with a non-empty source is a sync gap, not an empty truth.

**Status of this section:** docs landed with Phase 109 planning; the
live install of the backup units and the container proof (sync + view
SELECTs + rebuild drill + parity run + fabric re-proof against
`127.0.0.1:18000`) are the orchestrator's post-merge steps (§12.7,
PLAN.md ship gate) — until those records exist, treat v1.14 live
behaviour as pending post-merge proof, not passed. Rollback is
unchanged and now two-deep: unset `DATABEND_URL` and restart (plane
reads `unconfigured`, zero truth loss, §8), and/or set
`SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` to
`off` (F2/F3 bytes revert to v1.13 exactly).

### 12.10 Deploy + backup install proof (2026-12-13)

`substrate-mcp` deployed at `release-20261213-59e8761a` (v1.14, PR #339), then re-deployed at `release-20261213-6da06b08` (PR #343) via `deploy-release.sh` (preflight pass, atomic `current` swap, NRestarts=0). Observed live on the final release: MCP `fabric_status` databend `state:"ok"` (loopback, v1.2.881, 43ms) and anda `state:"ok"` with `detail.operations` present (F4 counters live); `/healthz` databend ok=true; CLI `warehouse status` from the release tree ok. F2/F3 flags remain default-off (no env change in this deploy).

Backup units installed live from the merged tree (service + timer + measured `30-sandbox.conf` drop-in): first pass failed on systemd specifier expansion of the tarball date format (`%Y%m%d…`); fixed by escaping to `%%Y%%m%%dT%%H%%M%%S` (PR #341, live-verified: `databend-20261213T045851.tar.gz`, 2.3M, exit 0). Timer armed daily 03:17; retention keeps newest 3 in `/var/lib/substrate/databend-backup/`. This supersedes §12's pending-proof status for the deployed server and the backup install.

## 13. v1.15 additions (Phase 110: Databend & Anda specializations)

Phase 110 (ADR [0019](../adr/0019-databend-anda-specializations-v115.md);
plan `.planning/phases/110-databend-anda-specializations/PLAN.md`; Linear
SPE-48021, waves SPE-48022..SPE-48025) adds twenty features (WH-1..WH-10,
NX-1..NX-10) over the v1.14 warehouse. Everything in sections 1-12 still
holds; this section adds to it. Table, view, coverage-field, unit and
script **names** are the contract; exact column projections are
confirm-at-join (the code lanes confirm actuals against the synced
sources; `wh_anda_formation_dead` lands only if a durable Anda sink is
found at join — otherwise its recorded absence is the outcome, §13.6). The
warehouse grows to **17 tables + 20 views** (18 tables if
`wh_anda_formation_dead` lands). F2/F3 flags are unchanged this wave:
`off|shadow|enforce`, default `off`.

### 13.1 New tables

Every new table carries `content_hash STRING` and `ingested_at TIMESTAMP`
and dedupes by `content_hash`, exactly like the v1.12-v1.14 tables:

| Table | Source of truth | Notes |
|---|---|---|
| `wh_cache_snapshot` | read-through cache, read-only via its existing bounded reads | metadata-shaped snapshot (classes/generations/counts) — never cached bodies or secret-shaped keys (WH-7) |
| `wh_anda_fsm_snapshots` | Anda, direct read-only source via its plane client | FSM state per session/formation at sync time (NX-1) |
| `wh_anda_formation_dead` | Anda, direct read-only source — **conditional** | only if a durable read-side sink is found at join (confirm-at-join); otherwise not created and the negative finding is recorded (NX-2) |

Either source unconfigured/down ⇒ its table syncs zero rows for that run
and `wh_sync_runs` records the honest status; other sources still sync.
Never fabricate a success row (the §11.3 honesty rule, extended).

### 13.2 New views

Views are created by the sync after their source tables land, and are
derived twice over (a cheaper read, never new truth):

| View | Reads |
|---|---|
| `wh_v_ledger_chain` | `wh_events` hash/`prev` chain — names broken links, duplicate ids, ingest-order gaps; empty on a clean sync (WH-1) |
| `wh_v_sync_lag` | per-table newest `ingested_at` vs last `wh_sync_runs` finish; never-synced tables named, never a fabricated zero lag (WH-2) |
| `wh_v_lease_turnover` | claims/releases/completions over `wh_graph_nodes` + `wh_graph_steps` per window (WH-3) |
| `wh_v_docs_provenance_gap` | `wh_docs` rows missing `source_path` or `commit` (WH-4) |
| `wh_v_anchor_event_gap` | hours in `wh_events` with no `wh_anchors` row, and the reverse (WH-5) |
| `wh_v_hindsight_bank_trend` | per-bank trend over `wh_hindsight_bank_stats` (WH-6) |
| `wh_v_anda_sessions` | per-session roll-up over the synced Anda estate; unknown FSM state labelled `unknown` (NX-3) |
| `wh_v_anda_decisions_daily` | per-day counts over `wh_anda_decisions` (NX-4) |
| `wh_v_anda_recall_sources` | recall runs by source/bank over `wh_anda_recall_runs`; query text redacted/hashed, never raw (NX-5) |
| `wh_v_swarm_handoffs` | index-shaped handoff rows over `wh_events` (id/surface/graph/timestamps) — packet bodies never copied (NX-6) |

Coverage (WH-4): the coverage answer gains optional
`docsProvenanceMissing?: number` beside v1.14's `docsStale` — the count of
`wh_docs` rows without provenance under the same honesty rule: absent when
it cannot be computed, never a fabricated zero; pre-v1.15 callers see no
shape break. Fabric (NX-9): the `databend` row reports the full
17/18-table + 20-view estate and stays `unconfigured` with `DATABEND_URL`
unset.

### 13.3 Chain view procedure (WH-1)

```sql
SELECT count(*) FROM substrate_warehouse.wh_v_ledger_chain;
```

Expected on a clean sync: `0` (chain intact in the warehouse copy). Any
row returned names a broken link, duplicate id, or ingest-order gap by
`event_id`. The ledger (GreptimeDB) remains the chain's authority — this
view is a derived check over a derived copy: repair is always a re-sync
from the ledger (§4), never a hand-edit inside the warehouse, and a
warehouse chain break never rewrites ledger truth.

### 13.4 Cache snapshots (WH-7)

`wh_cache_snapshot` is synced from the read-through cache's existing
bounded reads (no new cache command). Rows are metadata-shaped only:
cache class/generation and entry counts with the standard
`content_hash`/`ingested_at`. Cached bodies, values, and any
secret-shaped key material never enter the warehouse — the redactor runs
first and the WH-7 redaction fixture is the regression guard. Cache
unconfigured/down ⇒ zero rows + honest `wh_sync_runs` status; the sync
and every other table are unaffected.

### 13.5 Hindsight repoint note (NX-7) — loopback :8888, post-merge, fail-soft either way

The `HINDSIGHT_URL` repoint to the loopback Hindsight (`:8888`) is an
**orchestrator post-merge step** (W4/SPE-48025): back up
`/etc/substrate/substrate.env`, repoint by env-var name (value never
printed or committed), restart `substrate-mcp`, then prove it — fabric
`hindsight` row `ok` against the loopback endpoint and the Hindsight
warehouse legs (`wh_hindsight_bank_stats`, `wh_v_hindsight_bank_trend`)
syncing rows after the restart. In-wave obligation: the legs read
`HINDSIGHT_URL` by name through `planes/hindsight.ts`, assume neither
endpoint, hardcode none in code or SQL, and fail soft before and after the
move — a wrong/down endpoint is honest zero rows + labelled fallback,
never a crash and never a fabricated success. Rollback: restore the env
backup and restart.

### 13.6 FSM snapshots (NX-1, NX-2)

`wh_anda_fsm_snapshots` mirrors Anda FSM state (per session/formation at
sync time) read-only through the Anda plane client. Anda unconfigured/down
⇒ zero rows + honest status, and Anda-derived reads fall back labelled
derived-from-warehouse with `ingested_at` (§11.3/NX-8) — never presented as
live Anda. `wh_anda_formation_dead` is conditional (NX-2): it lands only
if a durable read-side sink for dead formations is found at join; if not,
the table is not created, no Anda write path is invented to fill it, and
the negative finding is recorded in the phase SUMMARY instead.

### 13.7 Prune timer 90d (WH-8) — staged in-wave, installed live post-merge

`substrate-databend-prune.service` + `substrate-databend-prune.timer`
(staged under the infra units tree, confirm-at-join) automate §12.6 with a
**90-day retention cutoff**: candidates are derived artefacts older than
the cutoff (old backup tarballs / unreachable derived rows; exact set
confirm-at-join), dry-run-first, deleting only listed artefacts, with
§12.6's fresh-backup precondition intact — if it cannot prove the
precondition it refuses rather than deleting.

**Install posture (HITL):** code lanes stage the units and verify them
(`systemd-analyze verify` clean); only the orchestrator installs them
live, **post-merge** (W4) — daemon-reload, enable the timer, one manual
pass, listing/digest recorded in STATE.md. Until that install record
exists WH-8 is `pending post-merge install`, not passed. Manual §12.6
prune remains valid whether or not the timer is installed.

### 13.8 Restore drill (WH-9)

`scripts/databend-restore-drill.ts` mechanizes §6 as a repeatable proof,
run by the orchestrator post-merge (W4) against the live
`127.0.0.1:18000`:

1. Verify the backup tarball's sha256 against the digest recorded at
   backup time. Mismatch ⇒ the drill fails loudly; restore is refused
   (§6 rule) and the recovery path is rebuild (§7), not the tarball.
2. Restore into a **scratch database the script creates** — never over
   the live `substrate_warehouse` — then drop the scratch database.
3. Compare per-table counts (and spot `content_hash` where §13.9 covers
   it) between the restored copy and the live warehouse; print a verdict
   line.

The script reads/writes only through the databend plane client (no second
SQL path, store-lock clean) and touches no source store. Its verdict line
is recorded in STATE.md; until the W4 run exists, WH-9 live behaviour is
pending post-merge proof, not passed.

### 13.9 Parity extension (WH-10)

§12.8's procedure now covers the full v1.15 estate, run after any sync you
intend to trust (and as the W4 post-merge re-proof):

1. Per table: warehouse count vs source count, newest `ingested_at` vs
   last sync time (§5 query extended to all 17/18 tables — §13.1/§13.2).
2. Every one of the 20 views (§13.2): SELECT runs and returns the expected
   shape (empty-on-clean where the view is gap-shaped); a view that
   cannot be checked is named, never reported as matching.
3. Spot-check `content_hash` on a few ids per table against the source.

Expected on a clean sync: every table/view `match`. A deliberately
partial sync must be named as drift (table + both counts) — a parity run
that reports full match on an unchecked table or view is itself a
finding. Report-only, always: repair is a re-sync (§4), never a hand-edit.

### 13.10 Rebuild including the v1.15 estate (NX-10)

Section 7/§12.9's procedure is unchanged in shape and now covers the full
estate: drop **only** `substrate_warehouse`, re-run the sync (dry-run
first) so all **17 tables** (`wh_events`, `wh_memory`, `wh_graph_nodes`,
`wh_resources`, `wh_docs`, `wh_anchors`, `wh_sync_runs`, `wh_graph_edges`,
`wh_graph_steps`, `wh_phase_state`, `wh_anda_decisions`,
`wh_anda_recall_runs`, `wh_anda_formation`, `wh_hindsight_bank_stats`,
`wh_anda_settlements`, `wh_cache_snapshot`, `wh_anda_fsm_snapshots` — plus
`wh_anda_formation_dead` if it landed, §13.6) and all **20 views** (the ten
§11.2/§12.2 views and the ten §13.2 views) are recreated. The Anda,
Hindsight and cache legs are read-only; with a source down the rebuild
still succeeds with its tables empty and honestly labelled, and a later
sync fills them. Finish with §5's coverage check extended to the new
tables (`docsStale` and `docsProvenanceMissing` included when computable),
the §13.9 parity run, and the §13.8 restore drill where a backup exists;
a zero-row table with a non-empty source is a sync gap, not an empty truth.

**Status of this section:** docs landed with Phase 110 planning; the
deploy, the `HINDSIGHT_URL` loopback repoint proof, the prune-timer
install + first pass, the restore-drill run and the estate re-proof
(sync + view SELECTs + parity run + fabric rows) are the orchestrator's
post-merge W4 steps (PLAN.md ship gate) — until those records exist, treat
v1.15 live behaviour as pending post-merge proof, not passed. Rollback is
unchanged and multi-deep: unset `DATABEND_URL` and restart (plane reads
`unconfigured`, zero truth loss, §8); F2/F3 flags stay `off` (no byte
depends on them this wave); the Hindsight repoint rolls back by restoring
the env backup + restart (§13.5).

### 13.11 Deploy + install proof (2026-12-13)

`substrate-mcp` deployed at `release-20261213-622eb7e6` (v1.15, PR #345 merged
`622eb7e6`; PR CI green on `0449d8dd` after the sandbox-dropins substring fix —
the prune state directory is `databend-retention`, not `databend-prune`, so the
example drop-in text carries zero hits for the banned token; main CI green
post-merge). The Code Actions review attempt completed=failure (quota/infra,
no score claimed) and the merge proceeded under the locked `quota_manual`
HITL policy. Observed live on the deployed release: `/healthz` databend
`ok=true` (the entry reads pre-probe until the first plane call lands, ~30s
after boot), anda `ok=true` with `lifecycle: ready` and live `operations`;
MCP `fabric_status` databend `state=ok` (loopback, v1.2.881) and anda
`state=ok` (v0.14.2, `detail.operations {success:2,empty:0,error:0,degraded:0,
cancelled:0}`); CLI `warehouse status` from the release tree `ok`.

Hindsight repoint (WH-3/NX-7 enabler): env backed up to
`substrate.env.bak-20261213-pre-hindsight-repoint`, `HINDSIGHT_URL` set to
`http://127.0.0.1:8888`, `substrate-mcp` restarted. Proof: sync
`--source=hindsight` written=1 failed=0 (previously a fail-soft skip against
the tailnet forwarder URL), and the fabric `hindsight` row reads `state=ok`
(unavailable count went 1→0; the `corpus` degraded row is pre-existing).
Rollback of the repoint: restore the env backup and restart.

Prune timer installed live from the merged tree (service + timer + measured
`30-sandbox.conf` drop-in, ceiling 5.0): timer armed, next trigger Mon 04:23
UTC. First pass (manual start): exit 0, `applied=true`, 0 rows deleted across
all 11 prune tables (live data is younger than 90 days), state directory
`/var/lib/substrate/databend-retention` created mode 0700. Restore drill
proven on the same schema pre-merge: fresh tarball
`databend-20261213T065204.tar.gz` restored into scratch with per-table counts
`match=true`. This supersedes §13's pending-proof status for the deployed
server and the prune install. F2/F3 flags remain default-off (no env change).

## 14. v1.16 additions (Phase 111: Databend & Anda cohesion)

v1.16 adds twenty features (WH-1..WH-10 warehouse, NX-1..NX-10 nexus) over the v1.15 estate (ADR 0020; plan `.planning/phases/111-databend-anda-cohesion/PLAN.md`). Schema totals: **23 tables + 4 ALTERs + 29 views = 57 statements**. F2/F3 stay default-off (gate-only compliance, no flip). Every live check below is `pending post-merge proof` until the W4 records exist — nothing in this section claims a live result.

### 14.1 New tables, views and ALTERs

| Artefact | Kind | Source / over | Feature |
|---|---|---|---|
| `wh_sync_dlq` | table | source DLQ (existing sync DLQ artefact, read-only) | WH-5 |
| `wh_anda_formation_queue` | table | formation-queue journal (§14.2) | NX-1 |
| `wh_anda_salience` | table | salience journal (§14.2) | NX-2 |
| `wh_anda_fsm_transitions` | table | FSM-transitions journal (§14.2) | NX-4 |
| `wh_anda_fsm_snapshots` | table (extended) | healthz loopback sampling + v1.15 snapshots | NX-4 |
| `wh_v_anda_sessions` | view | synced Anda estate | WH-1 (v1.15 gap, built here) |
| `wh_v_anda_decisions_daily` | view | `wh_anda_decisions` | WH-1 (v1.15 gap, built here) |
| `wh_v_swarm_handoffs` | view | `wh_events` handoff kinds (index-shaped only) | WH-1 (v1.15 gap, built here) |
| WH_VIEWS parity | sync check | spec'd view set vs built view set | WH-1 |
| `wh_v_sync_dlq_trend` | view | `wh_sync_dlq` + `wh_sync_runs` | WH-5 |
| `wh_v_graph_progress` | view | `wh_graph_nodes` + `wh_graph_steps` | WH-6 |
| `wh_v_resource_stale` | view | `wh_resources` (+ freshness bound) | WH-7 |
| `wh_v_corpus_lag` | view | corpus tables' newest `ingested_at` | WH-8 |
| `wh_v_anchor_trend` | view | `wh_anchors` | WH-9 |
| `wh_v_handoff_formation` | view | `wh_v_swarm_handoffs` × `wh_anda_formation_queue` | NX-6 |
| `latency_ms` ALTERs | ALTER ×2 named | Greptime `anda_recall_runs` + warehouse `wh_anda_recall_runs` | NX-7 |
| `wh_v_anda_recall_perf` | view | `wh_anda_recall_runs.latency_ms` (measured rows only) | NX-7 |
| `wh_v_anda_settlement_lag` | view | `wh_anda_settlements` | NX-9 |
| `wh_v_anda_nexus_trend` | view | `wh_anda_decisions` + `wh_anda_recall_runs` + `wh_anda_settlements` | NX-10 |

Each table also carries `content_hash STRING` + `ingested_at TIMESTAMP`, dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is synced redactor-first. The 4-ALTER total: the NX-7 `latency_ms` pair is named above; remaining ALTER targets are confirm-at-join against the synced schema. If an ALTER proves infeasible, SUMMARY records the negative finding — never a fake column.

### 14.2 Journal paths and envs (NX-1, NX-2, NX-4)

The three journals are producer-owned, append-only side files. The sync only reads them; no lane writes, truncates, or rotates them. A missing journal is an honest zero-row leg (fail-soft); malformed lines are skipped-and-counted in the sync log.

| Journal | Env override | Default path | Line shape | Warehouse table |
|---|---|---|---|---|
| Formation queue | `SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` | `/var/lib/substrate/anda-formation-queue.jsonl` | `{id,surface,action,at}` | `wh_anda_formation_queue` |
| Salience | `SUBSTRATE_ANDA_SALIENCE_PATH` | `/var/lib/substrate/anda-salience.jsonl` | `{id,surface,salience,space,at}` | `wh_anda_salience` |
| FSM transitions | `SUBSTRATE_ANDA_FSM_TRANSITION_PATH` | `/var/lib/substrate/anda-fsm-transitions.jsonl` | `{from,to,reason,at}` | `wh_anda_fsm_transitions` |

FSM snapshots (`wh_anda_fsm_snapshots`, NX-4) are sampled only from the loopback `/healthz` surface — a non-loopback healthz is refused, never sampled.

### 14.3 Cache class `warehouse` (WH-2)

Dragonfly class `"warehouse"`: **TTL 300**, generation key **`substrate:v1:gen:warehouse`**, key helper `warehouseCacheKey(gen,op,argsHash)` exported from `cache.ts`. After a successful write run the sync bumps the generation fail-soft (a failed bump is logged; the sync still succeeds). Serving is fail-open: cache down/unconfigured ⇒ the underlying read runs uncached and labelled, byte-identical. No new cache infrastructure.

### 14.4 Compliance checks (WH-3, NX-5)

- **`warehouse-shadow-parity`** — compares F2/F3 shadow-mode warehouse bytes against their source answers (both counts + verdict). Evidence for a future operator decision only: `SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` stay `off|shadow|enforce`, **default `off`**; flags off ⇒ honest not-applicable, never a fabricated pass.
- **`anda-operations-budget`** — gauge **`ANDA_ERROR_BUDGET_MAX=0.05`** in `fabric/types.ts`; compares the live Anda operations error ratio against it. Anda down ⇒ `unavailable`, never a pass.

### 14.5 Parity probes — v3 fields (WH-4, NX-3, NX-8)

All three probes emit parity **v3** fields (per-resource/surface match state, both counts, agreement/overlap verdict) or honest `unavailable` when a side is down — never a fabricated match:

- **`warehouseReconciliation`** (WH-4) — every table in the 23-table estate once, warehouse vs source-plane counts/freshness.
- **`andaHindsightAgreement`** (NX-3) — Anda recall/settlement surfaces vs Hindsight bank surfaces.
- **`andaLightragOverlap`** (NX-8) — Anda recall vs LightRAG evidence, both denominators reported.

Plus **WH_VIEWS parity** (WH-1) in every sync: spec'd view set vs built view set, zero spec-only views allowed (the v1.15 gap class).

### 14.6 Brief field (WH-10)

`WarehouseBriefSnapshot.docsProvenanceMissing` (optional) carries the `wh_v_docs_provenance_gap` count into the brief, rendered as its brief line when present. Absent when not honestly computable — never a fabricated zero; pre-v1.16 brief consumers see no shape break.

### 14.7 Rebuild including the v1.16 estate

Drop `substrate_warehouse` and re-sync all sources (Anda/Hindsight legs read-only through their plane clients; cache leg read-only; journal legs read-only from their env-named files) recreates all **23 tables + 29 views** and re-applies the 4 ALTERs in the same run (§7 shape). With a source or journal down, its tables come back empty and labelled in `wh_sync_runs`. The journal files themselves are outside the warehouse: a rebuild never touches them.

### 14.8 Rollback (unchanged)

Unset `DATABEND_URL`, restart `substrate-mcp` (§8): zero truth loss, Anda included, because nothing authoritative was ever written to the warehouse. F2/F3 rollback is likewise unchanged: both flags `off`, bytes revert exactly. The journal files are append-only side files — **removal is optional** and never required for rollback; leaving them in place is harmless (the sync simply stops reading them with the plane unconfigured).

### 14.9 Proof status

The W4 ship gate (score enforced when Code Actions runs; quota/infra fallback merges on green CI, recorded, never faked), deploy, fabric proof (full 23+29 estate row; compliance rows live), live sync and live journal proofs (all three journals read end-to-end, cache class serving + generation bump, WH_VIEWS parity line) are the orchestrator's post-merge steps, recorded in STATE.md when run. Until then, v1.16 live behaviour is pending post-merge proof, not passed.

### 14.10 Deploy + proof record (2026-12-13)

`substrate-mcp` deployed at `release-20261213-71d466d2` (v1.16, PR #347 merged
`71d466d2`; PR CI green on `310629e3`). The Code Actions review attempt
completed=failure (quota still exhausted on 2026-12-13, no score claimed) and
the merge proceeded under the locked score-or-quota-fallback policy. Schema
final count is **58 statements** (23 tables + 5 ALTER statements + 29 views):
the combined `latency_ms`+`hit_count` ALTER was rejected live by Databend and
split into two statements — the new DLQ mirror recorded both failures, which
is the mirror working as designed. Observed live after deploy: Greptime
`anda_recall_runs` carries `latency_ms` (boot migrate ALTER, DESCRIBE-verified
on prod); all three journals (`anda-formation-queue.jsonl`,
`anda-salience.jsonl`, `anda-fsm-transitions.jsonl`) are written by the deployed
wiring and read by sync (post-deploy sync all `failed=0`,
`warehouse_gen: bumped`; Dragonfly `substrate:v1:gen:warehouse` reads 3);
fabric databend/anda/hindsight `ok`, anda `lifecycle: ready` with live
`operations`. Parity v3 recorded 41/41 surfaces with
`warehouseReconciliation.match=true`; the agreement/fusion probes recorded
honest nulls where the anda leg returned zero hits. This supersedes §14.9's
pending-proof status for the deployed server. F2/F3 remain default-off.

## 15. Programme Phase 2 additions (Phase 168: document index source + anchor verification)

Two new sync sources, landed under the Databend + Anda programme's Phase 2
(D4 as specced; D3 re-scoped from LightRAG to the document index, ADR 0029).

### 15.1 New tables

- `wh_docindex_documents` — the document index's document register: one row
  per document version (dataset, source_url, document_id, title, commit_sha,
  sha256, version, model, chunk_count, updated_at). A page the index
  replaces whole arrives with a new sha256/version and is a new row.
- `wh_docindex_dataset_stats` — one statistics snapshot per dataset per run
  (document_count, chunk_count from the documents table's own counts,
  chunk_rows counted from the chunk table itself, total/average chunk
  content characters, newest document update). The two chunk counts are
  kept apart on purpose: drift between them is a finding, not a rounding.
  Snapshots prune at 90 days with the other per-sync observations.
- `wh_anchor_verifications` — one row per observed chain verdict for an
  anchor transaction (tx_ref, merkle_root, hour_start, verdict,
  confirmation_status, slot, err, verified_at). The content hash excludes
  the check instant, so an unchanged verdict dedupes and a changed verdict
  appends; history is never rewritten and the table does not prune.

### 15.2 New views

- `wh_v_docindex_datasets` — the newest statistics snapshot per dataset.
- `wh_v_docindex_lag` — per-dataset distinct document count (the register holds one row per document version, so the count is over distinct document ids), newest update and lag
  hours over the mirrored documents (the index counterpart of
  `wh_v_corpus_lag`, which reads the file mirror).
- `wh_v_anchor_verification` — the newest verdict per anchor transaction.

### 15.3 The docindex source

`--source=docindex` (part of `--source=all`), only with `SUBSTRATE_PG_URL`.
Documents are paged in full in (dataset, source_url) order. Chunk text and
embedding columns are never read, and chunks are not row-mirrored: the
index holds more chunks (235,048 at landing) than the dedupe hash window
(`DEDUPE_LIMIT` 200,000), so a chunk mirror would silently re-insert past
the cap on every run — chunk shape rides the documents table
(per-document chunk_count) and the dataset statistics instead. The index
has no entity or relation store (ADR 0029: counts are zero on this backend
by design), so the warehouse mirrors none; the original D3 entity/relation
shape is recorded as a gap in the phase record, not padded over.

### 15.4 The anchors source (D4)

`--source=anchors` (part of `--source=all`), only when the ledger env and
`SOLANA_RPC_URL` are set. It re-reads the anchor rows the events source
mirrors and verifies each tx_sig against the chain with
`getSignatureStatuses` (`searchTransactionHistory: true` — without it,
finalized anchors older than the RPC's recent window answer null and
would be misread as missing). The call is a read; nothing is ever
submitted. Batches are 64 signatures: a 256 batch's history search took
19.3s against the public devnet endpoint where a 64 batch took 37ms
(measured 2026-12-31). Verdicts: `failed` when the RPC reports a
transaction error (an errored anchor never landed, however final),
otherwise the confirmation status (`processed` / `confirmed` /
`finalized`), and `not_found` when the RPC has never seen the signature.
The persisted err text is a summary built from validated tokens and numbers only (`anchorErrSummaryOf`) — raw RPC response text is never stored, and reader failures throw bounded messages (status/code only), so a compromised endpoint cannot write crafted strings into the warehouse or the sync DLQ. Anchors with an empty tx_ref are counted in the run details
(`anchor_verification_no_tx_ref`) and never sent to the RPC. Signatures are shape-checked (base58) before sending — a malformed value is counted (`anchor_verification_unfetched`), never sent, since one bad signature makes the RPC reject its whole batch; a failed batch degrades to per-signature reads, and a signature with no fetched verdict gets no row that run rather than an invented `not_found`. Only a run that fetches nothing at all fails the leg. First live
verification (2026-12-31): 489 anchors, 489 finalized.

## Hosted twin (v1.19 phase 131)

`--target=cloud` points the same sync at a second, derived warehouse with its own URL and credentials. Off by default; ADR 0027.

- Plan, sends nothing and needs no account: `bun scripts/databend-sync.ts --target=cloud --dry-run`. The summary's `ddl` list names every
  database, table, column and view statement with `recorded` `same`, `changed`, `new` or `removed` against
  `scripts/databend-ddl.recorded.json`, the DDL reviewed for the twin's first apply.
- Fill it: set `SUBSTRATE_DB_CLOUD_SUFFIXES`, `DATABEND_CLOUD_URL`, `DATABEND_CLOUD_USER`, `DATABEND_CLOUD_PASSWORD` and
  `SUBSTRATE_DATABEND=shadow`, then run the sync with `--target=cloud`. With the mode off it exits 2 before any request.
- Read from it: `SUBSTRATE_DATABEND=enforce` and restart. `DATABEND_URL` must stay set; it is the fallback.
- Rollback: `SUBSTRATE_DATABEND=off` and restart. The twin may be dropped; the local warehouse was never changed.
