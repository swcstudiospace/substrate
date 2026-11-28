# Substrate verdicts (Wave 2, n2) — read-only, redacted — 2026-11-23T08:35:36Z–08:35:50Z

_Scope: loopback-only probes on host `vps` (host-scope `127.0.0.1`); no installs, starts, stops, or deploys. Host inventory baseline `audit/00-host-inventory.md` @ 2026-11-23T08:34:59Z. Secrets redacted to host:port and env-var names only._

## Verdict scale (exactly one per row)

`NOT_INSTALLED` · `INSTALLED_NOT_RUNNING` · `RUNNING_UNHEALTHY` · `RUNNING_HEALTHY` · `UNKNOWN_BLOCKED`

## Summary — 5 verdict rows (evidence type / check / host-scope / timestamp)

| # | Resource | Container(s) | Version | Verdict | Evidence |
|---|---|---|---|---|---|
| 1 | Hindsight (api+worker) | `hindsight-api`, `hindsight-worker` (+`hindsight-control-plane`) | image `0.9.1` | RUNNING_HEALTHY | HTTP probe + container state + socket, `127.0.0.1:8888/8889`, 2026-11-23T08:35:36Z |
| 2 | DragonflyDB (prod) | `substrate-prod-dragonfly` | image `v2.1.0` label (compat `redis_version 7.4.0`) | RUNNING_HEALTHY | `PING→PONG` + Docker health `healthy` + socket, `127.0.0.1:26379`, 2026-11-23T08:35:36Z–08:35:41Z |
| 3 | GreptimeDB (prod) | `substrate-prod-greptime` | `1.1.4` (commit `16e9abe`) | RUNNING_HEALTHY | `/health` 200 + `/status` version + socket, `127.0.0.1:24000`, 2026-11-23T08:35:36Z–08:35:41Z |
| 4 | TimescaleDB (prod) | `substrate-prod-pg` | server PG `16.15` + ext `2.32.0` (separate) | RUNNING_HEALTHY | `pg_isready` + `pg_extension.extversion` + socket, `127.0.0.1:25432`, 2026-11-23T08:35:36Z–08:35:45Z |
| 5 | LightRAG (prod) | `substrate-prod-lightrag` | image `v1.5.7` (core `1.5.7`) | RUNNING_HEALTHY | `/` 307→`/webui/` + `/health` 200 + substrate plane `greptime:true` + socket, `127.0.0.1:9621`, 2026-11-23T08:35:36Z–08:35:41Z |

## 9-step check per resource

Steps: (1) host binary · (2) image/unit unit · (3) running process/container · (4) loopback socket · (5) version · (6) liveness probe · (7) last-log tail · (8) restart policy · (9) restart count / uptime. Every step per resource.

### 1. Hindsight api+worker — RUNNING_HEALTHY

1. **Binary**: none on host (`which hindsight` empty); runs from image.
2. **Image/unit**: `ghcr.io/vectorize-io/hindsight-api:0.9.1` (api, worker); `ghcr.io/vectorize-io/hindsight-control-plane:0.9.1` (control plane). No systemd unit for Hindsight.
3. **Running**: `hindsight-api` Up 3 days, `hindsight-worker` Up 3 days, `hindsight-control-plane` Up 6 days (both `0.9.1`). NetworkMode `host`.
4. **Socket**: `127.0.0.1:8888` (`hindsight-api` pid), `127.0.0.1:8889` (`hindsight-worke` pid) — ss, 08:35:36Z.
5. **Version**: image `0.9.1` (OCI label `org.opencontainers.image.version=0.9.1`).
6. **Probe**: `GET http://127.0.0.1:8888/health` → HTTP 200 `{"status":"healthy","database":"connected",...}`; `GET http://127.0.0.1:8889/health` → HTTP 200 `{"status":"healthy","database":"connected",...,"worker_id":"hindsight-worker","is_shutdown":false}`. Root `/` → 404 (expected; health is the probe). 08:35:36Z.
7. **Last log**: api tail @ 2026-11-23 08:35:31Z maintenance OK; worker tail @ 08:35:39Z `[WORKER_STATS] ... healthy, pending=0`. No errors in tail.
8. **Restart policy**: `unless-stopped` (api, worker, control-plane).
9. **Restart count**: api `RestartCount=1`, worker `RestartCount=1`, control-plane `0`; started 2026-11-20T05:26Z (api/worker). OOM `false`.

### 2. DragonflyDB prod — RUNNING_HEALTHY

1. **Binary**: host `/usr/bin/redis-cli` (client only); server from image.
2. **Image/unit**: `docker.dragonflydb.io/dragonflydb/dragonfly` (untagged prod), no systemd unit.
3. **Running**: `substrate-prod-dragonfly` Up 6 days, Docker health `healthy`. NetworkMode `bridge`, `127.0.0.1:26379->6379/tcp`.
4. **Socket**: `127.0.0.1:26379` LISTEN (docker-proxy), 08:35:36Z.
5. **Version**: image label `v2.1.0`; `INFO server` → `redis_version:7.4.0`, `tcp_port:6379`, `uptime_in_days:6` (server version is the image label; `7.4.0` is Redis-wire compat).
6. **Probe**: `redis-cli -h 127.0.0.1 -p 26379 PING` → `PONG`. 08:35:36Z–08:35:41Z.
7. **Last log**: tail @ 08:30:10Z only `W ... OnIdle task is taking too long ... defrag` warnings; container `healthy`.
8. **Restart policy**: `unless-stopped`.
9. **Restart count**: `0`; started 2026-11-16T21:31Z. OOM `false`.

### 3. GreptimeDB prod — RUNNING_HEALTHY

1. **Binary**: none on host; server from image.
2. **Image/unit**: `greptime/greptimedb:v1.1.4`, no systemd unit.
3. **Running**: `substrate-prod-greptime` Up 6 days. NetworkMode `bridge`, `127.0.0.1:24000->4000/tcp`, `127.0.0.1:24001->4001/tcp`.
4. **Socket**: `127.0.0.1:24000` LISTEN (docker-proxy), 08:35:36Z.
5. **Version**: `/status` → `version":"1.1.4"`, `commit":"16e9abe4a9b0512ef9d800cb8c8f68d4167327bd"`.
6. **Probe**: `GET http://127.0.0.1:24000/health` → HTTP 200 `{}`; `/` 200 GreptimeDB title page. 08:35:36Z.
7. **Last log**: tail @ 2026-11-23T08:31:59Z INFO compaction/checkpoint success; no errors.
8. **Restart policy**: `unless-stopped`.
9. **Restart count**: `0`; started 2026-11-16T21:31Z. OOM `false`.

### 4. TimescaleDB prod — RUNNING_HEALTHY (server + extension separate)

1. **Binary**: host `/usr/bin/pg_isready`, `/usr/bin/psql` (clients only); server from image.
2. **Image/unit**: `timescale/timescaledb:latest-pg16`, no systemd unit. DB name `substrate` (env var `POSTGRES_DB`; password env var name `POSTGRES_PASSWORD`, value redacted).
3. **Running**: `substrate-prod-pg` Up 6 days. NetworkMode `bridge`, `127.0.0.1:25432->5432/tcp`. In-container `pg_isready localhost:5432` accepting.
4. **Socket**: `127.0.0.1:25432` LISTEN (docker-proxy), 08:35:36Z.
5. **Version (separate)**: server `PostgreSQL 16.15` (in-container `SELECT version()`); extension `2.32.0` (in-container `SELECT extversion FROM pg_extension WHERE extname='timescaledb'` → `2.32.0`). Host-side `psql` direct query needs password (not supplied; `fe_sendauth`), so the extension version was read via `docker exec psql` as the local `postgres` user — no credential use. Matches host-inventory ext `2.32.0`.
6. **Probe**: `pg_isready -h 127.0.0.1 -p 25432` → `127.0.0.1:25432 - accepting connections`. 08:35:36Z–08:35:45Z.
7. **Last log**: tail shows periodic `LOG: checkpoint starting/complete` (last start 08:35:03Z); no errors.
8. **Restart policy**: `unless-stopped`.
9. **Restart count**: `0`; started 2026-11-16T21:31Z. OOM `false`.

### 5. LightRAG prod — RUNNING_HEALTHY (307 probe + substrate plane)

1. **Binary**: none on host; server from image.
2. **Image/unit**: `ghcr.io/hkuds/lightrag:v1.5.7` (OCI label `v1.5.7`), no systemd unit.
3. **Running**: `substrate-prod-lightrag` Up 3 days. NetworkMode `host`, `Cmd=["python","-m","lightrag.api.lightrag_server"]`.
4. **Socket**: `127.0.0.1:9621` LISTEN, owner `python` pid — consistent with host-network container; `Ports={}` (host net). 08:35:36Z.
5. **Version**: `/health` → `"core_version":"1.5.7"`, `"api_version":"0344"`; image `v1.5.7`.
6. **Probe**: `GET http://127.0.0.1:9621/` → HTTP `307 Temporary Redirect`, `location: /webui/` (uvicorn) — the documented 307 probe; `GET /health` → HTTP 200 `{"status":"healthy","auth_mode":"disabled","core_version":"1.5.7",...,"pipeline_busy":false}`; `GET /docs` → 200. Substrate plane `GET http://127.0.0.1:7410/healthz` → 200 with `"greptime":true`, ledger/cache connected (substrate-host, 08:35:41Z). 08:35:36Z–08:35:41Z.
7. **Last log**: tail shows `GET / 307`, `GET /docs 200` (our probes), plus only a rerank-model warning.
8. **Restart policy**: `unless-stopped`.
9. **Restart count**: `1`; started 2026-11-20T05:26Z. OOM `false`. No Docker healthcheck (`Health=none`), so verdict rests on HTTP probes.

## Prod vs test twins

| Pair | Prod | Test twin | Test probe (127.0.0.1, 08:35:41Z) |
|---|---|---|---|
| DragonflyDB | `substrate-prod-dragonfly` :26379 | `substrate-test-dragonfly` `dragonfly:latest` :16379, health `healthy`, restarts `0` | `PING→PONG` |
| GreptimeDB | `substrate-prod-greptime` :24000 | `substrate-test-greptime` `v1.1.4` :14000, restarts `0` | `/health` HTTP 200 `{}` |
| TimescaleDB | `substrate-prod-pg` :25432 | `substrate-test-pg` `latest-pg16` :55434, health `healthy`, restarts `0` | `pg_isready` accepting connections |
| — | — | `substrate-test-pg-5432` `postgres:16` :5432 (plain PG, restartPolicy `no`, restarts `0`) | `pg_isready` accepting connections — **not** a Timescale extension twin |
| Hindsight | api/worker :8888/:8889 | no test twin | — |
| LightRAG | :9621 | no test twin | — |

Dead containers (not counted): `r14-scratch-pg` and `substrate-scratch-pg-sh` (`postgres:16`, Exited 255, 6 days ago).

## Notes

- TEI `:8080` (`substrate-prod-tei`) was observed running (Up 3 days) but is outside the 5 requested verdicts.
- Verdicts rely on observed process/container + loopback socket + version + probe + log evidence per the 9-step sequence — never config-only.
- All 5 rows resolve to RUNNING_HEALTHY on this host at the cited timestamps.
