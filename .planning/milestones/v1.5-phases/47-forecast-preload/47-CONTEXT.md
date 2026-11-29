# Phase 47: GreptimeDB + Dragonfly Predictive Analytics & Cache - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning
**Mode:** Smart discuss, non-interactive; stale refresh of shipped phase 47-forecast-preload (verified 2026-11-12, status human_needed).

<domain>
## Phase Boundary
Time-series forecasting predicts SLO burn, and the Dragonfly cache pre-warms from observed patterns (SOTA-03). Two deliverables, both shipped: `/slo` gains a report-only `forecast` key (one row per objective via Holt double exponential smoothing); an opt-in preloader composes briefs for the top-K repos over a sliding hour. In-repo truths 2/2 verified; only live proofs remain operator-gated.
**Out of scope:** Dragonfly pub/sub (phase 50), SLO threshold changes, live Greptime/Dragonfly proof in CI.
</domain>

<decisions>
## Implementation Decisions (auto-accepted; rationale one line each)
- **Forecast stays report-only, never enters `breached`.** Preserves SLO semantics; capacity/railwayCost precedent.
- **Keep Holt (alpha 0.5, beta 0.3, 60-min horizon, 12-point minimum).** Fixed-series tests pin the math; no retune without real-history evidence.
- **Preload stays default-off (`SUBSTRATE_CACHE_PRELOAD`).** Bounded amplification only when operator opts in.
- **Keep surface-as-bearer warm-up via `briefUncounted` + `refresh` on `getOrLoad`.** Warmed keys match real reads without self-counting.
- **Live proofs stay operator-gated (human_needed).** Fake-timer/fake-compose tests cannot prove Dragonfly hit-rate or forecast accuracy.
### Claude's Discretion
- Gap-bucket handling in Holt, exact log/count wording per tick, doc phrasing in observability.md / data-planes.md.
</decisions>

<code_context>
## Existing Code Insights
### Reusable Assets
- `packages/observability/src/forecast.ts`: `holtForecast`, `forecastRow` (predicted-breach/ok/insufficient-data/history-off).
- `packages/mcp-server/src/preload.ts`: `RepoAccess` (256-repo cap, sliding hour), `startPreloader` (unref'd, overlap guard).
- `packages/mcp-server/src/metrics-history.ts`: shared history reader used by `/slo/history` and forecast rows.
- `packages/mcp-server/src/cache.ts`: `refresh` option; `config.ts` preload bounds (TOP 1-20, S 10-3600).
### Integration Points
- `server.ts` /slo handler -> `forecastRow`; `service.ts startRecall` -> `startPreload`; `index.ts` start/stop wiring.
</code_context>

<specifics>
## Human-Gated Proof (operator only, not plannable)
- **Live warm-up:** `SUBSTRATE_CACHE_PRELOAD=on` against live Dragonfly; warmed brief keys read as hits, no production-store change.
- **Forecast accuracy:** `/slo` forecast rows vs multi-day real history; predicted-breach/ok tracks observed breaches usefully.
</specifics>

<deferred>
## Deferred Ideas
- Holt gap-fill for sparse buckets; history series for `lease.steal_rate` / `quarantine.rate` (always insufficient-data today).
- Adaptive K/interval tuning from hit-rate feedback; Dragonfly pub/sub preload (phase 50).
</deferred>
