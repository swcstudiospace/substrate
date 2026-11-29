# Phase 47: GreptimeDB + Dragonfly Predictive Analytics & Cache - Plan

Goal: Time-series forecasting predicts SLO burn and the Dragonfly cache pre-warms from observed patterns (report-only forecast rows plus opt-in preload).

Mode: refresh

Scope: Only `.planning/milestones/v1.5-phases/47-forecast-preload/VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.5-phases/47-forecast-preload/`; NO product code (`packages/observability/src/forecast.ts`, `packages/mcp-server/src/preload.ts`, `server.ts`, `config.ts`, `cache.ts`, docs are read-only evidence for this refresh).

Steps:
1. Confirm artifacts and wiring unchanged (read-only): `packages/observability/src/forecast.ts` (`holtForecast`, `forecastRow`), `packages/mcp-server/src/preload.ts` (`RepoAccess`, `startPreloader`), `packages/mcp-server/src/server.ts` `/slo` `forecast` key, `packages/mcp-server/src/service.ts` `startRecall` -> `startPreload`, `packages/mcp-server/src/index.ts` start/stop, `packages/mcp-server/src/config.ts` preload bounds, `packages/mcp-server/src/cache.ts` `refresh` option, `docs/observability.md` and `docs/data-planes.md` sections.
2. Re-run forecast/preload targeted tests (read-only check): `bun test packages/observability/src/forecast.test.ts packages/mcp-server/src/preload.test.ts packages/mcp-server/src/slo-history.test.ts` — expect 43 pass, 0 fail.
3. Re-run brief-path regression check (read-only check): `bun test packages/mcp-server/src/brief-recall.test.ts` — expect 149 pass, 0 fail.
4. Re-run config reference sync check (read-only check): `bun run config:reference -- --check` — expect "config reference: up to date".
5. Re-run typecheck (read-only check): `bunx tsc --noEmit` — expect exit 0.
6. Refresh `VERIFICATION.md` only: update `verified:` timestamp, keep `status: human_needed` with both operator-gated live proofs carried over (live Dragonfly warm-up hit-rate; forecast accuracy on real history), keep `score: 2/2 must-haves verified in-repo`, record commands and results from steps 2-5; no product-code edits.

Acceptance: Targeted forecast/preload/slo-history tests pass (43/0), brief-recall passes (149/0), `config:reference --check` up-to-date, `tsc --noEmit` exit 0, and `verification.status` stays `human_needed` with both live proofs carried over as operator-gated.

AI-SPEC verdict: N/A — phase 47 integrates no new AI; it ships deterministic Holt smoothing and a timer-based cache preloader, so no AI-SPEC.md is created.

Research note: Re-verification must confirm the four in-repo truths still hold (per-objective `forecast` rows report-only and never folded into `breached`; top-K sliding-hour preload writes through `briefUncounted`/`refresh` only when opt-in; config bounds refuse bad values at boot) and that the two live proofs remain the only open items.

Patterns note: No new code; closest analog is the prior shipped implementation itself (`forecast.ts` pure-function + fixed-series tests; `preload.ts` fake-clock/fake-compose tests; docs plus regenerated config reference).
