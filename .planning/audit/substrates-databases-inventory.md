# Substrates & Databases Inventory (Wave 2, N3) — redacted, 2026-11-23

_Sources: `audit/01-substrate-verdicts.md` (5 RUNNING_HEALTHY rows, 2026-11-23T08:35Z), `audit/FINAL-REPORT.md` §1–2, `.planning/15-repos-lightrag-ingest-evidence.md`, fabric status 2026-11-23T09:25Z (7 ok / 1 degraded / 1 unconfigured), corpus atlas manifest v21. Names/ports only; no secret values._

## 1. Substrates — 5 resources + TEI

| Resource | Version | Endpoint (loopback) | Verdict / fabric | Current utilisation (observed) | Under-used capability | Baseline metric |
|---|---|---|---|---|---|---|
| Hindsight (api+worker) | 0.9.1 | 8888 / 8889 | RUNNING_HEALTHY · fabric `ok` | `/health` 200 `healthy, database:connected` on both; worker `pending=0`, `healthy`; substrate `healthz` hindsight plane `ok` | Banks beyond the live surface(s) with no ingest traffic; narrative/memory depth not yet exercised for recall SLO | `pending=0`, `database=connected`, fabric `ok`; recall SLO not measured (no baseline) |
| DragonflyDB (prod) | v2.1.0 (wire compat 7.4.0) | 26379 | RUNNING_HEALTHY · fabric `ok` (loopback) | `PING→PONG`, Docker `healthy`, RestartCount 0, up 6d; `healthz` cache `connected` | Cache TTLs set but reuse/hit-rate unused to bound recall cost; no eviction pressure data | `PONG`, `healthy`, `cache=connected`, RestartCount `0` |
| GreptimeDB (prod) | 1.1.4 | 24000 | RUNNING_HEALTHY · fabric `ok` (loopback) | `/health` 200, compaction/checkpoint INFO ok; `healthz` `greptime:true` (LightRAG plane + ledger) | Ledger depth (180d retention) vs write volume not quantified; query load low | `/health` 200, `greptime:true`, RestartCount `0`, compaction success |
| TimescaleDB (prod) | PG 16.15 + ext 2.32.0 (separate) | 25432 | RUNNING_HEALTHY · fabric `ok` (`timescaledb-index`, loopback) | `pg_isready` accepting; `healthz` `index:true`; checkpointing regularly | Graph/memory/governance tables exist but under-queried; no slow-query baseline | `accepting connections`, `index:true`, checkpoint complete, RestartCount `0` |
| LightRAG (prod) | v1.5.7 (core 1.5.7) | 9621 | RUNNING_HEALTHY · fabric `ok` | `/health` 200 `pipeline_busy:false`; 307→`/webui/`; 15-repo dry-run ingest completed (state machine validated, PGTableGraphStorage active) | `naive` query mode (bypass-LLM requirement) — hybrid deferred, no real LLM; retrieval quality not measured | `/health` 200, `pipeline_busy:false`, 15/15 repos Completed (dry-run), graph storage `PGTableGraphStorage` |
| TEI (embeddings) | model BAAI/bge-small-en-v1.5 | 8080 | Observed running (outside 5 verdicts) · fabric `ok` (loopback) | `probe().tei` ok, latency ~2ms; wired via loopback `TEI_URL` 127.0.0.1:8080 after remediation | Just wired — no corpus ingest through it yet; golden-set recall@5 not measured (`reading:null`) | `tei:ok`, latency `2ms`, model `BAAI/bge-small-en-v1.5`, recall5 baseline `null` (unmeasured) |

Fabric counts (2026-11-23T09:25Z): ok 7 (dragonfly, timescaledb-index, greptime, lightrag, hindsight, tei, tailscale-proxy), degraded 1 (corpus), unconfigured 1 (ragflow — retired, not in live path), unavailable 0.

## 2. Databases — 5 stores

| Store | Role | Endpoints / identity | Current utilisation | Under-used capability | Baseline metric |
|---|---|---|---|---|---|
| TimescaleDB (substrate-prod-pg) | graph / memory / governance index | `127.0.0.1:25432`, DB `substrate` (PG 16.15 / ext 2.32.0) | `pg_isready` accepting; `health().index` `ok`; regular checkpoints | Governance + memory recall paths under-queried; retention/scale headroom unproven | `index:true`, checkpoint complete, RestartCount `0` |
| GreptimeDB (substrate-prod-greptime) | events / ledger (180d) | `127.0.0.1:24000` (v1.1.4) | `/health` 200; `health().greptime` `ok`; compaction + checkpoint INFO success | Ledger write/query throughput not benchmarked; 180d retention not yet stress-tested | `greptime:true`, compaction success, RestartCount `0` |
| DragonflyDB (substrate-prod-dragonfly) | cache | `127.0.0.1:26379` (v2.1.0) | `PING→PONG`, `health().cache` `ok` | TTL tiers present, hit-rate/economics unused | TTLs: brief `300s` / search `600s` / graph `60s`; `PONG`, Docker `healthy` |
| LightRAG graph (PostgreSQL-backed) | doc/graph retrieval (PGTableGraphStorage) | via `127.0.0.1:9621` (LightRAG v1.5.7) | `/health` 200; 15-repo dry-run ingest: entities/relations sampled per project; `PGTableGraphStorage` active | `naive` retrieval only (hybrid deferred); no recall/latency SLO | 15/15 completed dry-run; `pipeline_busy:false`; recall baseline `null` |
| Hindsight banks | cross-agent memory (bank per surface, `sub-<surface>`) | `127.0.0.1:8888/8889` (0.9.1) | `/health` 200 `database:connected` both; worker `pending=0` | Only live surface banks exercised; other `sub-<surface>` banks idle | `database=connected`, `pending=0`, worker `healthy` |

## 3. Corpus baseline (docs plane, manifest v21)

| Metric | Reading | Threshold / target | Status |
|---|---|---|---|
| Rows (active / tombstoned) | 21 / 0 | — | baseline |
| By repo | `programming-desk` 21 | — | baseline |
| By kind | planning-summary 20, readme 1 | — | baseline |
| By tier | tier 2: 21 | — | baseline |
| Last ingest | 2026-11-16T21:56:15Z | 86400s cadence | stale |
| Freshness (lag) | 559784s (final report 559k s; 556942s at 08:38Z) | 86400s | breached (`degraded`, source `corpus.slo: breached freshness`) |
| Dry-run reconcile | orphans 432, adds 35 | bulk reconcile not run | operator-gated (`docs/runbooks/corpus-sync.md`) |
| Recall@5 / ingest throughput | `null` / `null` | 0.6 / 0.2 doc/s | unmeasured |
| Manifest version | 21 | — | baseline |

Corpus hygiene under-use: LightRAG ingest validated only in dry-run (`.planning/15-repos-lightrag-ingest-evidence.md`); live corpus remains the single degraded fabric row. Corpus bulk reconcile/ingest is operator-gated, not a silent gap.

## 4. Summary

- RUNNING_HEALTHY: Hindsight, DragonflyDB, GreptimeDB, TimescaleDB, LightRAG — all 5 installed and healthy on loopback at 2026-11-23.
- TEI now `ok` (model BAAI/bge-small-en-v1.5, 8080) — embeddings path live, just wired.
- Under-used: LightRAG `naive` (hybrid deferred — needs real LLM), TEI (no ingest through it yet), corpus hygiene (stale since 2026-11-16; 432 orphans + 35 adds pending operator window), DB scale (no throughput/recall baselines beyond probe truth).
- Baselines recorded: fabric 7 ok; corpus 21 rows / manifest v21 / lag 559784s vs 86400s; probes + `healthz` (index/greptime `true`, cache `connected`) per §1–2.

_Files: `audit/00-host-inventory.md`, `audit/01-substrate-verdicts.md`, `audit/FINAL-REPORT.md`, `.planning/15-repos-lightrag-ingest-evidence.md`, fabric `mcp__substrate_fabric_status` + corpus atlas `mcp__substrate_corpus_status` (2026-11-23T09:25Z)._
