# Phase 33: Lane A dispatch route and approvals - Plan

**Goal:** Close the two HEAD rehearsal regressions harness-only so the fully-faked label-to-Done chain and dispatcher-driver matrix are green again, then re-verify.

**Mode:** gap-closure

**Scope:** Only these files may be touched — `scripts/lane-a-e2e.ts`, `scripts/dispatcher-driver.py`, and `.planning/milestones/v1.8-phases/33-lane-a-dispatch-route-and-approvals/33-VERIFICATION.md` plus stale path/wording fixes in that dir. NO product code (`packages/dispatcher/...`, `packages/host/...`), NO routing/approval/lease logic, NO EVENT_KINDS/SURFACES/manifest changes.

## Steps

1. **Baseline the red harness (no edits):** run `bun scripts/lane-a-e2e.ts 2>&1 | tail -20` and `python3 scripts/dispatcher-driver.py 2>&1 | tail -30`; record 27/29 commit+push failures and S11/S12 red lines vs `packages/dispatcher/src/substrate_dispatcher/sessions.py` pending-record path.
2. **Fix fake-chain harness `scripts/lane-a-e2e.ts` only:** ensure `hostCtx` passes `worktreeRoot: linkedWorktreeRoot(dir, GID, BRANCH)` (already at ~L479) pointing at a tmp worktree with a real `.git` back-pointer so `hostfns.ts` commit/gitPush exercise the hardened git boundary in one faked command; no product-code change.
3. **Reconcile `scripts/dispatcher-driver.py` S11/S12 only:** update S11 landed-exit/no-give-up and S12 host-refused expectations to the current post-H-D3 `sessions.py` pending-record behavior, or fix driver wiring if the expectation is right; keep unit route contract (`packages/dispatcher/tests/test_claude_code_route.py`, 14 pass) untouched and green.
4. **Re-verify and record honest status in `33-VERIFICATION.md` only:** run `bun scripts/lane-a-e2e.ts` (expect 29/29), `python3 scripts/dispatcher-driver.py` (expect 0 failures), `python3 -m pytest packages/dispatcher/tests/test_claude_code_route.py -q` (expect 14 passed), `bun test packages/host/src/telegram.test.ts packages/host/src/tasks.test.ts` (expect 96 pass), `bun test packages/host/src/hostfns.test.ts` (expect 33 pass); set `verification.status` honest and carry over `human_needed` for live G1–G5 tail + stop-notify channel confirmation (operator-gated per `docs/runbooks/dispatch-proof.md`).

## Acceptance

- Gates green at HEAD: `bun scripts/lane-a-e2e.ts` 29/29, `python3 scripts/dispatcher-driver.py` 0 failures, `test_claude_code_route.py` 14 passed, telegram+tasks 96 pass, hostfns 33 pass.
- `33-VERIFICATION.md` `status` honest: rehearsal criteria reflected as-run; `human_needed` carried over for live G1–G5 gated tail and Telegram stop-notify channel confirmation (operator items, not gaps).
- No product-code diff outside `scripts/lane-a-e2e.ts` + `scripts/dispatcher-driver.py` + phase dir.

## AI-SPEC verdict

N/A — none of these steps integrates a new AI system; this phase freezes routing/approval semantics and fixes only the rehearsal harness.

## Research note

Re-verification must confirm: (a) the 27/29 → 29/29 gap is harness-only (33 hostfns unit tests pass at tip); (b) the S11/S12 driver verdict is evidence-backed against post-H-D3 `sessions.py` pending-record behavior with route unit tests pinning the contract.

## Patterns note

No new code patterns — closest analog is prior v1.3 phase-33 harness (`33-01..03-PLAN.md`) and rehearsal-first fakes with injected clocks; `respondApproval` funnel and fail-closed 900 s timeout via `SUBSTRATE_APPROVAL_TIMEOUT_S` stay frozen.
