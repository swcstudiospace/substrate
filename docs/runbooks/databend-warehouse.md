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
curl -s -u "root:${DATABEND_PASSWORD:-}" -H 'content-type: application/json' \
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