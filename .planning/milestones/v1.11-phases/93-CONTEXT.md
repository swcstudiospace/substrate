# Phase 93 CONTEXT — Freshness: ingest lag and brief staleness as products

Date: 2026-11-29. Milestone v1.11. Worktree `/root/src/worktrees/as-v111-p93`, branch `gsd/v1-11-93-freshness` stacked on `gsd/v1-11-92-projection` (Phase 92 complete: provenance + drift wired, census green). Depends on 92 (generated-at + ingested-at fields exist on file nodes).

## Goal (ROADMAP.md Phase 93)

Lag measured on existing observability surfaces, SLO alerted once per breach window, briefs carrying parseable freshness headers, steering degrading gracefully above threshold.

## Settled decisions (owner + defaults, do not re-ask)

- SLO: p95 ingest latency < 5 min for .planning changes; brief staleness < 15 min.
- Degradation: label stale with warning (withhold only above a higher discuss-set threshold — implement the threshold as config, default withhold-off).
- Alert: one Linear issue per breach window via the dispatcher pattern, auto-resolve when healthy.
- q3 default applied as decided. Eval rule (5%) is Phase 94's business, not here.

## Architecture (from N3-DESIGNS §d + N4 options)

- Lag metrics live in `packages/observability/src/` (existing gauges/breakers; extend, no new stack) + `docs/observability.md` (+ dashboards doc if it mirrors the same tables).
- Brief header: fixed parseable lines (generated-at, graph-as-of, lag) + one human line, in the brief writer path.
- Steering reads lag programmatically (`getIngestLag(project)`-shaped contract from the observability package) and labels suggestions stale above threshold.
- Alert path: dispatcher pattern → Linear issue (linear.ts exists in mcp-server; dispatcher package owns the pattern — discover, don't assume).

## Units (file-disjoint)

- **U1 lag metrics** (93-n1, SPE-41225 wa1): observability package + docs. Stopwatch-match test.
- **U2 alert + header + degrade** (93-n2, SPE-41225 wa2): brief header, steering degrade, dispatcher alert. Consumes the U1 lag-read CONTRACT (mock it in tests; integration proven by orchestrator). Forced-backlog (exactly one alert) + in-backlog brief header + quiet-healthy tests.

## Invariants

- No new dashboard stack, no new MCP surface (fields on existing tools only if needed — none expected).
- Fail-open reads (missing lag → unknown, never throw); alert exactly once per window.
- Fixture/test clocks only; no production writes.
