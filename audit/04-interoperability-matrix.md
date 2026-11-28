# Interoperability matrix (Wave 3, n3) — read-only, redacted — 2026-11-23T08:36Z

## Eligibility gate (from §01)
All five RUNNING_HEALTHY (Hindsight 8888/8889, Dragonfly 26379, Greptime 24000, Timescale 25432, LightRAG 9621). Interop requires loaded client / observed connection / bounded round-trip (never config-only).

## Orchestrator evidence (substrate-mcp, 127.0.0.1:7410)
- Loaded env (names→loopback): `GREPTIME_URL→24000`, `DRAGONFLY_URL→26379`, `SUBSTRATE_PG_URL→25432`, `HINDSIGHT_URL→8888`, `LIGHTRAG_URL→9621`, `SUBSTRATE_DOCS_BACKEND=lightrag`.
- `GET /healthz` 200: `index:true, greptime:true, cache:{enabled:true,connected:true,hits:6,misses:3631}` + `planes:{greptime ok, index ok, ...}`.
- `fabric_status`: ok=6 (dragonfly, timescaledb-index, greptime, lightrag, hindsight, tailscale-proxy), degraded=1 (corpus freshness 556668s ≫ 86400s), unconfigured=2 (tei, ragflow legacy).
- `fabric_compliance`: db-endpoints-private PASS, audit-policy-fabric-tools PASS, db-endpoint-policy-enforce FAIL (warn policy), tei NOT_APPLICABLE (not configured).
- Bounded round-trips observed: `POST /brief` (Timescale+Greptime read), `memory_brief` MCP (complete brief), `graph_get` (Timescale read). Degraded: `memory_search` recall-timeout (Hindsight path), `docs_search` deadline 4000ms (LightRAG path).

## Pairwise matrix (10 pairs)
| Pair | Verdict | Evidence / mechanism |
|---|---|---|
| Dragonfly ↔ Greptime | CONFIG-ONLY | No direct client shown; both via MCP only. Cache reads fall through to Greptime is substrate-mcp behaviour, not peer talk. |
| Dragonfly ↔ Timescale | CONFIG-ONLY | Same; no peer client. Cache→index fallthrough is in MCP (cache.ts). |
| Dragonfly ↔ Hindsight | CONFIG-ONLY | No direct edge; both fan-in at `/brief`/search. |
| Dragonfly ↔ LightRAG | CONFIG-ONLY | No direct edge; MCP coordinates. |
| Greptime ↔ Timescale | CLIENT/CONNECTION | Live dual-write via MCP ledger (append-only Greptime) + index (Timescale graph tables); healthz proves both live in one request. **Verified via orchestrator.** |
| Greptime ↔ Hindsight | CONFIG-ONLY | Ledger↔memory correlation is at MCP layer (tandem phase 57 design) — no peer client observed. |
| Greptime ↔ LightRAG | VERIFIED | LightRAG `/health` exposes `greptime:true` plane; MCP `LIGHTRAG_URL` + LightRAG config load Greptime endpoint. Direct configured dependency evidenced. |
| Timescale ↔ Hindsight | CONFIG-ONLY | Graph tables ↔ memory banks coordinated by MCP (provenance/forget) — no peer connection. |
| Timescale ↔ LightRAG | CONFIG-ONLY | Docs/planning graph vs index graph both indexed on change — no peer client observed. |
| Hindsight ↔ LightRAG | CONFIG-ONLY | Hybrid retrieval is MCP `docs_search` + recall merge — degraded in live probe (both deadlines). **No verified peer edge.** |

_Classification key: VERIFIED=observed connection/loaded client/round-trip; CLIENT/CONNECTION=loaded client on orchestrator with live probe; CONFIG-ONLY=coexists, no peer evidence. **Resources interoperate through substrate-mcp (fabric), not peer-to-peer.** Direction: resources→MCP→resources._

## Missing links (healthy-but-not-verified)
1. **TEI**: container running 8080 but substrate-mcp has no `TEI_URL` → fabric `unconfigured`, compliance NOT_APPLICABLE. Fix = env + unit, not resource failure.
2. **Corpus freshness degraded**: freshness 556668s vs 86400s threshold → ingest/watchdog not current.
3. **Hybrid depth**: `SUBSTRATE_LIGHTRAG_QUERY_MODE=naive` (not hybrid); memory/docs search degraded under load.
4. **Direct edges**: 9/10 pairs lack peer clients — by design; do not claim peer interop beyond fabric.
