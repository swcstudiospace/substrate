# Phase 45: Railway Resource Orchestrator - Plan

Goal: Refresh the Phase 45 verification record without rebuilding shipped code, confirming 3/3 in-repo truths still hold and recording the four operator-gated live proofs.

Mode: refresh

Scope: Only `.planning/milestones/v1.5-phases/45-railway/45-VERIFICATION.md` may be created/refreshed, plus stale path and wording fixes inside `.planning/milestones/v1.5-phases/45-railway/` (ROADMAP "forwarders" wording note, `phases/45-railway/` → `v1.5-phases/45-railway/` path). NO product code (`packages/**`, `docs/**`, `.env.example` untouched).

Steps:
1. Re-run in-repo railway proofs: `bun test packages/mcp-server/src/railway.test.ts packages/mcp-server/src/railway-mcp.test.ts` — expect 49 pass, 0 fail; record output in 45-VERIFICATION.md Behavioral Spot-Checks.
2. Re-run registry/vocabulary gates: `bun test packages/mcp-server/src/event-sources.test.ts packages/mcp-server/src/flag-registry.test.ts packages/mcp-server/src/admission.test.ts packages/audit/src/policy.test.ts` — expect pass; record any count/list drift.
3. Typecheck and close check: `bunx tsc --noEmit` (or package typecheck) and `bun run check:phase-close` — record pass/fail; fix only planning-dir wording on failure, never product code.
4. Re-confirm stale wording notes by grep (no edits to product code): ROADMAP "using the forwarders" vs D45-a public-API decision; `RailwayResourceOrchestrator` class / `resolveLightragHostingState` presence in `railway.ts`; 14 vs 16 env-name count — carry forward as scope notes, not gaps.
5. Record the four operator-gated live proofs as skipped/human_needed in 45-VERIFICATION.md (no live calls without operator token/project/approval): (a) `railway_list` + `railway_monitor` live read; (b) metric-unit confirmation (CPU_USAGE/CPU_LIMIT/MEMORY_USAGE_GB/MEMORY_LIMIT_GB = vCPU/GB) + `railway_scale_suggest`; (c) `estimatedValue` unit + `SUBSTRATE_RAILWAY_PRICE_*` + `railway_cost` + `/slo railwayCost` vs $50 budget; (d) gated `railway_scale`/`railway_deploy` applied vs refused events in a named window.

Acceptance: `bun test` railway files (49 tests) pass; registry/vocabulary/policy test files pass; `tsc --noEmit` and `check:phase-close` pass or failures recorded as non-blocking with cause; `verification.status` stays `human_needed` with the four operator-gated checks carried over; live-proof section explicitly `SKIP` without operator credentials.

AI-SPEC verdict: N/A — no new AI integration; this pass adds no model, prompt, or eval surface.

Research note: Re-verification must confirm the three truths (list, p95+headroom suggestion, report-only railwayCost never breached) still pass on fixtures, the stale forwarder/path wording is still the only doc drift, and live units/prices/writes remain operator-gated and unrun.

Patterns note: No new code; closest analog is the prior VERIFICATION.md fake-fetch pattern (`railway.test.ts` recording fake fetch, zero-request refusal assertions).
