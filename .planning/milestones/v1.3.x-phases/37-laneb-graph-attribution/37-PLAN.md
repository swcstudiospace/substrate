# Phase 37: LANEB Graph Attribution - Plan

## Goal
Re-verify collector-side graph attribution (truths 1-6) and carry over the two operator-gated live checks (truths 7-8) as human_needed.

## Mode
Mode: owner-validation

## Scope
- MAY touch (verification-only): `.planning/milestones/v1.3.x-phases/37-laneb-graph-attribution/37-VERIFICATION.md` (rewrite for this re-verification pass; filename follows padded convention; existing `VERIFICATION.md` is the prior record and stays untouched).
- MAY touch (stale wording only, no behavior claims): `SUMMARY.md` GREY_AREA 4 one-line refresh for the multi-root drift (`SUBSTRATE_WORKTREE_ROOTS`, commit `8f1ce16c`), and the stale roadmap pointer (`phases/37-laneb-graph-attribution/VERIFICATION.md` vs real `milestones/v1.3.x-phases/37-laneb-graph-attribution/`).
- MUST NOT touch: any product code (`packages/collectors/src/*`, `packages/mcp-server/src/*`); no new tests; no server/collector behavior change.

## Steps
1. Re-prove truths 1-5 with the recorded spot-check suite (read-only run): `bun test packages/collectors/src/worktree-graph.test.ts packages/collectors/src/herdr-state.test.ts packages/collectors/src/muse-etag.test.ts packages/collectors/src/herdr.test.ts packages/collectors/src/herdr-map.test.ts` — expect 46 pass, 0 fail (truths 1-5: `graphIdForWorktree`, session start/note/end `graph_id`, one-session-one-graph boundary, steady-snapshot no-Git, brief body conditional). Also read `packages/collectors/src/worktree-graph.ts:1-60`, `herdr-state.ts:200-260,340-360`, `herdr-map.ts:99-160`, `muse.ts:190-210,400-410` to confirm line pointers still hold.
2. Re-prove truth 6 (server contract unchanged, by read) plus typecheck and hygiene (read-only runs): `bunx tsc --noEmit` (expect exit 0); `rg -n "graph_id" packages/mcp-server/src/brief.ts packages/mcp-server/src/server.ts` (expect `brief.ts:249`, `server.ts:1249,1266` keys intact); `rg -n "TBD|FIXME|XXX|placeholder" packages/collectors/src/worktree-graph.ts packages/collectors/src/herdr-state.ts packages/collectors/src/herdr-map.ts packages/collectors/src/herdr.ts packages/collectors/src/muse.ts` (expect no hits).
3. Confirm truths 7-8 remain operator-gated (read-only checks, no live deploy): `ls /var/lib/substrate/worktrees 2>&1 || true` (expect absent on this host, proving no real worktree to run `pass()` against); confirm no Lane B host deploy is available in this environment; record both live checks (herdr pane in worktree end-to-end; `pass()` inside vs outside worktree `/brief` body capture) as UNCERTAIN / human_needed carry-over, not as failures.
4. Write the verification record only: rewrite `.planning/milestones/v1.3.x-phases/37-laneb-graph-attribution/37-VERIFICATION.md` with fresh timestamp/HEAD, truth table 1-8 (1-6 VERIFIED, 7-8 UNCERTAIN with the two human_verification blocks carried over), score 6/8, `status: human_needed`, spot-check result, `tsc` result, and the Info note carrying over the multi-root drift (`SUBSTRATE_WORKTREE_ROOTS`) plus the stale-path pointer fix. Optionally apply the two one-line stale-wording touch-ups in scope; touch no product code.

## Acceptance
Spot-check suite 46 pass / 0 fail (`worktree-graph`, `herdr-state`, `muse-etag`, `herdr`, `herdr-map` test files), `bunx tsc --noEmit` exit 0, `37-VERIFICATION.md` written with `status: human_needed`, score 6/8, truths 7-8 carried as human_needed (operator deploy still required).

## AI-SPEC verdict
N/A — no new AI integration in this phase; collector string helper plus event plumbing only, so no AI-SPEC.md is created.

## Research note
Re-verification must confirm: (a) truth 1-5 test names/counts still match the files above, (b) server `graph_id` key lines unchanged, (c) multi-root `SUBSTRATE_WORKTREE_ROOTS` behavior still does not alter must-haves, (d) no live Lane B host became available to close truths 7-8.

## Patterns note
No new code — closest analog is the 2026-11-12 verifier record (collectors 294 pass, spot-check 46 pass at HEAD `af4c4278`); this pass refreshes that record under the padded filename.
