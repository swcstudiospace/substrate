# Phase 39: DISPATCH - Plan

Goal: Re-verify signed replayable dispatch packet and pre-launch drift scan at current HEAD without product code changes.

Mode: refresh

Scope: Only `.planning/milestones/v1.3.x-phases/39-dispatch/39-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.3.x-phases/39-dispatch/` (correct records path `.planning/phases/39-dispatch/` → `.planning/milestones/v1.3.x-phases/39-dispatch/`, refresh stale "no product code changed since 3aea2d0" claim); NO product code changes.

Steps:
1. Re-verify criterion C-D2 (signed replayable packet): run `python3 -m pytest packages/dispatcher/tests/test_handoff.py::test_kill_after_post_replay_rebuilds_the_dispatch_context_from_the_ledger -q` and `bun test packages/mcp-server/src/handoff.test.ts`; confirm `handoff.ts:260` buildHandoff, `:319` signHandoff, `:347` verifyHandoff, `service.ts:7427-7450` write-time signing, `:7514` replay, `mcp.ts:1958` registration unchanged.
2. Re-verify criterion C-D4 (drift scan before launch with stale-brief warning): run `python3 -m pytest packages/dispatcher/tests/test_handoff.py::test_prelaunch_scans_drift_then_posts_the_packet_before_any_launch -q` and `python3 -m pytest packages/dispatcher/tests -q`; confirm `dispatch.py:538-553` prelaunch ordering via `__main__.py:161`, `handoff.py:164` drift_findings, `:284` prelaunch, `:302-310` drift warning, `service.ts:7595` driftScan, `mcp.ts:1976` registration unchanged.
3. Refresh stale evidence wording: run `git diff --stat 3aea2d0 HEAD -- packages/mcp-server/src/handoff.ts packages/mcp-server/src/service.ts packages/dispatcher/src/substrate_dispatcher/` (read-only) and replace the stale "no product code changed since 3aea2d0" claim in `39-VERIFICATION.md` with current-HEAD results; fix stale records path in plan Task 6 to `.planning/milestones/v1.3.x-phases/39-dispatch/`; leave `UPLIFT_PROPOSAL.md:46` untouched as recorded known-stale.
4. Regenerate `39-VERIFICATION.md` at current HEAD with score 2/2, `behavior_unverified: 0`, `status: human_needed`, carrying over the 2 operator-gated live checks (SUBSTRATE_HANDOFF_KEY signing, live Lane B drift run) unchanged.

Acceptance: Dispatcher suite 289 pass, handoff suite 30 pass (203 expect calls), both named tests pass, debt-marker gate clean, `verification.status` = `human_needed` with the 2 operator live checks carried over.

AI-SPEC verdict: N/A — no new AI integration; phase verifies existing dispatcher/MCP handoff and drift-scan wiring only.

Research note: Re-verification must confirm packet build/sign/verify + ledger replay path and prelaunch scan-then-post ordering still hold at current HEAD, and quantify drift since 3aea2d0/1d4e4aa bases.

Patterns note: No new code; closest analog is prior in-repo verification (VERIFICATION.md 2026-11-12, dispatcher suite + handoff.test.ts spot-checks with fail-open prelaunch pattern).
