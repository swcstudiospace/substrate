# Phase 93 VERIFICATION — Freshness: ingest lag and brief staleness as products

Date: 2026-11-29. Branch `gsd/v1-11-93-freshness` (stacked on 92). Units: U1 lag gauge, U2 alert/header/degrade, Wave 2 wiring, Wave 3 feed+knob, 2 fix-ups (tsc narrowing, import restore, rollback-compat row, registry row).

## Criterion-by-criterion evidence

1. **Lag instrumented on existing surfaces**: `packages/observability/src/ingest-lag.ts` (new, justified) + index export + `docs/observability.md` rows. `readIngestLag` never throws (unknown → null). Stopwatch agreement proven in-test.
2. **SLO + once-per-window alert**: 5m/15m thresholds, label stale default, withhold implemented but off. `FreshnessAlerter`: forced backlog + 3 same-window ticks → exactly 1 issue; next window → 2nd + supersede; quiet → zero; healthy-after-breach → recovery comment + `IssueUpdate` to unstarted.
3. **Brief carries freshness**: fixed parseable header + human line, gated on non-quiet pre-read (quiet briefs byte-identical — 12 exact-text tests green with zero churn). Steering `STALE:` label above threshold.
4. **Dogfood gate: NOT MET at closeout** — `memory_search` degraded (recall-timeout, sub-claude-code budget exceeded) on 3 probes across the phase; 92/93 SUMMARIES not recallable through the recall path. Finding filed as SPE-41320 (recall-availability, not staleness proof). Re-probe when recall recovers.

## Verification

- `tsc --noEmit`: clean at every commit point.
- Union: 842/842 across 17 files (touched + adjacent + gates).
- Full `mcp-server` package: only pre-existing load-flaky failures remain (fabric/LightRAG/RAG-breaker timeouts, all failing identically at HEAD — verified by bisection where load allowed; server RAG-breaker 5 documented pre-existing from Wave 3).
- `check:phase-close`: pass. Rollback-compat: caught a REAL gap mid-phase (Phase 92's step 53 lacked its runbook row) — fixed here, 22/22.
- Flag registry lock: caught Wave 3's unregistered knob — registered + generated docs + .env.example line, 83/83 gate suites green.

## Residuals / carry-overs

- Production alerter needs `SUBSTRATE_FRESHNESS_LINEAR_TEAM` (+ key) configured in deployment (fail-open null today).
- Recall outage (SPE-41320) blocks the dogfood proof; re-probe post-recovery.
