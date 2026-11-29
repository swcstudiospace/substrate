# Phase 39: DISPATCH - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Signed dispatch handoffs and pre-launch drift scanning. Goal: dispatch is a
signed handoff packet (issue identifier, fixed DoD lines, files) replayable from
the ledger, and `coord_drift_scan` runs on the worktree before any launch with a
stale-brief warning (requirements C-D2, C-D4).
</domain>

<decisions>
- Auto-accept: no product code changes — both criteria are verified in-repo at HEAD af4c4278 (dispatcher suite 289 pass, handoff suite 30 pass), so this phase only refreshes stale record paths. Rationale: code already built under SPE-10477; rewriting it adds risk for zero gain.
- Auto-accept: keep issue prose out of the packet (DISP-07, operator choice 2026-10-21) — C-D2's "goal from the issue" is met by identifier + fixed DoD lines. Rationale: prior operator decision, already recorded in REQUIREMENTS/ROADMAP.
- Auto-accept: leave the two live checks to the operator (SUBSTRATE_HANDOFF_KEY signing, live Lane B drift run). Rationale: both need the production host environment, unreachable from the repo.

### Claude's Discretion
- Fix the stale records path in PLAN.md Task 6 (`.planning/phases/39-dispatch/` → `.planning/milestones/v1.3.x-phases/39-dispatch/`); leave code citations untouched — all cited files verified present.
- Note but do not edit the stale UPLIFT_PROPOSAL.md line 46 claim; it is recorded in SUMMARY.md as known-stale.
</decisions>

<code_context>
- Reusable: `packages/dispatcher/src/substrate_dispatcher/handoff.py` (drift_findings :164, prelaunch :284, packet_arguments :67, DISPATCH_DOD :49); `dispatch.py` launch_fn prelaunch ordering :538-553, wired via `__main__.py:161`.
- Reusable: `packages/mcp-server/src/handoff.ts` (buildHandoff :260, signHandoff :319, verifyHandoff :347); `service.ts` write-time signing :7427-7450, replay :7514, driftScan :7595; `mcp.ts` registrations :1958/:1976; key rotation in `config.ts` :1036.
- Patterns: fail-open prelaunch (scan/post failure logs one line, launch proceeds); unsigned packets recorded explicitly, never hidden; ledger replay rebuilds dispatch context from packet alone.
- Integration: `coord_handoff_list` (replay), `coord_drift_scan` (pre-launch gate), `dispatch.handoff` ledger warning with `status: "drift"`.
</code_context>

<specifics>
- Success criteria: (1) signed replayable packet; (2) drift scan before launch with stale-brief warning. Both ✓ in-repo; status `human_needed` only for the 2 operator-gated live checks.
- Evidence: VERIFICATION.md 2026-11-12 (score 2/2, 0 behavior-unverified, warning on the stale "no product code changed since 3aea2d0" claim — 14 files changed over covered paths, +119 in handoff.ts).
- Covers: `test_prelaunch_scans_drift_then_posts_the_packet_before_any_launch`, `test_kill_after_post_replay_rebuilds_the_dispatch_context_from_the_ledger`.
</specifics>

<deferred>
- Operator: set SUBSTRATE_HANDOFF_KEY on substrate-mcp host, dispatch test issue, confirm `coord_handoff_list` verdict `ok: true` with key_id.
- Operator: live drift run on a Lane B worktree with known drift; expect one `dispatch.handoff` drift warning before the packet, launch proceeds.
</deferred>
