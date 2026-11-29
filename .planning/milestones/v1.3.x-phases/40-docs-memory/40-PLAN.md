# Phase 40: DOCS-MEMORY - Plan

Goal: Re-verify the one-memory-plane state in-repo (D-D1 bounded cached fan-out, D-D3 runbook-only retirement, narrowed D-D4 weekly refresh) without new product code.

Mode: refresh

Scope: Only `.planning/milestones/v1.3.x-phases/40-docs-memory/40-VERIFICATION.md` (new report) plus stale path/wording fixes inside `.planning/milestones/v1.3.x-phases/40-docs-memory/`; NO product code (`packages/`, `docs/`) unless Mode changes to gap-closure with explicit evidence.

Steps:
1. Re-read in-repo wiring (no execution): confirm `packages/mcp-server/src/brief.ts` `boundedRecall` + `BRIEF_RECALL_CAP_MS` (3000 ms), `memory-recall.ts` `recallAcrossBanks`/`fanOutBriefRecall`, `service.ts` `recallFanout`, `cache.ts` `gen:memory`/`gen:recall` keys, `mental-model-refresh.ts` 7-day unref'd timer with no run-at-boot + refresh POST, `config.ts` `loadMentalModelConfig`, `index.ts` start/stop wiring, runbook `docs/runbooks/memory-mcp-retirement.md` sections 1-3 status lines. Command: `rg -n "BRIEF_RECALL_CAP_MS|fanOutBriefRecall|recallFanout|loadMentalModelConfig|REFRESH_INTERVAL_MS|mentalModelRefresh" packages/mcp-server/src/index.ts packages/mcp-server/src/brief.ts packages/mcp-server/src/memory-recall.ts packages/mcp-server/src/recall-snapshot.ts packages/mcp-server/src/config.ts packages/mcp-server/src/mental-model-refresh.ts`.
2. Re-run targeted suites only: `bun test packages/mcp-server/src/brief-recall.test.ts packages/mcp-server/src/brief-recall-fanout.test.ts packages/mcp-server/src/mental-model-refresh.test.ts packages/mcp-server/src/config.test.ts` — record pass/fail counts and expect() calls.
3. Typecheck status: run `bunx tsc --noEmit` (was SKIP on 2026-11-12); record PASS or explicit SKIP with reason — do not treat SKIP as pass.
4. Anti-pattern/staleness sweep on covered files only: `rg -n "TBD|FIXME|XXX|reflect\(" packages/mcp-server/src/mental-model-refresh.ts packages/mcp-server/src/memory-recall.ts packages/mcp-server/src/recall-snapshot.ts docs/runbooks/memory-mcp-retirement.md` — confirm no `reflect` call in the refresh path and no stubs; flag stale line numbers in the prior VERIFICATION.md for correction in the new report only.
5. Confirm no retirement executed and no live effect claimed: check `docs/runbooks/memory-mcp-retirement.md` status lines (drill not executed, retirement not executed) and that `SUBSTRATE_BRIEF_RECALL`/`HINDSIGHT_BANKS`/`HINDSIGHT_MENTAL_MODELS` remain operator-owned (unset on server per 2026-10-21/2026-11-12); do NOT set env, contact Hindsight, or run live fan-out/refresh/drill.
6. Write `.planning/milestones/v1.3.x-phases/40-docs-memory/40-VERIFICATION.md` (fresh report, new `verified:` timestamp): keep criterion 1 VERIFIED in-repo / criterion 3 VERIFIED in-repo (narrowed scope) / criterion 2 NOT MET operator-gated; carry over human_needed items 1-4 (live fan-out, live refresh, drill+approval, criterion-3 scope acceptance); status `human_needed`, never `passed`.

Acceptance: Targeted bun suites pass, `bunx tsc --noEmit` PASS-or-recorded-SKIP, `40-VERIFICATION.md` written with `status: human_needed` (criteria 1+3 verified in-repo, criterion 2 NOT MET operator-gated, human items 1-4 carried over).

AI-SPEC verdict: N/A — no new AI integration; this phase re-verifies existing recall/refresh wiring only.

Research note: Re-verification must confirm the fan-out cap/key wiring, the 7-day unref'd refresh with no `reflect`, and that retirement remains runbook-only with drill unexecuted.

Patterns note: No new code; closest analog is the 2026-11-12 VERIFICATION.md spot-check pattern (targeted bun suites + code-inspection links, full suite and live checks explicitly SKIP/human).
