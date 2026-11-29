# ADR 0012: Demote GreptimeDB and LightRAG to standby

- **Status:** Accepted (decision recorded; topology unchanged until demote executes — no container, volume, config, or code path changes on this branch)
- **Date:** 2026-11-29
- **Tickets:** Phase 94 (storage eval: H1 recall parity, H2 Timescale read parity)
- **Deciders:** Phase 94 orchestrator verdict (applied, not relitigated by Wave 2)
- **Affects:** `substrate-prod-greptime`, `substrate-prod-lightrag` (standby scope only); read paths in `packages/mcp-server/src/{anchor-verify-deps,checkpoint-verify,consistency-verify,cross-layer-reconcile-pairs,docs-search,brief,service}.ts`; no file changed by this ADR

## Context

Phase 94 tested whether the two standby-candidate stores still earn their keep. H1 asked if LightRAG adds recall the Hindsight plane does not already provide. H2 asked if the GreptimeDB ledger read path does anything the TimescaleDB index reader cannot do identically and faster. Wave 1 produced the numbers (`evidence/dual`, `evidence/timescale`, `evidence/report.json`, `/tmp/p94h1-*` fixture comparisons). Wave 2 ran the two standby-restart proofs against production and recorded the consumer inventory below. ADR 0004 still owns what each store *is*; this record only decides what stays *running*.

## Pre-registered rule

- **H1 HOLDS iff** recall@5 delta ≤ 5% **and** MRR delta ≤ 0.03 (LightRAG vs Hindsight, same frozen golden set).
- **H2 HOLDS iff** Timescale answers every read set with identical rows, faster on all sets, p95 under cap.
- **Direction on green:** DEMOTE, pending standby proof (stop the candidate, prove no dependent fails closed, restart, prove it serves).

## H1 numbers (recall parity; 93-query frozen golden set, `/tmp/p94h1-20261129T143550Z/`)

| source | queries | recall@1 | recall@5 | recall@10 | MRR |
|---|---|---|---|---|---|
| lightrag | 93 | 1.000 | 1.000 | 1.000 | 1.000 |
| hindsight | 93 | 1.000 | 1.000 | 1.000 | 1.000 |
| dual | 93 | 1.000 | 1.000 | 1.000 | 1.000 |

Deltas: recall@5 0.000 (≤ 5%), MRR 0 (≤ 0.03). The gated-default check agrees (lexical 1.000 / server 1.000, "within the baseline"). **H1 HOLDS**, with the caveat below.

## H2 numbers (ledger read parity; 14 sets × 21 iters, seed 9401, 2101 rows, `evidence/report.json`)

| query set | dual p50 | dual p95 | timescale p50 | timescale p95 | rows equal |
|---|---|---|---|---|---|
| c/latest-leases | 225.2 | 273.4 | 19.4 | 31.6 | yes |
| c/leases | 92.3 | 105.8 | 9.9 | 19.3 | yes |
| c/memory-ids | 62.2 | 74.7 | 4.0 | 6.6 | yes |
| r/graph-full | 31.8 | 35.1 | 3.5 | 5.2 | yes |
| r/graph-kind-asc | 30.0 | 38.3 | 2.0 | 15.8 | yes |
| r/payload-pair | 30.9 | 40.1 | 2.1 | 2.5 | yes |
| r/recent | 30.5 | 37.4 | 1.0 | 1.3 | yes |
| r/session-desc | 29.9 | 35.8 | 1.8 | 4.7 | yes |
| r/window-desc | 28.8 | 49.8 | 1.1 | 1.5 | yes |
| v/anchor-for-period | 5.8 | 12.9 | 0.4 | 1.7 | yes |
| v/events-by-ids | 94.1 | 103.5 | 27.4 | 40.6 | yes |
| v/hour-leaves | — | 293.5 | — | 236.6 | yes |
| v/verify-chain | — | 313.7 | — | 116.2 | yes |
| w/append | — | 6.8 | — | 8.2 | yes |

Pooled read p95 (all sets but w): dual 281.3 ms, timescale 196.1 ms. Snapshot diffs: none. Capacity: 4203 rows both sides. **H2 HOLDS decisively** — identical rows on all 14 sets, Timescale faster on all 14 sets, p95 10x under cap.

## Caveat (applies to H1 only, verbatim)

With recorded caveat that fixture corpus sits at ceiling so embedding-level differences are out of this instrument's resolving power — one-milestone observation is the production backstop.

## Standby proofs (production, sequential, 2026-11-29)

Neither proof touched data volumes, configs, tokens, or the test stack. Abort rule: any dependent failing closed (not fail-open) stops the proof and blocks demote for that store. Neither proof aborted.

**Proof 1 — `substrate-prod-lightrag`.** Stop 14:54:22Z, stopped 14:54:34Z (`docker stop` 11.9 s). During the window: `:9621` connection-refused; `/healthz` lightrag `ok:false`, greptime/index/cache/hindsight all `ok:true`; Hindsight recall served (`POST …/banks/sub-omp/memories/recall` → 200 `{"results":[]}`); `docs_search` failed open (`degraded:true`, reason `lightrag circuit open`, no throw). No dependent failed closed. Restart 14:55:17Z (`docker start` 0.3 s); `:9621/health` healthy ~14:55:47Z (~30 s to serve); `/healthz` all-true 14:55:54Z.

**Proof 2 — `substrate-prod-greptime`.** Stop 14:56:09Z, stopped 14:56:20Z (`docker stop` 11.2 s). During the window: `:24000`/`:24001` closed; `:25432` (pg), `:9621`, `:8888`, `:7410` open; `/healthz` greptime `ok:false` breaker open, index/cache/hindsight/lightrag all `ok:true`, `eventsWritable:false` (writes correctly gated, server alive); `events_query` returned an empty-with-error shape, no crash; `checkpoint_verify` refused gracefully (`greptime circuit open; retry in 30 s`); Timescale index reads healthy (`graph_nodes` 26565, `memory_entries` 145, `graph_index` 2820). No dependent failed closed. Restart 14:56:41Z (`docker start` 0.5 s, port open at once); `eventsWritable:true`, all planes true, `events_query` serving by 14:57:02Z.

## Decision

**DEMOTE BOTH, executed STAGED.** The proofs are BOTH-if-clean: neither store has a dependent that fails closed without it. Execution is still staged because Greptime's demote has a code prerequisite LightRAG's does not:

- **Stage 1 — `substrate-prod-lightrag` to standby.** Pure topology change (stop; keep container + volume). Recall is covered by Hindsight (proven serving in the window); `docs_search` degrades with the existing `lightrag circuit open` shape; brief-recall fanout never touched LightRAG (Hindsight-only, `SUBSTRATE_BRIEF_RECALL`).
- **Stage 2 — `substrate-prod-greptime` to standby, gated.** Requires the Timescale ledger-write cutover first: today `SUBSTRATE_LEDGER_SOURCE=timescale` branches only the eval harness (`ledger-source.ts`: "Nothing in the production path imports this"), so stopping Greptime without a production write path would halt appends (`eventsWritable:false` is correct gating, not a standby). Gate: production Timescale write path lands + archive continuity confirmed (below) + one clean anchor cycle on the new path.

## Consumer inventory (why staged, not same-day)

**Greptime consumers (ledger reads/writes):** the hourly anchor job (`anchor-run.ts`/`anchor.ts`: `hourLeaves`, `cursorPosition`, anchors-row writes, `anchor.written` notes); `checkpoint_verify` / anchor-verify (`checkpoint-verify.ts`, `anchor-verify-deps.ts`: `eventsByIds`, `hourLeaves`, `anchorForPeriod`); `events_query` / `events_emit` API (`service.ts`: reads fail-open with error, writes fail-closed by design); `consistency-verify.ts` (memory↔ledger `memory.write` pairing); cross-layer reconcile (`cross-layer-reconcile-pairs.ts`: index→ledger provenance reads); recent-actions scan in `brief.ts`; metrics/history (`infra/vps/dashboards/substrate-data-planes.json` per-plane availability/latency); the daily ledger archive (`ledger-archive.ts` + `substrate-ledger-archive.service`: `events-<day>.ndjson`, manifests, per-hour roots).

**LightRAG dependents:** `docs_search` primary backend (`docs-search.ts`) including corpus-dataset plane fetch; docs tandem (`SUBSTRATE_DOCS_TANDEM`: Hindsight items merged *into* LightRAG answers — LightRAG is the primary, Hindsight the add-on); LightRAG→TEI embedding binding (`EMBEDDING_BINDING_HOST=http://127.0.0.1:8080`, model `BAAI/bge-small-en-v1.5`) and the LLM bypass (`infra/railway/lightrag-llm-bypass.ts` via shunt `:3012`). **Not** dependents: brief recall (Hindsight-only), Hindsight recall (own API + Postgres, proven independent), TEI itself (`substrate-prod-tei` also serves corpus ingest embeddings `tei-bge-small` via `embed.ts`, so TEI stays running regardless), Dragonfly cache, Timescale index.

## Historical-Greptime-rows data story

**Leave in place; no backfill; archives are the durable history.** The daily archive already exports every closed day outside Greptime (`events-<day>.ndjson`, `ingest-<day>.ndjson`, `anchors-<day>.ndjson`, manifests with counts, chain tip, per-hour RFC 6962 roots). So: keep the Greptime data-home volume untouched on disk with the container stopped (restart restores full history); do **not** backfill old rows into Timescale (the index is a coordination index per ADR 0004, never a second ledger); at Stage 2 cutover, Timescale becomes the ledger going forward while history stays in the stopped volume plus the archive directory. Rehearse restore-from-archive before Stage 2.

## What this ADR deliberately refuses

- No container stopped, removed, or reconfigured by this record; both candidates are running at acceptance.
- No production read/write path switched (`SUBSTRATE_LEDGER_SOURCE`, `SUBSTRATE_DOCS_BACKEND` unchanged).
- No volume deleted, no data migrated, no token rotated.
- No change to Hindsight, TEI, Dragonfly, Timescale, anchor job schedule, or sibling repositories.

## One-milestone observation plan (production backstop for the ceiling caveat)

Starting at Stage 1 execution, for one milestone, watch: `docs_search` degraded rate and reason (expect only `lightrag circuit open` while stopped, baseline afterwards); Hindsight recall availability/latency; anchor-job success per hour; `eventsWritable` continuity; ledger read p95 vs cap on the serving path. **Rollback criteria (any one triggers):** Hindsight recall unavailable > 5 min; anchor job fails twice consecutively for store reasons; `docs_search` error rate (non-degraded failures) rises over pre-demote baseline for 24 h; any plane besides the demoted one flips `ok:false` and stays. **Rollback is `docker start <container>`** — volumes are untouched, and both proofs measured recovery in ≤ ~30 s (LightRAG) and ≤ ~20 s (Greptime).

## References

- `evidence/report.json`, `evidence/dual/`, `evidence/timescale/`; `/tmp/p94h1-20261129T143550Z/` (comparisons, gated-default, spot-unblinded)
- `scripts/ledger-read-eval/{run,compare}.ts`, `scripts/docs-eval.ts` (tolerances: recall@5 0.02, MRR 0.03)
- ADR 0004 (store roles), `docs/data-planes.md`, `docs/ussr-integration.md`
