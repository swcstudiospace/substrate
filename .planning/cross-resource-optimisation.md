# Cross-resource optimisation design — 2026-11-28 (five verified resources; SVM approval-gated)

Verified bases: TimescaleDB (PG16/ext 2.32, v52), GreptimeDB 1.1.4, DragonflyDB v2.1, Hindsight 0.9.1, LightRAG 1.5.7 + TEI. SVM: none (see LEDGER_SVM_AUDIT).

## Already in the ground (shipped, not re-proposed)

F1 graph_history · F2 rollup_freshness · F3 telemetry_buckets · F4 ledger_forecast_snapshots · F5 ordered_event_log (cache wake-ups) · F6 causal_recall_items · F7 retrieval_evals.

## Proposals (each independently shippable, measurable)

| # | Edge feature | Mechanism | Perf / correctness measure |
|---|---|---|---|
| X1 | **Continuous aggregate on `telemetry_buckets`** | materialize daily rollups via continuous-agg-style job (Timescale) | fewer full scans in burn-forecast path (F4); refresh < scan |
| X2 | **Singleflight cache-aside** for `docs_search` + Hindsight recall in Dragonfly | stampede protection (Lua/atomic lock), TTL 300/600/60 | duplicate downstream calls dropped; hit-rate recorded |
| X3 | **Hybrid LightRAG retrieval** via llm-host-bridge | upgrade query mode from naive once bridge + golden set pass | recall@5 ≥ 0.6 (F7 harness measures) |
| X4 | **Causal-recall rank boost** | F6 items feed rerank in docs_search | retrieval sample set improves vs naive |
| X5 | **F5 wake-up wiring** | `ordered_event_log` actually wakes consumers (current state: writes only) | consumer lag → bounded; verified end-to-end |

## Non-goals

No hypertable conversion of non-time-series tables; no Dragonfly authority (cache only); no Greptime dual-write of the ledger; no SVM/anchor writes without approval.

## Verification (n6 rule)

Per feature: before/after measure above + bounded retries + rollback note (flag-off). No feature marked done without its metric row in F7-style evals.
