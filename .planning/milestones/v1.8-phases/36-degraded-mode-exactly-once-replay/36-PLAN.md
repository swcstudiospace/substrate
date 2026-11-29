# Phase 36: Degraded-mode exactly-once replay - Plan

Goal: Refresh 36-VERIFICATION.md on current HEAD — re-confirm the 4/4 exactly-once replay and 503 truths and fix stale line citations, no product changes.

Mode: refresh

Scope:
- May touch: `.planning/milestones/v1.8-phases/36-degraded-mode-exactly-once-replay/36-VERIFICATION.md` only (citation/wording refresh + re-verification record).
- May touch: `.planning/milestones/v1.8-phases/36-degraded-mode-exactly-once-replay/SUMMARY.md` (status line only, if needed).
- NO product code. In particular do NOT fix the known `packages/cli/src/lessons.ts:752-760` 503-reported-as-`denied` bug — recorded deferred debt, out of scope per CONTEXT.

Steps:
1. Re-read CONTEXT, existing 36-VERIFICATION.md, and ROADMAP Phase 36 criteria; list current stale citations to confirm (`service.ts:~4863` skill.propose emit, `skills-approve.test.ts:384`, `index-store.memory-exactly-once.test.ts:96/133/115`, `server.ts:587-599`, `index-store.ts:1909/:2566`, `skills/propose.ts:864/901`).
2. Re-verify 503 path (execute time): run `bun test src/memory-outage-status.test.ts` in `packages/mcp-server` — expect 3 pass, 0 fail.
3. Re-verify approve replay (execute time): run `bun test src/skills-approve.test.ts -t "asking again"` in `packages/mcp-server` — expect 1 pass, 0 fail.
4. Re-verify propose replay (execute time): run `bun test src/skills/propose.test.ts -t "ledger idempotence"` in `packages/mcp-server` — expect 24 pass, 0 fail.
5. Re-verify memory exactly-once on throwaway Postgres (execute time): start temp PG 16, run `SUBSTRATE_TEST_PG_URL=<tmp> bun test src/index-store.memory-exactly-once.test.ts` in `packages/mcp-server` — expect 3 pass, 0 fail; stop cluster and remove data dir afterward.
6. Refresh `36-VERIFICATION.md` only: update stale line citations confirmed in step 1, record new HEAD, per-file results, and temp-PG note; keep `status: passed` only if all steps 2–5 pass, else set honest non-pass value; keep criterion 4 as recorded-decision (no queue code) and keep lessons.ts bug as warning, not a gap.

Acceptance: Steps 2–5 green on current HEAD (`memory-outage-status.test.ts` 3/3, `skills-approve.test.ts -t "asking again"` 1/1, `propose.test.ts -t "ledger idempotence"` 24/24, `index-store.memory-exactly-once.test.ts` 3/3 on temp PG); `verification.status` honest (passed only if all green); no `human_needed` (no operator-gated live outage drill per deferred list).

AI-SPEC verdict: N/A — no new AI integration in this verification-refresh phase; do not create AI-SPEC.md.

Research note: Re-verification must confirm claim-before-insert idempotency (`service.ts` → `IndexStore.claimWrite`), `store.*` → 503 mapping (`server.ts:587-599`), approve `exists` and propose ledger `existing` paths, and the current line numbers for all cited ranges.

Patterns note: No new code — closest analog is the prior v1.4 Phase 36 verification record (same 4/4 replay + 503 truths); reuse its per-file test commands and decision-recorded criterion-4 pattern.
