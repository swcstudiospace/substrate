# Phase 75: DragonflyDB degradation - Plan

Goal: Re-derive the 2/2 Phase 75 verification at HEAD `cafc58e6` and refresh the stale `75-VERIFICATION.md` with no behavior changes.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/75-dragonfly-degradation/75-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/75-dragonfly-degradation/`; NO product code (`packages/mcp-server`, `packages/observability` read-only at execute time).

Steps:
1. Confirm key symbols intact at HEAD (read-only): `rg -n "breakerPolicyOf|staleGenerations|sendBudgetRefusal|BreakerOpenError|budgetBody" packages/mcp-server/src/breaker.ts packages/mcp-server/src/admission.ts packages/mcp-server/src/cache.ts packages/mcp-server/src/config.ts packages/mcp-server/src/server.ts packages/observability/src/slo.ts`
2. Re-derive Criterion 1 (open breaker → authoritative brief/recall): read `cache.ts` `staleGenerations` + `ScriptOutcome.breakerRetryAfterMs` (only on `BreakerOpenError`) and `service.ts` `ReadThroughCache` gate; then run `cd packages/mcp-server && bun test src/cache-breaker.test.ts`
3. Re-derive Criterion 2 (per-class fail-open/closed admission): read `config.ts:loadAdmissionSettings` (`SUBSTRATE_BUDGET_{READ,WRITE,COORDINATION}_BREAKER` via `breakerPolicyOf`, unset/blank fail-open, invalid throws `ConfigError`) + `admission.ts:admit`/`enforce` (`refused` only for breaker refusal on fail-closed, else `bypass`) + `server.ts:sendBudgetRefusal` (503 + `Retry-After`) + `slo.ts` `refused` numerator exclusion; then run `cd packages/mcp-server && bun test src/admission.test.ts src/http.admission.test.ts`
4. Re-run the full named trio for evidence: `cd packages/mcp-server && bun test src/cache-breaker.test.ts src/admission.test.ts src/http.admission.test.ts` (85 pass / 0 fail baseline)
5. Fix `covered_files` paths (`.planning/phases/75-...` entries do not exist): rewrite frontmatter to cite real paths (`.planning/milestones/v1.8-phases/75-dragonfly-degradation/75-CONTEXT.md`, `75-01-PLAN.md`, `docs/config-reference.md`, `docs/observability.md`, `packages/mcp-server/src/*`, `packages/observability/src/slo.ts`) with fresh `covered_digest` and `verified:` timestamp
6. Rewrite `75-VERIFICATION.md` in place with fresh line numbers, full test output, updated `re_verification` block (previous passed 2/2, regressions check after one touching commit), and keep live-Dragonfly proof as `operator_gated` (not a repo gap); fix any other stale wording in the phase dir only

Acceptance: Named trio passes (`cache-breaker.test.ts`, `admission.test.ts`, `http.admission.test.ts` — 85 pass / 0 fail baseline); `bunx tsc --noEmit` clean in `packages/mcp-server` and `packages/observability` if run; `verification.status=passed` with 2/2 truths verified, `covered_files` corrected, and live cache-plane proof retained as `operator_gated` with `human_needed` carry-over (outside plan, not a gap).

AI-SPEC verdict: N/A — refresh-only re-verification of an existing cache-degradation/admission contract; no new AI integration.

Research note: Re-verification must confirm at HEAD `cafc58e6` (not the stale 2026-11-20 record): the two ROADMAP criteria (open-breaker authoritative fallback; per-class fail-open/closed policy via flags) plus corrected `covered_files` paths, using current line numbers and a fresh run of the three named test files; decisions D75-1–D75-4 stand and residual R1 (cross-process staleness, 5-min brief TTL bound) stays documented, not a gap.

Patterns note: No new code; closest analog is the `75-01-PLAN.md` task record plus the reused `breaker.ts:callPlane`/`BreakerOpenError` cache-plane signal and the `admission.ts:admit` + `budgetBody` per-class `refused`/`bypass` pattern.
