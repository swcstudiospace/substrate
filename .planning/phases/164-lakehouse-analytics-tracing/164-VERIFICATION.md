---
phase: 164-lakehouse-analytics-tracing
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "4/4 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "1/4 (release b8ec845e)"
  gaps_closed:
    - "CDP-164-01: receipt sync, table and daily view"
    - "CDP-164-04: generation attributes and counted export failures"
    - "CDP-164-03: the repository part was complete; the rest is an owner step"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Set SUBSTRATE_TOOL_RECEIPTS=on, restart and let the Databend sync run"
    expected: "wh_tool_call_receipts holds each receipt_id once and wh_v_tool_calls_daily returns rows"
    why_human: "Production flag"
  - test: "Create superset_reader from infra/superset/reader-grants.sql and a SELECT-only Postgres role, repoint the live Superset connections, then run an INSERT in SQL Lab against both"
    expected: "Refused by the database as well as by allow_dml=false"
    why_human: "Live Superset connected to Databend as root and Postgres as postgres at verification time"
  - test: "Open Langfuse after a turn export"
    expected: "Generations show model, usage and cost"
    why_human: "Display on the live instance was not checked"
---

# Phase 164: Lakehouse, analytics and tracing — Verification

**Goal:** receipts and transitions queryable in Databend over Iceberg, Superset and Langfuse, all derived and fail-open.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `scripts/` or `infra/`.

| ID | Status | Evidence |
|---|---|---|
| CDP-164-01 receipt sync to Databend | met (#665) | `scripts/databend-sync.ts` `receipts` source (part of `--source=all`): table `wh_tool_call_receipts`, view `wh_v_tool_calls_daily`, idempotent by `receipt_id`, skipped when `SUBSTRATE_PG_URL` or the source table is absent. `scripts/databend-sync.test.ts` "tool receipts sync (CDP-164-01)" |
| CDP-164-02 Iceberg archive tables | met (on main) | flag off writes nothing (`scripts/iceberg-lakehouse.ts`, `iceberg-lakehouse.test.ts`); self-hosted twin `infra/iceberg-twin`; CF-LAKEHOUSE-02 receipt archive (`archive.test.ts`). Iceberg was enforcing in production |
| CDP-164-03 Superset read-only dashboards | met in the repository (on main); live hardening is the owner's | `infra/superset/reader-grants.sql` grants SELECT only (`superset/roles.test.ts`); principal auth (`superset/routes.test.ts`); live connections have DML, CTAS, CVAS and upload off |
| CDP-164-04 Langfuse traces | met (#665) | generation spans carry observation type, model, usage and cost (`dataplane/features/observability/turns.ts`, `sessions.test.ts` "generation spans carry the model, usage and generation type that were reported"); a refused GPC export is counted `export_failed` and offered again (`gpc/runtime.ts`, `runtime.test.ts` "an export answered ok:false is counted and offered again on the next sync") |

## Notes

- A refused span export is retried only on that graph's next sync.
- Not added: a Superset grant for the new view, released column contracts, freshness sources. `wh_tool_call_receipts` is not pruned; retention is an operator decision.
